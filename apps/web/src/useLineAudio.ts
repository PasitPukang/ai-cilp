import { useCallback, useEffect, useRef, useState } from 'react';
import { isAudioFresh, type Character, type Line, type Series } from '@clip/core';
import { voiceForLine } from './lineVoice';
import { api, ApiError, errorMessage } from './api';
import type { AudioBusy } from './components/LineCard';

type Options = {
  episodeId: string;
  characters: Record<string, Character>;
  narrator?: Series['narrator'];
  /** Settings ttsModel: part of the cache hash of Gemini lines. */
  ttsModel: string;
  readOnly: boolean;
  /** Saves pending edits first: the server makes the voice from the stored line. */
  flush: () => Promise<boolean>;
  onAudio: (line: Line) => void;
  onError: (message: string) => void;
  onConflict: () => void;
};

/** ▶ ฟัง / 🔄 สร้างเสียงใหม่ for single lines; one line plays at a time. */
export function useLineAudio({ episodeId, characters, narrator, ttsModel, readOnly, flush, onAudio, onError, onConflict }: Options) {
  const [busy, setBusyMap] = useState<Record<string, AudioBusy>>({});
  const [missing, setMissing] = useState<Set<string>>(() => new Set());
  const player = useRef<{ lineId: string; audio: HTMLAudioElement } | null>(null);

  const setBusy = (lineId: string, value: AudioBusy) => setBusyMap((m) => ({ ...m, [lineId]: value }));
  const setMissingFor = (lineId: string, value: boolean) =>
    setMissing((s) => {
      if (s.has(lineId) === value) return s;
      const next = new Set(s);
      if (value) next.add(lineId);
      else next.delete(lineId);
      return next;
    });

  const stop = useCallback(() => {
    const current = player.current;
    if (!current) return;
    current.audio.pause();
    player.current = null;
    setBusyMap((m) => ({ ...m, [current.lineId]: null }));
  }, []);
  useEffect(() => stop, [stop]);

  async function playFile(lineId: string, file: string): Promise<boolean> {
    stop();
    const audio = new Audio(`/files/audio/${encodeURIComponent(file)}`);
    player.current = { lineId, audio };
    audio.onended = () => {
      if (player.current?.audio === audio) stop();
    };
    setBusy(lineId, 'playing');
    try {
      await audio.play();
      return true;
    } catch {
      if (player.current?.audio === audio) stop();
      return false;
    }
  }

  async function generate(line: Line): Promise<Line | undefined> {
    if (readOnly) {
      onError('กำลังเรนเดอร์อยู่ สร้างเสียงใหม่ไม่ได้ตอนนี้');
      return undefined;
    }
    setBusy(line.id, 'generating');
    try {
      if (!(await flush())) {
        onError('บันทึกบทไม่สำเร็จ แก้ข้อผิดพลาดก่อนแล้วค่อยสร้างเสียง');
        return undefined;
      }
      const updated = await api.post<Line>(`/api/episodes/${episodeId}/lines/${line.id}/audio`);
      setMissingFor(line.id, false);
      onAudio(updated);
      return updated;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) onConflict();
      onError(errorMessage(e));
      return undefined;
    } finally {
      setBusy(line.id, null);
    }
  }

  async function generateAndPlay(line: Line) {
    const updated = await generate(line);
    if (updated?.audio && !(await playFile(line.id, updated.audio.file))) onError('เล่นเสียงไม่ได้ ลองกดฟังอีกครั้ง');
  }

  async function play(line: Line) {
    if (busy[line.id] === 'playing') return stop();
    const voice = voiceForLine(line, characters, narrator);
    const fresh = Boolean(voice && line.audio && isAudioFresh(line, voice, voice.provider === 'gemini' ? ttsModel : undefined) && !missing.has(line.id));
    if (fresh && (await playFile(line.id, line.audio!.file))) return;
    // Stale, never made, or the file is gone: make it, then play.
    if (fresh) setMissingFor(line.id, true);
    await generateAndPlay(line);
  }

  return { busy, missing, play, regenerate: generateAndPlay };
}
