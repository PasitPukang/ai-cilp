import fs from 'node:fs';
import path from 'node:path';
import { audioHash, isAudioFresh, type CharacterVoice, type Episode, type Line, type Script } from '@clip/core';
import { parseWav } from '../audio/wav';
import { mouthEnvelope } from '../audio/mouth';
import type { Repos } from '../db/repos';
import { VoiceError, buildSsml, synthesizeAzure } from '../voice/azure';

export interface AudioDeps {
  repos: Repos;
  audioDir: string;
  fetchImpl?: typeof fetch;
}

export async function ensureLineAudio(line: Line, voice: CharacterVoice, deps: AudioDeps): Promise<Line> {
  if (voice.provider !== 'azure') throw new VoiceError('ยังไม่รองรับเสียง Gemini');
  // Fresh only if the hash matches and the wav is still on disk (it may have been deleted).
  if (isAudioFresh(line, voice) && fs.existsSync(path.join(deps.audioDir, line.audio!.file))) return line;

  const hash = audioHash(line, voice);
  const file = `${hash}.wav`;
  const fullPath = path.join(deps.audioDir, file);

  let wav: Buffer;
  if (fs.existsSync(fullPath)) {
    wav = fs.readFileSync(fullPath);
  } else {
    const { azureKey, azureRegion } = deps.repos.settings.get();
    if (!azureKey) throw new VoiceError('ยังไม่ได้ใส่คีย์ Azure ในหน้าตั้งค่า');
    wav = await synthesizeAzure(buildSsml(line.reading ?? line.text, voice), {
      key: azureKey,
      region: azureRegion,
      fetchImpl: deps.fetchImpl,
    });
    fs.mkdirSync(deps.audioDir, { recursive: true });
    const tmp = `${fullPath}.tmp`;
    fs.writeFileSync(tmp, wav);
    fs.renameSync(tmp, fullPath);
  }

  const parsed = parseWav(wav);
  const mouth = mouthEnvelope(parsed.samples, parsed.sampleRate);
  return { ...line, audio: { file, durationMs: parsed.durationMs, mouth, hash, provider: 'azure', fallback: false } };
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
  for (const shot of episode.script.shots) {
    for (const line of shot.lines) {
      const speaker = deps.repos.characters.get(line.speakerId);
      if (!speaker) throw new Error('ไม่พบตัวละครผู้พูด');
      synthesized.set(line.id, await ensureLineAudio(line, speaker.voice, deps));
    }
  }
  // Synthesis is slow: re-read so a script written meanwhile (e.g. a rewrite) is never clobbered
  // by the stale one; audio only lands on lines that are unchanged.
  const latest = deps.repos.episodes.get(episode.id) ?? episode;
  return deps.repos.episodes.update(episode.id, { script: mergeAudio(latest.script, synthesized) });
}
