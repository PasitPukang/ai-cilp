# Library + Gemini Voice (Round A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Characters and scenes are created once and reused from a persistent library (scenes made in the Gemini app from system-written prompts, then uploaded); scripts mix narration and dialogue with a per-line emotion; voices use Gemini TTS (free quota) with Azure fallback; subtitle centring bug fixed and bottom placement added.

**Architecture:** Extends the Phase 1 monorepo in place. `@clip/core` schemas gain backward-compatible fields (zod defaults so old `data\app.db` rows still parse). Server gains a Gemini TTS adapter behind the existing `ensureLineAudio` pipeline, a "waiting" state for backgrounds with an upload-to-fill route (ffmpeg normalises images), and script-prompt changes. Web gains the library/prompt flow, voice/narrator/settings controls and a missing-images bar.

**Tech Stack:** TypeScript, zod, Fastify 5, better-sqlite3, Remotion 4, React 18, vitest, ffmpeg-static (already a dependency — no new native modules).

**Spec:** `docs/superpowers/specs/2026-12-11-visual-voice-upgrade-design.md` — Round A only (section 2.1). Phase 1 spec: `docs/superpowers/specs/2026-12-09-ai-clip-system-design.md`.

## Global Constraints

- All UI text and user-facing error messages in Thai.
- Old data must keep loading: every new field has a zod default; no startup rewrite of existing rows (spec 9.14).
- Before the first write of any v2-shaped row, copy `data\app.db` to `data\backup\app-<YYYYMMDD-HHmmss>.db` once; then set setting `schemaVersion: 2` (spec 9.14).
- No paid API calls the user did not choose; image generation is never called from the server (spec 2, 4).
- Gemini TTS: model default `gemini-3.8-flash-tts`; call GenerateContent one line per request, single speaker; emotion goes in `speech_metadata.style`, never in the spoken text; request `AUDIO_L16` and read the sample rate from the response mimeType (never hardcode) (spec 9.3).
- Narrator id is the reserved string `narrator`; narration lines never move any mouth (spec 9.2).
- Script writer uses only library ids unless the series has `allowNewBackgrounds: true` (default `false`) (spec 6.0).
- Rendering is refused (HTTP 409, Thai message with the count) while any background used by the episode is `waiting` (spec 9.12).
- Uploads: PNG/JPG/WebP, ≤ 20 MB, short side ≥ 1080 px; backgrounds centre-cropped/scaled to 1300×1920; non-portrait accepted with a Thai warning (spec 9.8).
- Subtitle position default stays `top` (spec 9.11).
- Commit trailer on every commit:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_017DGZ9YfDgJArgqjDdxnobz`

## Review Focus

1. Gemini returns 429 / quota exhausted mid-episode → those lines fall back to Azure (if a key exists) and are flagged; if Azure is also missing, a Thai error names the line — never a silent empty audio. (Task 3 test)
2. An old episode/character/background/series row from Phase 1 (no new fields) loads, renders and re-saves without loss. (Task 1 test with a captured Phase 1 JSON fixture)
3. The LLM returns a narration line with a character speakerId, or a dialogue line whose speaker is not in the shot, or a shot with 0 characters containing dialogue → validation issue, retried by `generateValidated`, not saved. (Task 1 + Task 5 tests)
4. Uploaded file is a landscape 4:3 JPG, a 600×800 PNG, a `.webp` renamed `.png`, or a 25 MB file → normalised with warning / rejected in Thai respectively. (Task 6 test)
5. A long subtitle line of heavy glyphs scaled to fit stays horizontally centred inside the frame. (Task 4 test)

---

### Task 1: Core schema v2 and audio hash

**Files:**
- Modify: `packages/core/src/schemas.ts`, `packages/core/src/registries.ts`, `packages/core/src/audioHash.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/schemas-v2.test.ts`, `packages/core/test/audioHash.test.ts`
- Create fixture: `packages/core/test/fixtures/phase1-episode.json` (copy a Phase 1 episode shape from existing tests)

**Interfaces — Produces:**
- `NARRATOR_ID = 'narrator'` (registries)
- `LINE_KINDS = ['narration','dialogue'] as const`
- `LineSchema` adds `kind: z.enum(LINE_KINDS).default('dialogue')`, `emotion: z.string().max(60).default('')`
- `LineAudioSchema` adds `provider: z.enum(['azure','gemini']).default('azure')`, `fallback: z.boolean().default(false)`
- `ShotSchema.characters` → `.min(0).max(3)`
- `CharacterVoiceSchema` = discriminated union on `provider`: `{provider:'azure', voiceName: AzureThaiVoice, pitchPct, ratePct}` | `{provider:'gemini', voiceName: z.string().min(1), stylePrompt: z.string().max(200).default('')}`
- `BackgroundSchema` adds `status: z.enum(['ready','waiting']).default('ready')`, `description: z.string().default('')`, `prompt: z.string().default('')`, `key: z.string().optional()`; refine: `kind:'image' && status:'ready'` ⇒ `imageFile` present
- `SeriesSchema` adds `narrator: z.object({ characterId: z.string().optional(), voice: CharacterVoiceSchema.optional() }).default({})`, `allowNewBackgrounds: z.boolean().default(false)`; `subtitleStyle` adds `position: z.enum(['top','bottom']).default('top')`
- `SettingsSchema` adds `ttsModel: z.string().default('gemini-3.8-flash-tts')`, `voiceFallback: z.enum(['none','azure']).default('azure')`, `schemaVersion: z.number().default(1)`
- `makeScriptSchema(ctx)` rules: narration ⇒ `speakerId === NARRATOR_ID`; dialogue ⇒ speaker is a known character in the shot; shot with 0 characters ⇒ every line is narration; a `backgroundId` of the form `new:<key>` is accepted only when `ctx.allowNewBackgrounds` is true (add optional `allowNewBackgrounds?: boolean` to ctx).
- `audioHash(line: Line, voice: CharacterVoice, model?: string): string` — hash input array `[voice.provider, voice.voiceName, voice.provider==='azure' ? voice.pitchPct : voice.stylePrompt, voice.provider==='azure' ? voice.ratePct : model ?? '', line.emotion, line.reading ?? line.text]`. Existing Azure hashes will change; that is accepted (audio regenerates once) — record in the commit message.
- `isAudioFresh(line, voice, model?)` same extra param.

- [ ] **Step 1: Write failing tests** — `schemas-v2.test.ts`:
  - `parses a Phase 1 episode fixture with defaults` → every line `kind==='dialogue'`, `emotion===''`; `EpisodeSchema.parse(fixture)` round-trips through JSON without throwing.
  - `old azure character voice still parses` and `gemini voice parses with default stylePrompt ''`.
  - `rejects narration with a character speakerId`, `rejects dialogue speaker not in shot`, `rejects 0-character shot with dialogue`, `accepts 0-character all-narration shot`, `rejects new:<key> background unless allowNewBackgrounds`.
  - `waiting image background needs no imageFile; ready image background does`.
  - `audioHash differs when emotion differs`, `audioHash differs between models for gemini voices`, `audioHash for azure ignores model`.
- [ ] **Step 2:** `npx vitest run packages/core` → new tests FAIL.
- [ ] **Step 3:** Implement the schema changes above; fix any type errors that now surface in server/web/video with minimal edits (e.g. narrow `voice.provider==='azure'` in `buildSsml`), without behaviour changes.
- [ ] **Step 4:** `npx vitest run` → all PASS; `npx tsc --noEmit -p packages/core && npx tsc --noEmit -p apps/server && npx tsc --noEmit -p apps/web && npx tsc --noEmit -p packages/video` clean.
- [ ] **Step 5:** Commit `feat(core): schema v2 for narration, emotion, gemini voices, waiting backgrounds`.

### Task 2: Gemini TTS adapter

**Files:**
- Create: `apps/server/src/voice/gemini.ts`, `apps/server/src/voice/pcm.ts`
- Test: `apps/server/test/voice-gemini.test.ts`

**Interfaces — Produces:**
- `class VoiceQuotaError extends VoiceError` (quota/rate limit; message `โควตาเสียง Gemini หมดชั่วคราว`)
- `pcmToWav(pcm: Buffer, sampleRate: number, channels = 1): Buffer` (16-bit little-endian)
- `parseL16Rate(mimeType: string): number` — reads `rate=NNNN`; throws `VoiceError('รูปแบบเสียงจาก Gemini ไม่รองรับ')` if absent
- `synthesizeGemini(input: { text: string; voiceName: string; style: string; model: string; key: string; fetchImpl?: typeof fetch }): Promise<Buffer>` → WAV bytes. POST `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, header `x-goog-api-key`, body `{ contents:[{ role:'user', parts:[{ text, speech_metadata: { style } }] }], generationConfig:{ responseModalities:['AUDIO'], responseMimeType:'AUDIO_L16', speechConfig:{ voiceConfig:{ prebuiltVoiceConfig:{ voiceName } } } } }`; omit `speech_metadata` when style is empty. Read `candidates[0].content.parts[*].inlineData` (`data` base64, `mimeType`). If mimeType starts `audio/wav`, return data as-is.
- Error mapping: 429 or body status `RESOURCE_EXHAUSTED` → `VoiceQuotaError`; 400/403 → `VoiceError('คีย์ Gemini ใช้ไม่ได้ หรือรุ่นเสียงนี้ใช้ไม่ได้')`; network → `VoiceError('ติดต่อ Gemini ไม่ได้')`; no audio part → `VoiceError('Gemini ไม่ส่งเสียงกลับมา')`.
- `listGeminiVoices(key: string, fetchImpl?: typeof fetch): Promise<string[]>` → GET `https://generativelanguage.googleapis.com/v1beta/voices`, maps `voices[].name`; on any failure returns `GEMINI_FALLBACK_VOICES` (export: `['Kore','Aoede','Leda','Zephyr','Puck','Charon','Fenrir','Orus']`).

- [ ] **Step 1: Failing tests** with a fake `fetchImpl`: `builds request with speech_metadata.style and never puts emotion in text`; `omits speech_metadata when style is empty`; `wraps L16 24000 Hz pcm into a valid wav` (parse with existing `parseWav`, `sampleRate===24000`, duration matches sample count); `uses rate from mimeType 16000`; `maps 429 to VoiceQuotaError`; `maps RESOURCE_EXHAUSTED body to VoiceQuotaError`; `maps 403 to Thai key error`; `listGeminiVoices falls back on 500`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `npx vitest run apps/server/test/voice-gemini.test.ts` PASS.
- [ ] **Step 5:** Commit `feat(server): gemini tts adapter with pcm to wav`.

### Task 3: Audio pipeline — providers, narrator, emotion, fallback

**Files:**
- Modify: `apps/server/src/services/audioService.ts`, `apps/server/src/routes/characters.ts`, `apps/server/src/routes/settings.ts`, `apps/server/src/routes/episodes.ts` (line-audio route if it resolves speakers)
- Create: `apps/server/src/routes/voices.ts` (register in `app.ts`)
- Test: `apps/server/test/audio-v2.test.ts`

**Interfaces:**
- Consumes: Task 1 types, Task 2 `synthesizeGemini`, `VoiceQuotaError`, `listGeminiVoices`.
- Produces:
  - `resolveSpeakerVoice(line: Line, series: Series, repos: Repos): CharacterVoice` — narration: `series.narrator.characterId` → that character's voice; else `series.narrator.voice`; else throw `Error('ยังไม่ได้ตั้งผู้บรรยายของซีรีส์นี้')`. Dialogue: the character's voice (existing behaviour).
  - `ensureLineAudio(line, voice, deps)` dispatches on `voice.provider`; gemini uses `settings.geminiApiKey` (missing → `VoiceError('ยังไม่ได้ใส่ Gemini API key ในหน้าตั้งค่า')`), `settings.ttsModel`, style = `[voice.stylePrompt, line.emotion].filter(Boolean).join(', ')`. On `VoiceQuotaError` (or any `VoiceError` from Gemini) with `voiceFallback==='azure'` and an Azure key present → synthesise with Azure voice `th-TH-PremwadeeNeural`, pitch 0, rate 0, and store `audio.provider='azure'`, `audio.fallback=true`, hash computed for that Azure voice. Otherwise rethrow with the line text prefix: `บรรทัด "<first 20 chars>…": <message>`.
  - A line whose `audio.fallback===true` is never treated as fresh (so the next generate retries Gemini).
  - `ensureEpisodeAudio(episode, deps)` uses `resolveSpeakerVoice` with the episode's series.
  - `GET /api/voices/gemini` → `{ voices: string[] }`.
  - `POST /characters/:id/voice-test` accepts gemini voices and an optional `emotion` string.
  - `PUT /settings` accepts `ttsModel`, `voiceFallback`.
- Also in this task: `backupBeforeV2(dataDir: string, repos: Repos): void` in `apps/server/src/db/backup.ts`, called by repos' write paths for series/characters/backgrounds/episodes when `settings.schemaVersion < 2`: copies `app.db` via better-sqlite3 `db.backup()` to `data/backup/app-<stamp>.db`, then sets `schemaVersion: 2`. Test: `backs up once before first write`.

- [ ] **Step 1: Failing tests** (fake fetch for both providers): `narration line uses narrator character voice and gemini`; `throws Thai error when series has no narrator`; `emotion reaches speech_metadata.style`; `quota error falls back to azure and flags line`; `fallback line is regenerated next time via gemini`; `no azure key on quota error → Thai error naming the line`; `GET /api/voices/gemini returns fallback list without key`; `backs up once before first write`.
- [ ] **Step 2–4:** fail → implement → `npx vitest run apps/server` PASS.
- [ ] **Step 5:** Commit `feat(server): gemini voices, narrator, emotion and azure fallback`.

### Task 4: Video — narration without mouths, empty shots, subtitle fixes

**Files:**
- Modify: `packages/video/src/Episode.tsx`, `packages/video/src/Subtitles.tsx`
- Test: `packages/video/test/episode-narration.test.tsx`, `packages/video/test/subtitles.test.tsx` (extend existing)

**Interfaces — Produces:**
- `speaking` in `Episode.tsx` is false for every character when `line.kind === 'narration'` (no mouth, no talk bounce).
- Shots with `characters: []` render background + subtitles only.
- `Subtitles` props add `position: 'top' | 'bottom'` (default `'top'`); bottom places the block's bottom edge at `1920 - topPx` (reuse `topPx` as the margin from the chosen edge).
- Centring fix (Phase 1 residual): each subtitle line is an `inline-block` inside a full-width `textAlign:'center'` container; the scale transform uses `transformOrigin: 'center top'` on the inline-block, so an over-wide scaled line stays centred.
- `Episode` passes `series.subtitleStyle.position` through `EpisodeRenderProps` (add to the props type).

- [ ] **Step 1: Failing tests:** `narration line gives mouth 0 to a character in the shot`; `zero-character shot renders without throwing`; `scaled over-wide line is centred` (render with jsdom, assert the line element has `display:inline-block` and parent `text-align:center`, transform origin `center top`); `bottom position sets bottom offset`.
- [ ] **Step 2–4:** fail → implement → `npx vitest run packages/video` PASS.
- [ ] **Step 5:** Commit `feat(video): narration lines, empty shots, centred scaled subtitles, bottom position`.

### Task 5: Script writer — narration, emotion, library-only, new background requests

**Files:**
- Modify: `apps/server/src/services/scriptService.ts`, `apps/server/src/routes/episodes.ts` (PUT validation ctx)
- Test: `apps/server/test/script-v2.test.ts`

**Interfaces:**
- Consumes: Task 1 schemas (`makeScriptSchema` with `allowNewBackgrounds`), `NARRATOR_ID`.
- Produces:
  - `buildScriptPrompt` adds: narration/dialogue rules (narration `speakerId` = `narrator`, told in first person "ฉัน" by the narrator described in the series bible; dialogue speaker must be in the shot; a shot may have 0 characters only if all lines are narration; aim for a mix, at least 30% dialogue); every line has `emotion` (short Thai phrase, e.g. ตื่นเต้น, สะอื้น, กระซิบ); background list shows only `status:'ready'` items with name + description; when `allowNewBackgrounds` the prompt allows `"new:<key>"` ids plus a top-level `newBackgrounds: [{ key, name, description }]` (key = short english slug); otherwise it states: ใช้ได้เฉพาะฉากหลังในรายการเท่านั้น.
  - `resolveNewBackgrounds(script, newBackgrounds, repos): Script` — for each `new:<key>`: reuse an existing background with the same `key` (any status), else create `{ kind:'image', status:'waiting', name, description, key, prompt: buildImagePrompt(description, series.styleGuide), tags:[] }`; rewrite ids. Called by `draftEpisode` and `rewriteEpisode` before saving. `newBackgrounds` is stripped from the saved script.
  - JSON example in the prompt updated with `kind`, `emotion`.
- Consumes from Task 6: `buildImagePrompt(description: string, styleGuide: string): string` — Task 5 may land first, so define `buildImagePrompt` here in `apps/server/src/services/imagePrompt.ts` and Task 6 reuses it. Prompt text (English, fixed suffix): `${description}. ${styleGuide}. Flat 2D vector illustration, clean shapes, soft gradient shading, soft ambient light, gentle depth, vertical 9:16 composition, slightly wider than the frame, no people, no characters, no text, no watermark.` (omit empty parts).
- [ ] **Step 1: Failing tests:** `prompt lists only ready backgrounds`; `prompt forbids new backgrounds by default`; `prompt allows new:<key> when series.allowNewBackgrounds`; `new:<key> creates one waiting background with prompt`; `same key twice reuses the existing background`; `LLM narration with character speakerId is rejected and retried` (fake LLM returning bad then good); `buildImagePrompt contains description and no-text rule`.
- [ ] **Step 2–4:** fail → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): narration/emotion prompts and library-only backgrounds`.

### Task 6: Background library — waiting entries, upload to fill, render guard

**Files:**
- Modify: `apps/server/src/services/backgroundService.ts`, `apps/server/src/routes/backgrounds.ts`, `apps/server/src/routes/episodes.ts` (render route), `apps/server/src/render/queue.ts` only if the guard belongs there
- Create: `apps/server/src/services/imageNormalize.ts`
- Test: `apps/server/test/background-library.test.ts`

**Interfaces:**
- Consumes: Task 5 `buildImagePrompt`; ffmpeg path from `ffmpeg-static` (same import the renderer uses).
- Produces:
  - `POST /api/backgrounds/request` body `{ name, description, tags? }` → creates `waiting` image background with prompt; returns it.
  - `POST /api/backgrounds/:id/image` multipart `file` → normalises and sets `status:'ready'`, `imageFile`; returns `{ background, warning?: string }`.
  - `POST /api/backgrounds/upload` (existing) also normalises.
  - `normalizeBackgroundImage(input: Buffer, ext: 'png'|'jpg'|'webp', ffmpegPath: string): Promise<{ png: Buffer; warning?: string }>` — probes size; rejects short side < 1080 with `UploadError('ภาพเล็กเกินไป ด้านสั้นต้องอย่างน้อย 1080 px')`; scales to cover then centre-crops to 1300×1920; `warning='ภาพไม่ใช่แนวตั้ง ระบบตัดขอบซ้ายขวาออก'` when width/height > 0.75. Output PNG.
  - Magic-byte checks add WebP (`RIFF....WEBP`); limit `MAX_UPLOAD_BYTES = 20 * 1024 * 1024`; messages `'รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP'`, `'ไฟล์ใหญ่เกิน 20MB'`.
  - Render guard: `POST /episodes/:id/render` → 409 `ยังขาดภาพฉากหลัง N รูป อัปโหลดให้ครบก่อนเรนเดอร์` when any used background is `waiting`.
  - `GET /api/episodes/:id/missing-images` → `Background[]` (waiting ones used by the episode).
- [ ] **Step 1: Failing tests** (real ffmpeg from ffmpeg-static; generate inputs with ffmpeg `color` source in the test): `normalises 1080x1920 png to 1300x1920`; `landscape jpg gets warning`; `600x800 rejected`; `webp accepted`; `renamed webp with png extension rejected`; `25MB rejected`; `request creates waiting with prompt`; `upload fills waiting and flips to ready`; `render blocked with Thai 409 while waiting`; `missing-images lists only waiting used backgrounds`.
- [ ] **Step 2–4:** fail → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): background library waiting state, upload normalisation, render guard`.

### Task 7: Web — library flow and missing-images bar

**Files:**
- Modify: `apps/web/src/pages/Backgrounds.tsx`, `apps/web/src/pages/EpisodeEditor.tsx`, `apps/web/src/components/RenderPanel.tsx`, `apps/web/src/components/EpisodePreview.tsx` (placeholder for waiting backgrounds)
- Create: `apps/web/src/components/MissingImages.tsx`, `apps/web/src/components/ImagePromptCard.tsx`
- Test: `apps/web/test/backgrounds-library.test.tsx`, `apps/web/test/missing-images.test.tsx`

**Interfaces:**
- Consumes: Task 6 routes.
- Produces:
  - Backgrounds page primary button **เพิ่มฉากใหม่** → form (ชื่อ, คำบรรยายภาษาไทย) → `POST /api/backgrounds/request` → `ImagePromptCard`: shows prompt, **📋 คัดลอก prompt** (clipboard + toast `คัดลอกแล้ว นำไปวางในแอป Gemini`), help line `สร้างภาพในแอป Gemini แล้วดาวน์โหลดมาวางที่นี่`, file drop/pick → `POST /api/backgrounds/:id/image`, warning toast if returned. The old "สร้างด้วย AI (SVG)" action stays as a secondary button.
  - Waiting backgrounds show a dashed card with badge **รอภาพ** and the same `ImagePromptCard`.
  - Editor shows `MissingImages` bar `ภาพที่ยังขาด N รูป` listing each waiting background with `ImagePromptCard`; on upload, editor re-fetches backgrounds so the preview updates.
  - Preview placeholder for waiting background: flat grey fill + the background name centred.
  - Render button disabled with label `ยังขาดภาพ N รูป` when missing > 0.
- [ ] **Step 1: Failing tests:** `เพิ่มฉากใหม่ posts request and shows prompt with copy button`; `copy writes prompt to clipboard`; `upload fills waiting background`; `editor shows missing bar and disables render`.
- [ ] **Step 2–4:** fail → implement → `npx vitest run apps/web` PASS, `npx tsc --noEmit -p apps/web` clean.
- [ ] **Step 5:** Commit `feat(web): scene library prompt flow and missing-images bar`.

### Task 8: Web — voices, narrator, emotion, settings

**Files:**
- Modify: `apps/web/src/pages/Characters.tsx` (voice editor), `apps/web/src/pages/Series.tsx`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/components/LineCard.tsx`, `apps/web/src/components/ShotCard.tsx`, `apps/web/src/labels.ts`
- Test: `apps/web/test/voice-v2.test.tsx`

**Interfaces:**
- Consumes: Task 3 routes, Task 1 types.
- Produces:
  - Character voice editor: provider radio **Gemini (มีอารมณ์)** / **Azure**; Gemini shows a voice select from `GET /api/voices/gemini` and a `สไตล์เสียงพื้นฐาน` text input; test button sends an optional emotion (`ลองอารมณ์` input).
  - Series page: **ผู้บรรยาย** select (ตัวละครในซีรีส์ or `เสียงแยก` with its own provider/voice editor), switch **ให้ AI ขอฉากใหม่ได้** (default off), subtitle position select **ซับด้านบน / ซับด้านล่าง**.
  - Settings, card เสียงพากย์: `รุ่นเสียง Gemini` input (default shown), switch `ใช้ Azure สำรองเมื่อ Gemini ใช้ไม่ได้`; card title becomes `เสียงพากย์`.
  - LineCard: kind toggle **ผู้บรรยาย / บทพูด** (switching to ผู้บรรยาย sets speakerId `narrator`; to บทพูด sets the first character in the shot), `อารมณ์` text input, badge **เสียงสำรอง** when `audio.fallback`.
  - ShotCard allows removing the last character only if all lines are narration (else disabled with tooltip `ช็อตนี้มีบทพูด ต้องมีตัวละครอย่างน้อย 1 ตัว`).
- [ ] **Step 1: Failing tests:** `gemini voice editor loads voice list and saves provider gemini`; `series narrator and allowNewBackgrounds save`; `line kind toggle sets narrator speaker`; `emotion edit is saved`; `fallback badge shows`; `settings saves ttsModel and voiceFallback`.
- [ ] **Step 2–4:** fail → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): gemini voices, narrator, emotion and voice settings`.

### Task 9: Docs and end-to-end notes

**Files:**
- Modify: `README.md` (Thai): Gemini API key from aistudio.google.com → Settings; setting a narrator; the scene library flow (เพิ่มฉากใหม่ → คัดลอก prompt → แอป Gemini → อัปโหลด); fallback behaviour; that old audio regenerates once after upgrade; backup location `data\backup\`.
- Create: `docs/superpowers/plans/2026-12-11-round-a-e2e.md` — what was verified in the sandbox (commands + results) and a checklist for gg: Gemini TTS free quota and Thai emotion quality, Gemini-app image fit, one full episode render.
- [ ] **Step 1:** Write docs. **Step 2:** `npm test` and `npm run build` PASS; record counts. **Step 3:** Commit `docs: round A readme and e2e notes`.
