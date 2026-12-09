import fs from 'node:fs';
import path from 'node:path';
import { audioHash, isAudioFresh, type CharacterVoice, type Episode, type Line } from '@clip/core';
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
  return { ...line, audio: { file, durationMs: parsed.durationMs, mouth, hash } };
}

export async function ensureEpisodeAudio(episode: Episode, deps: AudioDeps): Promise<Episode> {
  const shots = [];
  for (const shot of episode.script.shots) {
    const lines: Line[] = [];
    for (const line of shot.lines) {
      const speaker = deps.repos.characters.get(line.speakerId);
      if (!speaker) throw new Error('ไม่พบตัวละครผู้พูด');
      lines.push(await ensureLineAudio(line, speaker.voice, deps));
    }
    shots.push({ ...shot, lines });
  }
  return deps.repos.episodes.update(episode.id, { script: { ...episode.script, shots } });
}
