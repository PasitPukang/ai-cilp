import type { EpisodeStatus } from '@clip/core';
import { NotFoundError, type RenderJobStatus } from '../db/repos';
import { renderEpisode, type RenderDeps, type RenderProgress } from './renderEpisode';

export type RenderJobView = {
  id: string;
  episodeId: string;
  episodeNumber: number;
  status: RenderJobStatus;
  notBefore: string | null;
  progress?: RenderProgress;
  error?: string;
};

export interface RenderQueueDeps extends RenderDeps {
  now?: () => Date;
  setTimeoutImpl?: typeof setTimeout;
  clearTimeoutImpl?: typeof clearTimeout;
  pollMs?: number;
  /** Injectable for tests; defaults to renderEpisode. */
  render?: typeof renderEpisode;
}

/** Next local HH:00 at or after `at`; during that hour it is `at` itself. Null hour = no wait. */
export function nextNotBefore(hour: number | null, at: Date): Date | null {
  if (hour === null) return null;
  if (at.getHours() === hour) return at;
  const next = new Date(at);
  next.setHours(hour, 0, 0, 0);
  if (next < at) next.setDate(next.getDate() + 1);
  return next;
}

const THAI = /[฀-๿]/;

function thaiError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return THAI.test(message) ? message : `เรนเดอร์ไม่สำเร็จ: ${message}`;
}

export function createRenderQueue(deps: RenderQueueDeps) {
  const { repos } = deps;
  const now = deps.now ?? (() => new Date());
  const setTimer = deps.setTimeoutImpl ?? setTimeout;
  const clearTimer = deps.clearTimeoutImpl ?? clearTimeout;
  const pollMs = deps.pollMs ?? 5000;
  const render = deps.render ?? renderEpisode;

  let started = false;
  let running: { jobId: string; progress?: RenderProgress } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (ms: number) => {
    if (!started) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void tick();
    }, ms);
  };

  async function runJob(jobId: string, episodeId: string) {
    const episode = repos.episodes.get(episodeId);
    // After a crash the episode may still say 'rendering'; fall back to 'edited' on failure.
    const previous: EpisodeStatus =
      !episode || episode.status === 'rendering' ? 'edited' : episode.status;
    running = { jobId };
    try {
      repos.renderJobs.setStatus(jobId, 'running');
      if (episode) repos.episodes.update(episodeId, { status: 'rendering' });
      await render(episodeId, deps, (p) => {
        if (running?.jobId === jobId) running.progress = p;
      });
      repos.renderJobs.setStatus(jobId, 'done');
    } catch (err) {
      repos.renderJobs.setStatus(jobId, 'failed', thaiError(err));
      if (repos.episodes.get(episodeId)) repos.episodes.update(episodeId, { status: previous });
    } finally {
      running = null;
    }
  }

  async function tick() {
    if (!started || running) return;
    let next = pollMs;
    try {
      const job = repos.renderJobs.nextRunnable(now());
      if (job) {
        await runJob(job.id, job.episodeId);
        next = 0;
      }
    } catch (err) {
      // Never let a repo error stop the queue: log it and poll again later.
      console.error('render queue:', err);
      next = pollMs;
    } finally {
      schedule(next);
    }
  }

  return {
    enqueue(episodeId: string): void {
      if (!repos.episodes.get(episodeId)) throw new NotFoundError('ไม่พบตอนนี้');
      const active = repos.renderJobs
        .list()
        .some((j) => j.episodeId === episodeId && (j.status === 'queued' || j.status === 'running'));
      if (active) return;
      repos.renderJobs.enqueue(episodeId, nextNotBefore(repos.settings.get().renderAfterHour, now()));
      if (!running) schedule(0);
    },
    start(): void {
      if (started) return;
      started = true;
      repos.renderJobs.requeueStale();
      schedule(0);
    },
    stop(): void {
      started = false;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
    status(): RenderJobView[] {
      return repos.renderJobs.list().map((job) => {
        const view: RenderJobView = {
          id: job.id,
          episodeId: job.episodeId,
          episodeNumber: repos.episodes.get(job.episodeId)?.number ?? 0,
          status: job.status,
          notBefore: job.notBefore,
        };
        if (running?.jobId === job.id && running.progress) view.progress = running.progress;
        if (job.error) view.error = job.error;
        return view;
      });
    },
  };
}

export type RenderQueue = ReturnType<typeof createRenderQueue>;
