import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Episode, Series } from '@clip/core';
import { api, errorMessage, usePasteFlow } from '../api';
import { Button } from '../components/Button';
import { PastePrompt } from '../components/PastePrompt';
import { StatusBadge } from '../components/StatusBadge';
import { readLastSeries, saveLastSeries } from '../lastSeries';
import { useToast } from '../toast';

type RenderJob = {
  id: string;
  episodeId: string;
  episodeNumber: number;
  status: 'queued' | 'running' | 'done' | 'failed';
  notBefore: string | null;
  progress?: { shot: number; shots: number; progress: number };
  error?: string;
};

const POLL_MS = 3000;

function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function RenderQueuePanel({ jobs }: { jobs: RenderJob[] }) {
  const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  if (active.length === 0) return null;
  return (
    <section className="card queue" aria-label="คิวเรนเดอร์">
      <h2>คิวเรนเดอร์</h2>
      <ul>
        {active.map((j) => (
          <li key={j.id}>
            <span>ตอนที่ {j.episodeNumber}</span>
            {j.status === 'running' ? (
              <span className="queue-progress">
                {j.progress
                  ? `ช็อต ${j.progress.shot}/${j.progress.shots} · ${Math.round(j.progress.progress * 100)}%`
                  : 'กำลังเริ่ม...'}
                <span className="bar">
                  <span style={{ width: `${Math.round((j.progress?.progress ?? 0) * 100)}%` }} />
                </span>
              </span>
            ) : (
              <span className="muted">รอคิว</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function EpisodeCard({ episode, onChanged }: { episode: Episode; onChanged: () => void }) {
  const notify = useToast();
  const [labelled, setLabelled] = useState(false);
  const [posting, setPosting] = useState(false);
  const finished = (episode.status === 'done' || episode.status === 'posted') && episode.renderFile;

  async function copyCaption() {
    const { caption, hashtags } = episode.script;
    try {
      await navigator.clipboard.writeText(`${caption}\n\n${hashtags.join(' ')}`.trim());
      notify('success', 'คัดลอกแคปชันแล้ว');
    } catch {
      notify('error', 'คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง');
    }
  }

  async function markPosted() {
    setPosting(true);
    try {
      await api.post(`/api/episodes/${episode.id}/posted`, { aiLabelConfirmed: true });
      notify('success', 'ทำเครื่องหมายว่าโพสต์แล้ว');
      onChanged();
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setPosting(false);
    }
  }

  return (
    <article className="card episode">
      <Link to={`/episodes/${episode.id}`} className="episode-link">
        <div className="episode-head">
          <span className="ep-no">EP {episode.number}</span>
          <StatusBadge status={episode.status} />
        </div>
        <h3>{episode.script.title}</h3>
        {episode.idea && <p className="muted">{episode.idea}</p>}
      </Link>

      {finished && (
        <div className="episode-actions">
          <div className="row">
            <a className="btn btn-secondary" href={`/files/renders/${episode.renderFile}`} download>
              ดาวน์โหลดคลิป
            </a>
            <Button onClick={copyCaption}>คัดลอกแคปชัน</Button>
          </div>
          {episode.status === 'done' && (
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={labelled} onChange={(e) => setLabelled(e.target.checked)} />
                ติดป้าย AI-generated แล้วหรือยัง
              </label>
              <Button variant="primary" disabled={!labelled} loading={posting} onClick={markPosted}>
                ทำเครื่องหมายว่าโพสต์แล้ว
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function Today() {
  const notify = useToast();
  const [series, setSeries] = useState<Series[] | null>(null);
  const [seriesId, setSeriesId] = useState('');
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [drafting, setDrafting] = useState(false);
  const paste = usePasteFlow<Episode[]>();

  useEffect(() => {
    api
      .get<Series[]>('/api/series')
      .then((list) => {
        setSeries(list);
        const last = readLastSeries();
        setSeriesId(list.find((s) => s.id === last)?.id ?? list[0]?.id ?? '');
      })
      .catch((e) => {
        setSeries([]);
        notify('error', errorMessage(e));
      });
  }, [notify]);

  const loadEpisodes = useCallback(async () => {
    if (!seriesId) return;
    try {
      setEpisodes(await api.get<Episode[]>(`/api/episodes?seriesId=${encodeURIComponent(seriesId)}`));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }, [seriesId, notify]);

  useEffect(() => {
    setEpisodes(null);
    void loadEpisodes();
  }, [loadEpisodes]);

  // Poll the render queue every 3 s while something is queued or running; refresh episodes when a job ends.
  const busy = jobs.some((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasBusy = busy;
    const tick = async () => {
      try {
        const next = await api.get<RenderJob[]>('/api/render-queue');
        if (stop) return;
        const nowBusy = next.some((j) => j.status === 'queued' || j.status === 'running');
        setJobs(next);
        if (wasBusy && !nowBusy) void loadEpisodes();
        wasBusy = nowBusy;
        if (nowBusy) timer = setTimeout(tick, POLL_MS);
      } catch {
        if (!stop) timer = setTimeout(tick, POLL_MS);
      }
    };
    if (busy) timer = setTimeout(tick, POLL_MS);
    else void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // Re-arm only when busy flips; the initial run fetches once when idle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, loadEpisodes]);

  async function afterDraft(created: Episode[] | undefined) {
    if (!created) return;
    notify('success', `ร่างบทแล้ว ${created.length} ตอน`);
    await loadEpisodes();
  }

  async function draftToday() {
    setDrafting(true);
    try {
      await afterDraft(await paste.run(() => api.post<Episode[]>('/api/episodes/draft-today', { seriesId })));
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setDrafting(false);
    }
  }

  async function submitPaste(text: string) {
    try {
      await afterDraft(await paste.submit(text));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }

  // Today's episodes first; earlier ones stay listed until they are marked as posted.
  const today = localDate(new Date());
  const todays = episodes?.filter((e) => localDate(new Date(e.createdAt)) === today) ?? null;
  const pending = (episodes ?? [])
    .filter((e) => localDate(new Date(e.createdAt)) !== today && e.status !== 'posted')
    .sort((a, b) => b.number - a.number);

  const draftButton = (
    <Button variant="primary" loading={drafting} disabled={!seriesId} onClick={draftToday}>
      ✨ ร่างบทวันนี้
    </Button>
  );

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>วันนี้</h1>
          <p className="muted">{new Date().toLocaleDateString('th-TH', { dateStyle: 'full' })}</p>
        </div>
        <div className="row">
          {series && series.length > 0 && (
            <label className="field-inline">
              <span>ซีรีส์</span>
              <select
                value={seriesId}
                onChange={(e) => {
                  setSeriesId(e.target.value);
                  saveLastSeries(e.target.value);
                }}
              >
                {series.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {draftButton}
        </div>
      </header>

      <RenderQueuePanel jobs={jobs} />

      {series && series.length === 0 && (
        <div className="card empty">ยังไม่มีซีรีส์ สร้างซีรีส์ก่อนแล้วค่อยมาร่างบทที่นี่</div>
      )}
      {series && series.length > 0 && todays && todays.length === 0 && (
        <div className="card empty">
          <p>วันนี้ยังไม่มีตอนใหม่ กดปุ่มด้านล่างให้ AI ช่วยร่างบทได้เลย</p>
          {draftButton}
        </div>
      )}
      <div className="grid">
        {todays?.map((ep) => (
          <EpisodeCard key={ep.id} episode={ep} onChanged={loadEpisodes} />
        ))}
      </div>

      {pending.length > 0 && (
        <section aria-label="ตอนที่ยังค้างอยู่">
          <h2>ตอนที่ยังค้างอยู่</h2>
          <p className="muted">ตอนจากวันก่อน ๆ ที่ยังไม่ได้ทำเครื่องหมายว่าโพสต์แล้ว</p>
          <div className="grid">
            {pending.map((ep) => (
              <EpisodeCard key={ep.id} episode={ep} onChanged={loadEpisodes} />
            ))}
          </div>
        </section>
      )}

      {paste.pending && <PastePrompt prompt={paste.pending.prompt} onSubmit={submitPaste} onCancel={paste.cancel} />}
    </div>
  );
}
