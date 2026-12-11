import fs from 'node:fs';
import path from 'node:path';
import {
  NARRATOR_ID,
  audioHash,
  isAudioFresh,
  type CharacterVoice,
  type Episode,
  type Line,
  type Script,
  type Series,
} from '@clip/core';
import { parseWav } from '../audio/wav';
import { mouthEnvelope } from '../audio/mouth';
import { NotFoundError, type Repos } from '../db/repos';
import { VoiceError, buildSsml, synthesizeAzure } from '../voice/azure';
import { synthesizeGemini } from '../voice/gemini';

export interface AudioDeps {
  repos: Repos;
  audioDir: string;
  fetchImpl?: typeof fetch;
}

/** Reserved narrator lines use the series narrator (a character's voice, or a standalone voice). */
export function resolveSpeakerVoice(line: Line, series: Series, repos: Repos): CharacterVoice {
  if (line.kind === 'narration' || line.speakerId === NARRATOR_ID) {
    const { characterId, voice } = series.narrator;
    if (characterId) {
      const c = repos.characters.get(characterId);
      if (c) return c.voice;
    }
    if (voice) return voice;
    throw new Error('ยังไม่ได้ตั้งผู้บรรยายของซีรีส์นี้');
  }
  const speaker = repos.characters.get(line.speakerId);
  if (!speaker) throw new NotFoundError('ไม่พบตัวละครผู้พูด');
  return speaker.voice;
}

const FALLBACK_AZURE = {
  provider: 'azure' as const,
  voiceName: 'th-TH-PremwadeeNeural' as const,
  pitchPct: 0,
  ratePct: 0,
};

function linePrefix(line: Line): string {
  const t = line.text;
  return `บรรทัด "${t.length > 20 ? `${t.slice(0, 20)}…` : t}": `;
}

function writeAtomic(fullPath: string, wav: Buffer, dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${fullPath}.tmp`;
  fs.writeFileSync(tmp, wav);
  fs.renameSync(tmp, fullPath);
}

async function synthAzure(line: Line, voice: Extract<CharacterVoice, { provider: 'azure' }>, deps: AudioDeps): Promise<Buffer> {
  const { azureKey, azureRegion } = deps.repos.settings.get();
  if (!azureKey) throw new VoiceError('ยังไม่ได้ใส่คีย์ Azure ในหน้าตั้งค่า');
  return synthesizeAzure(buildSsml(line.reading ?? line.text, voice), {
    key: azureKey,
    region: azureRegion,
    fetchImpl: deps.fetchImpl,
  });
}

function withAudio(line: Line, wav: Buffer, file: string, hash: string, provider: 'azure' | 'gemini', fallback: boolean): Line {
  const parsed = parseWav(wav);
  const mouth = mouthEnvelope(parsed.samples, parsed.sampleRate);
  return { ...line, audio: { file, durationMs: parsed.durationMs, mouth, hash, provider, fallback } };
}

export async function ensureLineAudio(line: Line, voice: CharacterVoice, deps: AudioDeps): Promise<Line> {
  const settings = deps.repos.settings.get();
  const model = voice.provider === 'gemini' ? settings.ttsModel : undefined;
  // Fresh only if the hash matches, the wav is still on disk, and it is not an Azure fallback
  // (fallback lines retry Gemini on the next generate).
  if (
    !line.audio?.fallback &&
    isAudioFresh(line, voice, model) &&
    fs.existsSync(path.join(deps.audioDir, line.audio!.file))
  ) {
    return line;
  }

  const hash = audioHash(line, voice, model);
  const file = `${hash}.wav`;
  const fullPath = path.join(deps.audioDir, file);

  if (fs.existsSync(fullPath)) {
    return withAudio(line, fs.readFileSync(fullPath), file, hash, voice.provider, false);
  }

  if (voice.provider === 'azure') {
    const wav = await synthAzure(line, voice, deps);
    writeAtomic(fullPath, wav, deps.audioDir);
    return withAudio(line, wav, file, hash, 'azure', false);
  }

  if (!settings.geminiApiKey) throw new VoiceError('ยังไม่ได้ใส่ Gemini API key ในหน้าตั้งค่า');
  try {
    const wav = await synthesizeGemini({
      text: line.text,
      voiceName: voice.voiceName,
      style: [voice.stylePrompt, line.emotion].filter(Boolean).join(', '),
      model: settings.ttsModel,
      key: settings.geminiApiKey,
      fetchImpl: deps.fetchImpl,
    });
    writeAtomic(fullPath, wav, deps.audioDir);
    return withAudio(line, wav, file, hash, 'gemini', false);
  } catch (err) {
    if (!(err instanceof VoiceError)) throw err;
    if (settings.voiceFallback === 'azure' && settings.azureKey) {
      const fbHash = audioHash(line, FALLBACK_AZURE);
      const fbFile = `${fbHash}.wav`;
      const fbPath = path.join(deps.audioDir, fbFile);
      let wav: Buffer;
      if (fs.existsSync(fbPath)) wav = fs.readFileSync(fbPath);
      else {
        try {
          wav = await synthAzure(line, FALLBACK_AZURE, deps);
        } catch (azureErr) {
          if (azureErr instanceof VoiceError) throw new VoiceError(linePrefix(line) + azureErr.message);
          throw azureErr;
        }
        writeAtomic(fbPath, wav, deps.audioDir);
      }
      return withAudio(line, wav, fbFile, fbHash, 'azure', true);
    }
    throw new VoiceError(linePrefix(line) + err.message);
  }
}

/**
 * Puts freshly synthesized audio into the latest script, but only into lines whose id, speaker,
 * text and reading are unchanged (synthesis is slow; the user may have edited meanwhile).
 */
export function mergeAudio(latest: Script, synthesized: Map<string, Line>): Script {
  return {
    ...latest,
    shots: latest.shots.map((shot) => ({
      ...shot,
      lines: shot.lines.map((l) => {
        const s = synthesized.get(l.id);
        const same = s && s.speakerId === l.speakerId && s.text === l.text && s.reading === l.reading;
        return same && s.audio ? { ...l, audio: s.audio } : l;
      }),
    })),
  };
}

export async function ensureEpisodeAudio(episode: Episode, deps: AudioDeps): Promise<Episode> {
  const synthesized = new Map<string, Line>();
  const series = deps.repos.series.get(episode.seriesId);
  if (!series) throw new NotFoundError('ไม่พบซีรีส์');
  for (const shot of episode.script.shots) {
    for (const line of shot.lines) {
      synthesized.set(line.id, await ensureLineAudio(line, resolveSpeakerVoice(line, series, deps.repos), deps));
    }
  }
  // Synthesis is slow: re-read so a script written meanwhile (e.g. a rewrite) is never clobbered
  // by the stale one; audio only lands on lines that are unchanged.
  const latest = deps.repos.episodes.get(episode.id) ?? episode;
  return deps.repos.episodes.update(episode.id, { script: mergeAudio(latest.script, synthesized) });
}
