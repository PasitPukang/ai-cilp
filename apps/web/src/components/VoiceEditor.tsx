import { useEffect, useId, useState } from 'react';
import { AZURE_THAI_VOICES, type AzureThaiVoice, type CharacterVoice } from '@clip/core';
import { api, errorMessage } from '../api';
import { VOICE_LABEL } from '../labels';

const VOICE_BOUND = 50;
const DEFAULT_AZURE: Extract<CharacterVoice, { provider: 'azure' }> = { provider: 'azure', voiceName: 'th-TH-PremwadeeNeural', pitchPct: 0, ratePct: 0 };

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="slider-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={-VOICE_BOUND} max={VOICE_BOUND} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id}>{value > 0 ? `+${value}` : value}%</output>
    </div>
  );
}

/** Provider radio plus the fields of the chosen provider. Controlled: the parent owns the voice. */
export function VoiceEditor({ voice, onChange }: { voice: CharacterVoice; onChange: (v: CharacterVoice) => void }) {
  const [geminiVoices, setGeminiVoices] = useState<string[] | null>(null);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  // Remember what the user had for the provider they switch away from.
  const [lastAzure, setLastAzure] = useState(voice.provider === 'azure' ? voice : DEFAULT_AZURE);
  const [lastGemini, setLastGemini] = useState<Extract<CharacterVoice, { provider: 'gemini' }> | null>(voice.provider === 'gemini' ? voice : null);
  const ids = { group: useId(), select: useId(), style: useId() };
  const isGemini = voice.provider === 'gemini';

  useEffect(() => {
    if (!isGemini || geminiVoices) return;
    let alive = true;
    api
      .get<{ voices: string[] }>('/api/voices/gemini')
      .then((r) => alive && setGeminiVoices(r.voices))
      .catch((e) => alive && setVoicesError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [isGemini, geminiVoices]);

  // Once the list is known, a current voice that is not in it snaps to the first listed voice.
  useEffect(() => {
    if (voice.provider === 'gemini' && geminiVoices && geminiVoices.length > 0 && !geminiVoices.includes(voice.voiceName)) {
      onChange({ ...voice, voiceName: geminiVoices[0] });
    }
  }, [voice, geminiVoices, onChange]);

  function choose(provider: CharacterVoice['provider']) {
    if (provider === voice.provider) return;
    if (voice.provider === 'azure') setLastAzure(voice);
    else setLastGemini(voice);
    if (provider === 'azure') return onChange(lastAzure);
    onChange(lastGemini ?? { provider: 'gemini', voiceName: geminiVoices?.[0] ?? 'Kore', stylePrompt: '' });
  }

  const options = voice.provider === 'gemini' ? (geminiVoices ?? []) : [];

  return (
    <>
      <fieldset className="radio-group" aria-label="ผู้ให้บริการเสียง">
        <label className={`radio${isGemini ? ' selected' : ''}`}>
          <input type="radio" name={ids.group} checked={isGemini} onChange={() => choose('gemini')} />
          <span><strong>Gemini (มีอารมณ์)</strong></span>
        </label>
        <label className={`radio${!isGemini ? ' selected' : ''}`}>
          <input type="radio" name={ids.group} checked={!isGemini} onChange={() => choose('azure')} />
          <span><strong>Azure</strong></span>
        </label>
      </fieldset>

      {voice.provider === 'azure' ? (
        <>
          <div className="field">
            <label htmlFor={ids.select}>เสียง</label>
            <select id={ids.select} value={voice.voiceName} onChange={(e) => onChange({ ...voice, voiceName: e.target.value as AzureThaiVoice })}>
              {AZURE_THAI_VOICES.map((v) => (
                <option key={v} value={v}>
                  {VOICE_LABEL[v]}
                </option>
              ))}
            </select>
          </div>
          <Slider label="ระดับเสียง" value={voice.pitchPct} onChange={(pitchPct) => onChange({ ...voice, pitchPct })} />
          <Slider label="ความเร็ว" value={voice.ratePct} onChange={(ratePct) => onChange({ ...voice, ratePct })} />
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor={ids.select}>เสียง</label>
            <select id={ids.select} value={voice.voiceName} onChange={(e) => onChange({ ...voice, voiceName: e.target.value })}>
              {!geminiVoices && <option value={voice.voiceName}>{voice.voiceName}</option>}
              {options.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            {voicesError && <span className="error-text">โหลดรายชื่อเสียง Gemini ไม่ได้: {voicesError}</span>}
            {!geminiVoices && !voicesError && <span className="hint">กำลังโหลดรายชื่อเสียง…</span>}
          </div>
          <div className="field">
            <label htmlFor={ids.style}>สไตล์เสียงพื้นฐาน</label>
            <input
              id={ids.style}
              value={voice.stylePrompt}
              maxLength={200}
              placeholder="เช่น เสียงใส ร่าเริง พูดเร็วนิดๆ"
              onChange={(e) => onChange({ ...voice, stylePrompt: e.target.value })}
            />
          </div>
        </>
      )}
    </>
  );
}
