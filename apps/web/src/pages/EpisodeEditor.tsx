import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SettingsSchema, type Background, type Character, type Episode, type Script, type Series, type Shot } from '@clip/core';
import { api, ApiError, errorMessage, usePasteFlow } from '../api';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MissingImages } from '../components/MissingImages';
import { EpisodePreview } from '../components/EpisodePreview';
import { PastePrompt } from '../components/PastePrompt';
import { RenderPanel } from '../components/RenderPanel';
import { ShotCard } from '../components/ShotCard';
import { StatusBadge } from '../components/StatusBadge';
import { allLines, contentKey, mergeAudio, move, newShot } from '../scriptOps';
import { useToast } from '../toast';
import { useAutosave } from '../useAutosave';
import { useLineAudio } from '../useLineAudio';

const DEFAULT_TTS_MODEL = SettingsSchema.parse({}).ttsModel;

type Loaded = {
  ttsModel: string;
  series: Series;
  cast: Character[];
  characters: Record<string, Character>;
  backgrounds: Background[];
};
type Draft = { idea: string; script: Script };
type Confirm = { kind: 'rewrite' } | { kind: 'deleteShot'; index: number } | null;

const RENDERING_MESSAGE = 'กำลังเรนเดอร์ตอนนี้อยู่ รอให้เสร็จก่อนแก้บท';
const keyOf = (d: Draft) => contentKey(d.idea, d.script);
const byId = <T extends { id: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.id, x]));

export function EpisodeEditor() {
  const { id = '' } = useParams();
  const notify = useToast();
  const [episode, setEpisode] = useState<Episode | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [rewriting, setRewriting] = useState(false);
  const [generatingAll, setGeneratingAll] = useState(false);
  const [missing, setMissing] = useState<Background[] | null>(null);
  const paste = usePasteFlow<Episode>();

  const rendering = episode?.status === 'rendering';
  // While a rewrite is in flight the script is about to be replaced: lock inputs and Render too,
  // otherwise a render could start on the old script and finish against the new one.
  const readOnly = rendering || rewriting;
  const markRendering = useCallback(() => setEpisode((e) => (e ? { ...e, status: 'rendering' } : e)), []);

  const save = useCallback(
    async (d: Draft) => {
      try {
        setEpisode(await api.put<Episode>(`/api/episodes/${id}`, d));
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) markRendering();
        throw e;
      }
    },
    [id, markRendering],
  );
  const autosave = useAutosave({ value: draft, keyOf: (d) => (d ? keyOf(d) : ''), save: (d) => save(d!), enabled: Boolean(draft) && !readOnly });

  /** Takes the server's episode as the new starting point (load, rewrite, after a render). */
  const applyEpisode = useCallback(
    (ep: Episode) => {
      const next = { idea: ep.idea, script: ep.script };
      setEpisode(ep);
      setDraft(next);
      autosave.markSaved(next);
    },
    [autosave.markSaved],
  );

  const load = useCallback(async () => {
    try {
      const [ep, seriesList, characterList, backgrounds, settings] = await Promise.all([
        api.get<Episode>(`/api/episodes/${id}`),
        api.get<Series[]>('/api/series'),
        api.get<Character[]>('/api/characters'),
        api.get<Background[]>('/api/backgrounds'),
        api.get<{ ttsModel?: string }>('/api/settings').catch(() => undefined),
      ]);
      const series = seriesList.find((s) => s.id === ep.seriesId);
      if (!series) throw new Error('ไม่พบซีรีส์ของตอนนี้');
      const characters = byId(characterList);
      const cast = series.characterIds.map((cid) => characters[cid]).filter(Boolean);
      setLoaded({ series, cast, characters, backgrounds, ttsModel: settings?.ttsModel || DEFAULT_TTS_MODEL });
      applyEpisode(ep);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [id, applyEpisode]);

  useEffect(() => {
    void load();
  }, [load]);

  const audio = useLineAudio({
    episodeId: id,
    characters: loaded?.characters ?? {},
    narrator: loaded?.series.narrator,
    ttsModel: loaded?.ttsModel ?? DEFAULT_TTS_MODEL,
    readOnly,
    flush: autosave.flush,
    onAudio: (line) => setDraft((d) => d && { ...d, script: mergeAudio(d.script, [line]) }),
    onError: (m) => notify('error', m),
    onConflict: markRendering,
  });

  const reloadEpisode = useCallback(async () => {
    try {
      applyEpisode(await api.get<Episode>(`/api/episodes/${id}`));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }, [id, applyEpisode, notify]);

  const refreshMissing = useCallback(async () => {
    try {
      setMissing(await api.get<Background[]>(`/api/episodes/${id}/missing-images`));
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }, [id, notify]);
  // Re-check whenever the server's copy of the episode changes (load, autosave, rewrite).
  const updatedAt = episode?.updatedAt;
  useEffect(() => {
    if (updatedAt) void refreshMissing();
  }, [updatedAt, refreshMissing]);

  /** An image arrived for a waiting background: refresh the library so the preview shows it, and the missing list. */
  const imageUploaded = useCallback(async () => {
    try {
      const backgrounds = await api.get<Background[]>('/api/backgrounds');
      setLoaded((l) => (l ? { ...l, backgrounds } : l));
    } catch (e) {
      notify('error', errorMessage(e));
    }
    await refreshMissing();
  }, [notify, refreshMissing]);

  const backgroundMap = useMemo(() => byId(loaded?.backgrounds ?? []), [loaded]);

  if (loadError) {
    return (
      <div className="page">
        <div className="card empty" role="alert">{loadError}</div>
        <Link to="/">← กลับหน้าวันนี้</Link>
      </div>
    );
  }
  if (!episode || !loaded || !draft) return <div className="page muted">กำลังโหลด…</div>;

  const { script } = draft;
  const setScript = (s: Script) => setDraft({ ...draft, script: s });
  const setShots = (shots: Shot[]) => setScript({ ...script, shots });

  function addShot() {
    const prev = script.shots[script.shots.length - 1];
    const fallback = { backgroundId: loaded!.backgrounds[0]?.id ?? '', characterId: loaded!.cast[0]?.id ?? '' };
    setShots([...script.shots, newShot(prev, fallback)]);
  }

  async function rewrite() {
    setConfirm(null);
    autosave.cancel();
    setRewriting(true);
    try {
      const ep = await paste.run(() => api.post<Episode>(`/api/episodes/${id}/rewrite`, { idea: draft!.idea }));
      if (ep) applyEpisode(ep);
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setRewriting(false);
    }
  }

  async function submitPaste(text: string) {
    try {
      const ep = await paste.submit(text);
      if (ep) applyEpisode(ep);
    } catch (e) {
      notify('error', errorMessage(e));
    }
  }

  async function generateAll() {
    setGeneratingAll(true);
    try {
      if (!(await autosave.flush())) throw new Error('บันทึกบทไม่สำเร็จ แก้ข้อผิดพลาดก่อนแล้วค่อยสร้างเสียง');
      const ep = await api.post<Episode>(`/api/episodes/${id}/audio`);
      setEpisode(ep);
      setDraft((d) => d && { ...d, script: mergeAudio(d.script, allLines(ep.script)) });
      notify('success', 'สร้างเสียงทั้งตอนแล้ว');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) markRendering();
      notify('error', errorMessage(e));
    } finally {
      setGeneratingAll(false);
    }
  }

  const { status } = autosave;
  return (
    <div className="editor">
      <div className="editor-main">
        <header className="card editor-head">
          <div className="row">
            <Link to="/" className="back-link">← วันนี้</Link>
            <span className="muted">{loaded.series.name}</span>
            <span className="ep-no">EP.{episode.number}</span>
            <StatusBadge status={episode.status} />
          </div>
          <input
            className="title-input"
            aria-label="ชื่อตอน"
            value={script.title}
            readOnly={readOnly}
            onChange={(e) => setScript({ ...script, title: e.target.value })}
          />
          <div className="idea-row">
            <input
              aria-label="ไอเดีย"
              placeholder="ไอเดียของตอนนี้ (เว้นว่างให้ AI คิดเอง)"
              value={draft.idea}
              readOnly={readOnly}
              onChange={(e) => setDraft({ ...draft, idea: e.target.value })}
            />
            <Button loading={rewriting} disabled={readOnly} onClick={() => setConfirm({ kind: 'rewrite' })}>
              ✨ เขียนบทใหม่
            </Button>
          </div>
          <p className={`save-status save-${readOnly ? 'locked' : status.state}`} role={status.state === 'error' ? 'alert' : 'status'}>
            {rendering
              ? `🔒 ${RENDERING_MESSAGE}`
              : rewriting
                ? 'กำลังเขียนบทใหม่…'
                : status.state === 'saving'
                ? 'กำลังบันทึก…'
                : status.state === 'error'
                  ? status.error
                  : status.state === 'saved'
                    ? 'บันทึกแล้ว'
                    : 'แก้แล้วบันทึกให้อัตโนมัติ'}
          </p>
        </header>

        <MissingImages missing={missing ?? []} disabled={readOnly} onUploaded={() => void imageUploaded()} />

        {script.shots.map((shot, i) => (
          <ShotCard
            key={shot.id}
            shot={shot}
            index={i}
            count={script.shots.length}
            readOnly={readOnly}
            cast={loaded.cast}
            characters={loaded.characters}
            narrator={loaded.series.narrator}
            backgrounds={loaded.backgrounds}
            audioBusy={audio.busy}
            missingAudio={audio.missing}
            ttsModel={loaded.ttsModel}
            onChange={(s) => setShots(script.shots.map((x) => (x.id === s.id ? s : x)))}
            onMove={(d) => setShots(move(script.shots, i, d))}
            onDelete={() => setConfirm({ kind: 'deleteShot', index: i })}
            onPlay={(l) => void audio.play(l)}
            onRegenerate={(l) => void audio.regenerate(l)}
          />
        ))}
        {!readOnly && (
          <Button className="add-shot" onClick={addShot}>
            + เพิ่มช็อต
          </Button>
        )}
      </div>

      <aside className="editor-side">
        <EpisodePreview
          script={script}
          characters={loaded.characters}
          narrator={loaded.series.narrator}
          backgrounds={backgroundMap}
          subtitleStyle={loaded.series.subtitleStyle}
          ttsModel={loaded.ttsModel}
          readOnly={readOnly}
          generatingAudio={generatingAll}
          onGenerateAudio={generateAll}
        />
        <RenderPanel episode={episode} readOnly={readOnly} missingCount={missing ? missing.length : null} beforeRender={autosave.flush} onFinished={reloadEpisode} onRendering={markRendering} />
      </aside>

      {confirm?.kind === 'rewrite' && (
        <ConfirmDialog title="เขียนบทใหม่?" message="บทเดิมจะถูกแทนที่" confirmLabel="เขียนใหม่" onConfirm={rewrite} onCancel={() => setConfirm(null)} />
      )}
      {confirm?.kind === 'deleteShot' && (
        <ConfirmDialog
          title={`ลบช็อต ${confirm.index + 1}?`}
          message="บทพูดทั้งหมดในช็อตนี้จะหายไปด้วย"
          confirmLabel="ลบช็อต"
          onConfirm={() => {
            setShots(script.shots.filter((_, i) => i !== confirm.index));
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
      {paste.pending && <PastePrompt prompt={paste.pending.prompt} onSubmit={submitPaste} onCancel={paste.cancel} />}
    </div>
  );
}
