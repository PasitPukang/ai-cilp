import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Episode } from '@clip/core';
import { api, errorMessage } from '../api';
import { Button } from './Button';

export type RenderJob = {
  id: string;
  episodeId: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress?: { shot: number; shots: number; progress: number };
  error?: string;
};

const POLL_MS = 2000;
const isActive = (j: RenderJob | undefined) => j?.status === 'queued' || j?.status === 'running';

/** The active job for the episode if there is one, otherwise its latest. */
function jobFor(jobs: RenderJob[], episodeId: string): RenderJob | undefined {
  const mine = jobs.filter((j) => j.episodeId === episodeId);
  return mine.find(isActive) ?? mine[mine.length - 1];
}

type Props = {
  episode: Episode;
  readOnly: boolean;
  /** Backgrounds the episode uses that still have no image; rendering is blocked while > 0. */
  missingCount?: number | null;
  /** Saves pending edits; false = do not render. */
  beforeRender: () => Promise<boolean>;
  /** A watched render ended (done or failed): reload the episode. */
  onFinished: () => void;
  /** The job has started running: the server now refuses edits. */
  onRendering: () => void;
};

export function RenderPanel({ episode, readOnly, missingCount = 0, beforeRender, onFinished, onRendering }: Props) {
  const [job, setJob] = useState<RenderJob | undefined>();
  const [watching, setWatching] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  // Find a job started elsewhere (Today, another tab) and follow any render in progress.
  useEffect(() => {
    let stop = false;
    api
      .get<RenderJob[]>('/api/render-queue')
      .then((jobs) => {
        if (stop) return;
        const j = jobFor(jobs, episode.id);
        if (isActive(j)) {
          setJob(j);
          setWatching(true);
        }
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [episode.id]);

  useEffect(() => {
    if (episode.status === 'rendering') setWatching(true);
  }, [episode.status]);

  useEffect(() => {
    if (!watching) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = jobFor(await api.get<RenderJob[]>('/api/render-queue'), episode.id);
        if (stop) return;
        setJob(j);
        if (!isActive(j)) {
          setWatching(false);
          if (j?.status === 'failed') setError(j.error ?? 'เรนเดอร์ไม่สำเร็จ');
          onFinished();
          return;
        }
        if (j?.status === 'running' && episode.status !== 'rendering') onRendering();
      } catch {
        /* server busy or restarting: try again on the next tick */
      }
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [watching, episode.id, episode.status, onFinished, onRendering]);

  async function startRender() {
    setStarting(true);
    setError('');
    try {
      if (!(await beforeRender())) {
        setError('บันทึกบทไม่สำเร็จ แก้ข้อผิดพลาดก่อนแล้วค่อยเรนเดอร์');
        return;
      }
      await api.post(`/api/episodes/${episode.id}/render`);
      setJob({ id: '', episodeId: episode.id, status: 'queued' });
      setWatching(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  const pct = Math.round((job?.progress?.progress ?? 0) * 100);
  const finished = !watching && episode.renderFile && (episode.status === 'done' || episode.status === 'posted');

  return (
    <section className="card render-panel" aria-label="เรนเดอร์">
      <Button variant="primary" className="btn-block" loading={starting} disabled={readOnly || watching || missingCount === null || missingCount > 0} onClick={startRender}>
        {missingCount === null ? 'กำลังตรวจภาพ…' : missingCount > 0 ? `ยังขาดภาพ ${missingCount} รูป` : 'เรนเดอร์คลิป →'}
      </Button>
      {watching && (
        <div className="render-progress" role="status">
          <span>
            {job?.status === 'running' && job.progress
              ? `ช็อต ${job.progress.shot}/${job.progress.shots} · ${pct}%`
              : job?.status === 'running'
                ? 'กำลังเริ่มเรนเดอร์…'
                : 'รอคิวเรนเดอร์…'}
          </span>
          <span className="bar bar-wide">
            <span style={{ width: `${pct}%` }} />
          </span>
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {finished && (
        <div className="row">
          <a className="btn btn-secondary" href={`/files/renders/${episode.renderFile}`} download>
            ดาวน์โหลดคลิป
          </a>
          <Link to="/">ไปหน้าวันนี้</Link>
        </div>
      )}
    </section>
  );
}
