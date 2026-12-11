import { useEffect, useState, type ReactNode } from 'react';
import { SettingsSchema, type Settings as ServerSettings } from '@clip/core';
import { api, errorMessage } from '../api';
import { Button } from '../components/Button';
import { useToast } from '../toast';

/** As the API returns it: keys are masked strings or null. */
type View = Omit<ServerSettings, 'claudeApiKey' | 'geminiApiKey' | 'azureKey'> & {
  claudeApiKey: string | null;
  geminiApiKey: string | null;
  azureKey: string | null;
};
type KeyField = 'claudeApiKey' | 'geminiApiKey' | 'azureKey';
type Draft = Partial<Omit<View, KeyField>> & Partial<Record<KeyField, string>>;

const DEFAULT_TTS_MODEL = SettingsSchema.parse({}).ttsModel;

const PROVIDERS: { value: ServerSettings['llmProvider']; label: string; help: string }[] = [
  { value: 'claude-cli', label: 'Claude (แพ็กเกจของคุณ)', help: 'ใช้ Claude Code ที่ล็อกอินไว้ในเครื่อง ไม่ต้องมีคีย์' },
  { value: 'claude-api', label: 'Claude API key', help: 'ใช้คีย์ของ Anthropic คิดเงินตามการใช้งาน' },
  { value: 'gemini', label: 'Gemini (ฟรี)', help: 'ใช้ Gemini แพ็กเกจฟรี มีโควตาต่อวัน' },
  { value: 'paste', label: 'คัดลอกวางเอง', help: 'แอปให้คำถามมา คุณนำไปถามใน Claude หรือ Gemini แล้ววางคำตอบกลับ' },
];

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card settings-card">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function Settings() {
  const notify = useToast();
  const [saved, setSaved] = useState<View | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [epsText, setEpsText] = useState<string | null>(null); // raw text while typing, so the field can be emptied

  useEffect(() => {
    api.get<View>('/api/settings').then(setSaved).catch((e) => notify('error', errorMessage(e)));
  }, [notify]);

  if (!saved) return <div className="page"><h1>ตั้งค่า</h1><p className="muted">กำลังโหลด...</p></div>;

  const value = <K extends keyof Draft>(k: K) => (k in draft ? draft[k] : saved[k as keyof View]) as Draft[K];
  const set = (patch: Draft) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = Object.keys(draft).length > 0;
  const provider = (value('llmProvider') ?? saved.llmProvider) as ServerSettings['llmProvider'];

  async function save() {
    setSaving(true);
    try {
      // Only changed fields; a key field is present only when the user typed a new one.
      const updated = await api.put<View>('/api/settings', draft);
      setSaved(updated);
      setDraft({});
      setEpsText(null);
      notify('success', 'บันทึกแล้ว');
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const keyInput = (id: string, label: string, field: KeyField) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="password"
        autoComplete="off"
        placeholder={saved[field] ?? 'ยังไม่ได้ตั้งค่า'}
        value={draft[field] ?? ''}
        onChange={(e) => {
          const v = e.target.value;
          setDraft((d) => {
            const next = { ...d };
            if (v === '') delete next[field];
            else next[field] = v;
            return next;
          });
        }}
      />
      {saved[field] && <span className="hint">มีคีย์ที่บันทึกไว้แล้ว ({saved[field]}) พิมพ์ใหม่เฉพาะเมื่อต้องการเปลี่ยน</span>}
    </div>
  );

  const nightHour = value('renderAfterHour') ?? null;

  return (
    <div className="page settings">
      <header className="page-head">
        <h1>ตั้งค่า</h1>
        <Button variant="primary" loading={saving} disabled={!dirty} onClick={save}>
          บันทึก
        </Button>
      </header>

      <Card title="การผลิต">
        <div className="field">
          <label htmlFor="eps">จำนวนตอนต่อวัน</label>
          <input
            id="eps"
            type="number"
            min={1}
            max={10}
            value={epsText ?? String(value('episodesPerDay') ?? '')}
            onChange={(e) => {
              setEpsText(e.target.value);
              const n = e.target.valueAsNumber;
              if (Number.isNaN(n)) return;
              if (n === saved.episodesPerDay) setDraft(({ episodesPerDay: _, ...rest }) => rest);
              else set({ episodesPerDay: n });
            }}
            onBlur={() => setEpsText(null)}
          />
          <span className="hint">ตั้งได้ 1–10 ตอน เวลากด “ร่างบทวันนี้”</span>
        </div>
      </Card>

      <Card title="AI เขียนบท">
        <fieldset className="radio-group">
          <legend>เลือกวิธีให้ AI เขียนบท</legend>
          {PROVIDERS.map((p) => (
            <label key={p.value} className={`radio${provider === p.value ? ' selected' : ''}`}>
              <input
                type="radio"
                name="llmProvider"
                checked={provider === p.value}
                onChange={() => (p.value === saved.llmProvider ? setDraft(({ llmProvider: _, ...r }) => r) : set({ llmProvider: p.value }))}
              />
              <span>
                <strong>{p.label}</strong>
                <small>{p.help}</small>
              </span>
            </label>
          ))}
        </fieldset>

        <label className="toggle">
          <input
            type="checkbox"
            checked={(value('llmFallback') ?? 'none') === 'gemini'}
            onChange={(e) => {
              const next = e.target.checked ? 'gemini' : 'none';
              if (next === saved.llmFallback) setDraft(({ llmFallback: _, ...r }) => r);
              else set({ llmFallback: next });
            }}
          />
          <span>ถ้า Claude ใช้ไม่ได้ ให้ใช้ Gemini แทน</span>
        </label>

        <div className="grid-2">
          {keyInput('claude-key', 'Claude API key', 'claudeApiKey')}
          <div className="field">
            <label htmlFor="claude-model">โมเดล Claude</label>
            <input id="claude-model" value={value('claudeModel') ?? ''} onChange={(e) => set({ claudeModel: e.target.value })} />
          </div>
          {keyInput('gemini-key', 'Gemini API key', 'geminiApiKey')}
          <div className="field">
            <label htmlFor="gemini-model">โมเดล Gemini</label>
            <input id="gemini-model" value={value('geminiModel') ?? ''} onChange={(e) => set({ geminiModel: e.target.value })} />
          </div>
        </div>
      </Card>

      <Card title="เสียงพากย์">
        <div className="field">
          <label htmlFor="tts-model">รุ่นเสียง Gemini</label>
          <input id="tts-model" value={value('ttsModel') ?? DEFAULT_TTS_MODEL} onChange={(e) => set({ ttsModel: e.target.value })} />
        </div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={(value('voiceFallback') ?? 'azure') === 'azure'}
            onChange={(e) => {
              const next = e.target.checked ? 'azure' : 'none';
              if (next === saved.voiceFallback) setDraft(({ voiceFallback: _, ...r }) => r);
              else set({ voiceFallback: next });
            }}
          />
          <span>ใช้ Azure สำรองเมื่อ Gemini ใช้ไม่ได้</span>
        </label>
        <div className="grid-2">
          {keyInput('azure-key', 'Azure Speech key', 'azureKey')}
          <div className="field">
            <label htmlFor="azure-region">ภูมิภาค (region)</label>
            <input id="azure-region" value={value('azureRegion') ?? ''} onChange={(e) => set({ azureRegion: e.target.value })} />
            <span className="hint">
              สมัครคีย์ฟรีได้ที่{' '}
              <a href="https://portal.azure.com" target="_blank" rel="noreferrer">
                Azure Portal
              </a>
            </span>
          </div>
        </div>
      </Card>

      <Card title="การเรนเดอร์">
        <label className="toggle">
          <input type="checkbox" checked={value('renderSafeMode') ?? true} onChange={(e) => set({ renderSafeMode: e.target.checked })} />
          <span>
            โหมดถนอมเครื่อง
            <small>เรนเดอร์ช้าลงแต่เครื่องร้อนน้อยลง</small>
          </span>
        </label>
        <div className="field">
          <label htmlFor="night">เรนเดอร์ตอนกลางคืน</label>
          <select
            id="night"
            value={nightHour === null ? 'off' : String(nightHour)}
            onChange={(e) => set({ renderAfterHour: e.target.value === 'off' ? null : Number(e.target.value) })}
          >
            <option value="off">ปิด (เรนเดอร์ทันที)</option>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                รอเรนเดอร์ตอน {String(h).padStart(2, '0')}:00 น.
              </option>
            ))}
          </select>
        </div>
      </Card>
    </div>
  );
}
