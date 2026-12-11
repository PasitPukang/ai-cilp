# AI Clip System — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Windows web app that turns a one-line idea into a 9:16 MP4 Thai cartoon episode — Claude writes the script, the user edits it, Azure speaks it, code-drawn SVG characters act it out, Remotion renders it.

**Architecture:** npm-workspaces monorepo. `packages/core` holds the shared data model (zod), registries, skeleton, subtitle splitting and timeline math. `packages/video` holds the Remotion composition (rigged SVG characters, actions, effects, camera, subtitles). `apps/server` (Fastify + SQLite) owns persistence, LLM/voice providers, generation services and the render queue. `apps/web` (Vite + React) is the Thai UI with a live `@remotion/player` preview.

**Tech Stack:** Node 22 LTS, TypeScript 5, npm workspaces, vitest, zod, Fastify 5, better-sqlite3, Remotion 4 (`remotion`, `@remotion/bundler`, `@remotion/renderer`, `@remotion/player`), ffmpeg-static, fast-xml-parser, @anthropic-ai/sdk, Vite + React 18 + react-router, @fontsource/kanit.

**Spec:** `docs/superpowers/specs/2026-12-09-ai-clip-system-design.md` (Thai). Phase 1 = spec §7 item 1. Read the spec before starting any task.

## Global Constraints

- Runs on **Windows 10/11 x64** laptop (Ryzen 5 5600H, no CUDA). Every child process spawn must work on Windows (`shell: process.platform === 'win32'` for `claude`, absolute paths for ffmpeg). Use `path.join`, never hard-coded `/`.
- No GPU or Colab dependency in Phase 1.
- All UI text, LLM-generated script text, captions and error messages shown to the user are **Thai**.
- Exact UI labels from spec: `สร้างตัวละครจากคำบรรยาย`, `วิเคราะห์คลิปอ้างอิง`, `✨ เขียนบทใหม่`, `เรนเดอร์คลิป →`, `▶ ฟัง`, `🔄 สร้างเสียงใหม่`, checklist `ติดป้าย AI-generated แล้วหรือยัง`.
- Episode status labels (internal → Thai): `draft`→`ร่าง`, `edited`→`แก้แล้ว`, `rendering`→`กำลังเรนเดอร์`, `done`→`เสร็จ`, `posted`→`โพสต์แล้ว`.
- Output video: H.264 MP4, **1080×1920, 30 fps**.
- Subtitles: text from the script, ≤ **18 graphemes per line**, ≤ **2 lines** per page, bold white with thick black outline, upper part of the frame.
- Script LLM default: Claude Code CLI `claude -p --output-format json` using the user's subscription login. **Never pass `--bare`.** Alternatives: Claude API key, Gemini API (free tier), paste mode.
- Voice default: Azure Speech REST (F0 free tier), Thai neural voices `th-TH-PremwadeeNeural`, `th-TH-NiwatNeural`, `th-TH-AcharaNeural`. Do not use Edge TTS.
- Every asset/voice/font must allow commercial use (Kanit is OFL).
- Saved characters are locked: rendering always uses the stored rig file, never regenerates it.
- Reference-clip analysis extracts **style only**; prompts must forbid copying content, characters or jokes.
- Render "safe mode" is the default; renders are per-shot and resumable.
- All data lives under `data/` (gitignored): `app.db`, `audio/`, `uploads/`, `renders/`, `frames/`.
- Commit messages end with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_017DGZ9YfDgJArgqjDdxnobz
  ```

## Review Focus

1. **LLM-produced SVG containing `<script>`, `on*=` handlers, `<foreignObject>`, external `href`, or malformed XML** → rejected before saving, with a Thai error; never injected into the UI (Task 11).
2. **Claude CLI missing, not logged in, or quota exhausted** → a clear Thai message naming the cause; if a fallback provider is configured, it is used automatically (Task 9).
3. **Laptop shuts down mid-render** → on restart, `running` jobs return to `queued` and finished shots are reused, not re-rendered (Task 13).
4. **User edits a line's text/reading/voice after its audio exists** → audio is detected as stale (hash mismatch) and regenerated before preview/render, so subtitles and lip-sync never drift from the voice (Tasks 8, 13).
5. **Thai text with no spaces, mixed English/numbers/emoji, or stacked tone marks** → subtitle pages never exceed 18 graphemes × 2 lines and never split inside a grapheme; SSML escapes `& < > " '` (Tasks 2, 8).

---

## File Structure

```
package.json                     workspaces, root scripts
tsconfig.base.json
setup.bat, start.bat             Windows entry points (Task 19)
packages/core/src/
  registries.ts                  enums: expressions, actions, effects, cameras, slots, voices
  skeleton.ts                    bone list, parent map, default pivots, canvas size
  schemas.ts                     zod: Script/Shot/Line, CharacterRig, Series, Background, Settings
  subtitles.ts                   splitSubtitle()
  timeline.ts                    estimateDurationMs(), buildTimeline()
  index.ts
packages/video/src/
  index.ts / Root.tsx            registerRoot, <Composition id="Episode">
  Episode.tsx                    top-level composition from EpisodeRenderProps
  pose.ts                        Pose type, combinePoses()
  actions.ts                     actionPose()
  autoMotion.ts                  breathe(), talkBounce(), isBlinking()
  CharacterView.tsx              draws a rig with a pose, face, mouth
  camera.ts                      cameraTransform()
  Effects.tsx                    tears/sweat/anger_mark/shock_lines overlays
  Subtitles.tsx                  subtitle page renderer
  Background.tsx                 layered SVG/raster background with parallax
  placeholders.ts                2 hand-written test characters + 1 test background
apps/server/src/
  main.ts, config.ts             Fastify boot, data dir paths
  db/db.ts, db/repos.ts          better-sqlite3, migrations, repositories
  audio/wav.ts, audio/mouth.ts   WAV parse, duration, mouth envelope
  svg/sanitize.ts                sanitizeSvgFragment()
  llm/types.ts, llm/json.ts      LlmClient interface, extractJson(), errors
  llm/claudeCli.ts, llm/claudeApi.ts, llm/gemini.ts, llm/paste.ts, llm/factory.ts
  llm/generateValidated.ts
  voice/azure.ts                 buildSsml(), synthesize()
  services/audioService.ts       ensureLineAudio(), ensureEpisodeAudio()
  services/scriptService.ts      buildScriptPrompt(), draftEpisode(), draftToday(), rewriteEpisode()
  services/characterService.ts   generateCharacter(), reviseCharacter(), lockCharacter()
  services/backgroundService.ts  generateBackground(), uploadBackground()
  services/referenceService.ts   extractFrames(), analyzeReference()
  render/bundle.ts, render/renderEpisode.ts, render/queue.ts
  routes/*.ts
apps/web/src/
  main.tsx, App.tsx, api.ts, styles.css
  pages/Today.tsx, EpisodeEditor.tsx, Series.tsx, Characters.tsx, Backgrounds.tsx, Settings.tsx
  components/PastePrompt.tsx, EpisodePreview.tsx, LineCard.tsx
```

---

### Task 1: Monorepo scaffold, registries, skeleton and schemas

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore` (`node_modules`, `data/`, `dist/`, `out/`), `packages/core/{package.json,tsconfig.json}`, `packages/core/src/{registries.ts,skeleton.ts,schemas.ts,index.ts}`
- Test: `packages/core/test/schemas.test.ts`

**Interfaces:**
- Produces (from `@clip/core`):
  - `EXPRESSIONS = ['normal','happy','smug','angry','sad','shocked','crying'] as const`, type `Expression`
  - `ACTIONS = ['idle','point','wave','walk_in','walk_out'] as const`, type `Action`
  - `EFFECTS = ['tears','sweat','anger_mark','shock_lines'] as const`, type `Effect`
  - `CAMERAS = ['static','zoom_in','zoom_out','pan_left','pan_right','shake'] as const`, type `Camera`
  - `SLOTS = ['left','center','right'] as const`, `SLOT_X: Record<Slot, number> = {left:270, center:540, right:810}`
  - `AZURE_THAI_VOICES = ['th-TH-PremwadeeNeural','th-TH-NiwatNeural','th-TH-AcharaNeural'] as const`
  - `BONES = ['torso','head','arm_l_upper','arm_l_lower','hand_l','arm_r_upper','arm_r_lower','hand_r','leg_l','leg_r'] as const`, `OPTIONAL_BONES = ['tail','ear_l','ear_r'] as const`, type `Bone`
  - `SKELETON_PARENT: Record<Bone, Bone | null>` (torso→null; head, arm_*_upper, leg_*, tail → torso; arm_*_lower → arm_*_upper; hand_* → arm_*_lower; ear_* → head)
  - `RIG_CANVAS = { width: 400, height: 800 }`, `DEFAULT_PIVOTS: Record<Bone, [number, number]>` (coordinates in the 400×800 canvas; feet at y≈780)
  - `FPS = 30`, `VIDEO = { width: 1080, height: 1920 }`
  - zod schemas + inferred types: `LineSchema/Line`, `ShotSchema/Shot`, `ScriptSchema/Script`, `CharacterRigSchema/CharacterRig`, `CharacterVoiceSchema/CharacterVoice`, `CharacterSchema/Character`, `BackgroundSchema/Background`, `SeriesSchema/Series`, `EpisodeSchema/Episode`, `SettingsSchema/Settings`, `EpisodeStatus`
  - `makeScriptSchema(ctx: { characterIds: string[]; backgroundIds: string[] })` — ScriptSchema refined so every `speakerId`, shot character and state `characterId` is in `characterIds` and every `backgroundId` is in `backgroundIds`; every line's `speakerId` and every `states[].characterId` must also appear in that shot's `characters`.

Shapes (exact field names):
```ts
LineAudio   = { file: string; durationMs: number; mouth: number[]; hash: string }
Line        = { id: string; speakerId: string; text: string; reading?: string;
                states: { characterId: string; expression: Expression; action: Action }[];
                effects: Effect[]; audio?: LineAudio }
Shot        = { id: string; backgroundId: string; camera: Camera;
                characters: { characterId: string; slot: Slot; facing: 'left'|'right' }[];
                lines: Line[] }                        // lines.min(1), characters.min(1).max(3)
Script      = { title: string; summary: string; caption: string; hashtags: string[]; shots: Shot[] } // shots.min(1)
CharacterVoice = { provider: 'azure'; voiceName: AzureThaiVoice; pitchPct: number /* -50..50 */; ratePct: number /* -50..50 */ }
CharacterRig = { canvas: {width:400;height:800};
                 bones: Partial<Record<Bone,{ pivot:[number,number]; z:number; svg:string }>>; // all BONES required
                 face: { anchor:[number,number]; eyes: Record<Expression,string>; brows: Record<Expression,string>;
                         mouths: [string,string,string,string,string,string]; tongue?: string } }
Character   = { id; name; personality: string; rig: CharacterRig; voice: CharacterVoice; locked: boolean; createdAt: string }
Background  = { id; name; tags: string[]; kind: 'svg'|'image'; layers?: { far: string; mid: string; near: string }; imageFile?: string }
                // svg layers use viewBox 0 0 1300 1920 (wider than frame for panning)
Series      = { id; name; bible: string; styleGuide: string; characterIds: string[]; captionTemplate: string; subtitleStyle: { fontSize: number; topPx: number } }
Episode     = { id; seriesId; number: number; idea: string; status: EpisodeStatus; script: Script; renderFile?: string; createdAt: string; updatedAt: string }
Settings    = { episodesPerDay: number /*default 2*/; llmProvider: 'claude-cli'|'claude-api'|'gemini'|'paste';
                llmFallback: 'none'|'gemini'; claudeApiKey?: string; claudeModel: string /*'claude-sonnet-5-5'*/;
                geminiApiKey?: string; geminiModel: string /*'gemini-flash-latest'*/;
                azureKey?: string; azureRegion: string /*'southeastasia'*/;
                renderSafeMode: boolean /*true*/; renderAfterHour: number | null /*null*/ }
```

- [ ] **Step 0: Remotion license gate** — read https://www.remotion.dev/license. If an individual creator monetizing videos needs a paid license, stop and report to gg before writing any code (the renderer choice depends on it). Record the finding in the commit body of Task 1.
- [ ] **Step 1: Write failing tests** `packages/core/test/schemas.test.ts`
  - `ScriptSchema accepts a minimal valid script` (1 shot, 1 line, enums from registries).
  - `ScriptSchema rejects unknown expression 'furious'`.
  - `makeScriptSchema rejects speakerId not in characterIds` and `rejects backgroundId not in backgroundIds`.
  - `makeScriptSchema rejects a line whose speaker is not in the shot's characters`.
  - `CharacterRigSchema rejects a rig missing bone 'hand_l'` and `rejects mouths length 5`.
  - `SKELETON_PARENT has no cycles and every bone reaches torso`.
  - `SettingsSchema.parse({}) yields episodesPerDay 2, llmProvider 'claude-cli', renderSafeMode true, renderAfterHour null`.
- [ ] **Step 2:** Run `npx vitest run packages/core` → FAIL (modules missing).
- [ ] **Step 3:** Create root `package.json` (`"workspaces": ["packages/*","apps/*"]`, scripts `test: vitest run`, `dev`, `build`), `tsconfig.base.json` (strict, `moduleResolution: bundler`, `jsx: react-jsx`), the core package and the files above with the exact values listed.
- [ ] **Step 4:** Run `npx vitest run packages/core` → PASS.
- [ ] **Step 5:** Commit `feat(core): data model, registries and skeleton`.

---

### Task 2: Thai subtitle splitting

**Files:**
- Create: `packages/core/src/subtitles.ts`
- Test: `packages/core/test/subtitles.test.ts`

**Interfaces:**
- Produces: `splitSubtitle(text: string, durationMs: number, opts?: { maxCharsPerLine?: number /*18*/; maxLines?: number /*2*/ }): SubtitlePage[]`, `type SubtitlePage = { lines: string[]; startMs: number; endMs: number }`, `graphemeLength(s: string): number`.

Algorithm: segment words with `new Intl.Segmenter('th', { granularity: 'word' })`; greedily pack words into lines of ≤ maxCharsPerLine graphemes (`Intl.Segmenter` grapheme count; whitespace at line edges trimmed); a single word longer than the limit is hard-split on grapheme boundaries; pack lines into pages of ≤ maxLines; page time is proportional to its grapheme count, pages are contiguous, first starts at 0, last ends at `durationMs`.

- [ ] **Step 1: Write failing tests**
  - `short line → one page, one line, 0..durationMs`.
  - `'วันนี้ฉันจะซื้อทะเลสาบทั้งทะเลสาบเลยนะรู้ไหม'` → every line `graphemeLength ≤ 18`, every page `lines.length ≤ 2`, `pages.map(p=>p.lines.join('')).join('') === input`.
  - `stacked marks 'กี๊กี๊กี๊…' (30 reps) never splits a grapheme`: every line round-trips through `graphemeLength` equal to its `Intl.Segmenter` grapheme count and no line starts with a combining mark (`/^\p{M}/u` false).
  - `mixed 'โอเค OK 555 🤣🤣'` keeps emoji intact.
  - `page times are contiguous and proportional`: for 2 pages, `pages[0].endMs === pages[1].startMs`, last `endMs === durationMs`.
- [ ] **Step 2:** Run `npx vitest run packages/core/test/subtitles.test.ts` → FAIL.
- [ ] **Step 3:** Implement `splitSubtitle` and `graphemeLength` in `packages/core/src/subtitles.ts`; export from `index.ts`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): thai subtitle splitting`.

---

### Task 3: Timeline

**Files:**
- Create: `packages/core/src/timeline.ts`
- Test: `packages/core/test/timeline.test.ts`

**Interfaces:**
- Consumes: `Script`, `FPS` (Task 1).
- Produces:
  - `estimateDurationMs(text: string): number` = `max(1200, graphemeLength(text) * 90)`
  - `LINE_GAP_MS = 250`
  - `buildTimeline(script: Script, fps = FPS): Timeline` where
    `Timeline = { durationInFrames: number; shots: { shotIndex: number; from: number; durationInFrames: number; lines: { lineIndex: number; from: number; durationInFrames: number; audioFrames: number }[] }[] }`.
    Line duration = `(audio?.durationMs ?? estimateDurationMs(reading ?? text)) + LINE_GAP_MS`, converted with `Math.ceil(ms * fps / 1000)`; `audioFrames` = frames of the audio part only. `from` values are absolute frames.

- [ ] **Step 1: Write failing tests**
  - `two shots, three lines with audio 1000/2000/500ms → line frames 38/68/23 (ceil((ms+250)*30/1000)), durationInFrames 129, shot[1].from === 106`.
  - `line without audio uses estimateDurationMs(text)`.
  - `estimateDurationMs('ก') === 1200`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): episode timeline`.

---

### Task 4: WAV parsing and mouth envelope

**Files:**
- Create: `apps/server/{package.json,tsconfig.json}`, `apps/server/src/audio/wav.ts`, `apps/server/src/audio/mouth.ts`
- Test: `apps/server/test/audio.test.ts`

**Interfaces:**
- Produces:
  - `parseWav(buf: Buffer): { sampleRate: number; channels: number; samples: Float32Array /*mono, -1..1*/; durationMs: number }` — supports PCM 16-bit, finds `fmt ` and `data` chunks by scanning (do not assume a 44-byte header).
  - `mouthEnvelope(samples: Float32Array, sampleRate: number, fps = 30): number[]` — one value 0..5 per frame. RMS per frame window; normalize by the 95th-percentile frame RMS (if that is < 0.01, return all zeros); thresholds `[0.08, 0.2, 0.35, 0.5, 0.7]` on the normalized value give 0..5; then a frame is forced to 0 when its raw RMS < 0.01.
- Test helper (in the test file): `makeWav(samples: number[], sampleRate)` producing a 16-bit mono WAV with an extra `LIST` chunk before `data`.

- [ ] **Step 1: Write failing tests**
  - `parseWav reads sampleRate 24000, 1 channel, duration 500ms` for 12000 samples, with the extra `LIST` chunk.
  - `mouthEnvelope of silence → all 0`, length `ceil(durationMs*30/1000)`.
  - `mouthEnvelope of 0.5s silence + 0.5s full sine → first 15 frames 0, last frames ≥ 4`.
- [ ] **Step 2:** Run `npx vitest run apps/server/test/audio.test.ts` → FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): wav parsing and mouth envelope`.

---

### Task 5: Database and repositories

**Files:**
- Create: `apps/server/src/config.ts`, `apps/server/src/db/db.ts`, `apps/server/src/db/repos.ts`
- Test: `apps/server/test/repos.test.ts`

**Interfaces:**
- Produces:
  - `config.ts`: `DATA_DIR` (env `CLIP_DATA_DIR` or `<repo>/data`), `paths = { db, audio, uploads, renders, frames }` (all created on import), `PORT = 5170`.
  - `openDb(file: string | ':memory:'): Db` — runs migrations: tables `settings(key PRIMARY KEY, value JSON)`, `series`, `characters`, `backgrounds`, `episodes(id, series_id, number, status, created_at, updated_at, data JSON)`, `render_jobs(id, episode_id, status, not_before, error, created_at)`. Domain objects are stored as JSON in a `data` column, validated with the Task 1 schemas on read.
  - `createRepos(db: Db)` returning:
    - `settings.get(): Settings`, `settings.update(patch: Partial<Settings>): Settings`
    - `series.list/get/create(input: Omit<Series,'id'>)/update(id, patch)`
    - `characters.list/get/create(input: Omit<Character,'id'|'createdAt'>)/update(id, patch)` — `update` throws `LockedError` if the stored character is `locked` and patch touches `rig`
    - `backgrounds.list/get/create/update`
    - `episodes.list({ seriesId?, createdOn?: 'YYYY-MM-DD' /*local date*/ })`, `get`, `create({ seriesId, idea, script, status }) → Episode` (assigns `number = max(number in series)+1`), `update(id, patch)` (bumps `updatedAt`), `recentSummaries(seriesId, n): { number: number; title: string; summary: string }[]` newest first
    - `renderJobs.enqueue(episodeId, notBefore: Date | null)`, `nextRunnable(now: Date)`, `setStatus(id, status, error?)`, `requeueStale(): number` (running → queued)

- [ ] **Step 1: Write failing tests** (all on `openDb(':memory:')`)
  - `settings.get() returns defaults; update merges`.
  - `episodes.create numbers episodes 1,2 per series independently`.
  - `episodes.list({createdOn}) filters by local date`.
  - `recentSummaries returns newest first, limited to n`.
  - `characters.update rejects rig change on locked character with LockedError`; allows `voice` change.
  - `renderJobs: nextRunnable ignores jobs whose not_before is in the future; requeueStale moves running→queued and returns count`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): sqlite repositories`.

---

### Task 6: Character rendering and poses

**Files:**
- Create: `packages/video/{package.json,tsconfig.json}`, `packages/video/src/{pose.ts,actions.ts,autoMotion.ts,CharacterView.tsx,placeholders.ts}`
- Test: `packages/video/test/pose.test.ts`

**Interfaces:**
- Consumes: `CharacterRig`, `Bone`, `SKELETON_PARENT`, `Action`, `Expression` (Task 1).
- Produces:
  - `type Pose = { rotations: Partial<Record<Bone, number>> /*degrees*/; offset: { x: number; y: number } /*px in video space*/; scaleY: number; flip: boolean }`, `NEUTRAL_POSE`
  - `combinePoses(...poses: Pose[]): Pose` — rotations and offsets add, scaleY multiplies, flip XORs.
  - `actionPose(action: Action, t: { frame: number; durationInFrames: number; fps: number }, slotX: number): Pose`
    - `idle`: neutral. `point`: right arm raised toward facing side over first 8 frames (`arm_r_upper` −70°, `arm_r_lower` −10°), held. `wave`: `arm_r_upper` −140°, `arm_r_lower` oscillates ±25° at 2 Hz. `walk_in`: offset.x from off-screen (−700 or +700 relative, side nearest to slotX) to 0 over first 20 frames with legs swinging ±20° at 3 Hz while moving. `walk_out`: reverse over the last 20 frames.
  - `breathe(frame: number): Pose` (scaleY 1 ± 0.01, 0.25 Hz), `talkBounce(frame: number, mouth: number): Pose` (offset.y = −mouth*1.5), `isBlinking(frame: number, seed: number): boolean` (deterministic: closed for 3 frames roughly every 90–150 frames, derived from a hash of `seed`).
  - `<CharacterView rig pose expression mouth blinking facing height />` — renders `<svg viewBox="0 0 400 800">`, nested `<g>` per bone following `SKELETON_PARENT` with `transform="rotate(deg px py)"`, children sorted by `z`; face drawn inside the head group at `face.anchor`: `brows[expression]`, `eyes[expression]` (or a simple closed-eye line when `blinking`), `mouths[mouth]`. `facing === 'left'` mirrors horizontally.
  - `PLACEHOLDER_CHARACTERS: Character[]` (2 simple characters, ids `ph-a` and `ph-b`, different colors, every face part present) and `PLACEHOLDER_BACKGROUND: Background` (id `ph-bg`, svg layers).

- [ ] **Step 1: Write failing tests**
  - `combinePoses adds rotations and offsets, XORs flip`.
  - `walk_in starts off-screen and ends at offset 0 by frame 20` (slotX 270 → starts at −700).
  - `wave oscillates arm_r_lower within ±25°`.
  - `isBlinking is deterministic for the same seed and blinks between 1 and 4 times in 300 frames`.
  - `PLACEHOLDER_CHARACTERS rigs pass CharacterRigSchema`.
- [ ] **Step 2:** Run `npx vitest run packages/video` → FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(video): rigged characters, actions and auto motion`.

---

### Task 7: Episode composition (camera, effects, background, subtitles)

**Files:**
- Create: `packages/video/src/{camera.ts,Effects.tsx,Background.tsx,Subtitles.tsx,Episode.tsx,Root.tsx,index.ts}`
- Test: `packages/video/test/episode.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3, 6.
- Produces:
  - `type EpisodeRenderProps = { script: Script; characters: Record<string, Character>; backgrounds: Record<string, Background>; assetBaseUrl: string; subtitleStyle: Series['subtitleStyle'] }` (audio URL = `${assetBaseUrl}/files/audio/${line.audio.file}`, image backgrounds = `${assetBaseUrl}/files/uploads/${imageFile}`).
  - `cameraTransform(camera: Camera, progress: number /*0..1 within shot*/, frame: number): { scale: number; x: number; y: number }` — zoom_in 1→1.15, zoom_out 1.15→1, pan_left x 0→−110, pan_right x 0→+110, shake ±8px deterministic jitter, static identity.
  - `calculateEpisodeMetadata(props): { durationInFrames, fps: 30, width: 1080, height: 1920 }` using `buildTimeline`.
  - `<Episode {...EpisodeRenderProps} />`: one `<Sequence>` per shot (from timeline); inside, background (parallax: far 0.3×, mid 0.6×, near 1× of camera x), characters at `SLOT_X[slot]`, bottom at y=1750, height 1100px; for each line `<Sequence>` with `<Audio>`, speaker's mouth from `audio.mouth[frameInLine]` (0 when beyond `audioFrames` or when not speaking; when audio missing, mouth = `[0,2,4,2]` cycle every 3 frames during the line), each character's expression/action from `line.states` (a character absent from `states` keeps the previous line's state; default `normal`/`idle`), effects overlaid near the speaker's head, subtitles from `splitSubtitle(line.text, audioMs)`.
  - Subtitles: Kanit 800 (`@fontsource/kanit`), white fill, 14px black stroke via `paint-order: stroke`, centered, `top = subtitleStyle.topPx` (default 260), `fontSize` default 84.
  - `Root.tsx` registers `<Composition id="Episode" component={Episode} calculateMetadata={...} defaultProps={placeholder episode} />`; `index.ts` calls `registerRoot`.

- [ ] **Step 1: Write failing tests**
  - `cameraTransform('zoom_in', 0) scale 1, (…,1) scale 1.15`; `'static'` identity; `'shake'` deterministic for the same frame.
  - `calculateEpisodeMetadata returns 1080x1920 at 30fps and durationInFrames equal to buildTimeline`.
  - `stateAt(script, shotIndex, lineIndex, characterId)` (export it from `Episode.tsx`) carries forward the previous line's state and defaults to normal/idle.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Run `npx remotion studio packages/video/src/index.ts` and check the placeholder episode visually (characters stand, blink, walk in, subtitles readable at the top). Note the result in the commit body.
- [ ] **Step 6:** Commit `feat(video): episode composition`.

---

### Task 8: Azure voice and audio service

**Files:**
- Create: `apps/server/src/voice/azure.ts`, `apps/server/src/services/audioService.ts`, `packages/core/src/audioHash.ts`
- Test: `apps/server/test/voice.test.ts`

**Interfaces:**
- Consumes: `parseWav`, `mouthEnvelope` (Task 4), repos (Task 5), `Line`, `Character` (Task 1).
- Produces:
  - `buildSsml(text: string, voice: CharacterVoice): string` → `<speak version="1.0" xml:lang="th-TH"><voice name="…"><prosody pitch="+N%" rate="+N%">escaped</prosody></voice></speak>` (signed percentages, `0%` as `+0%`).
  - `synthesizeAzure(ssml: string, opts: { key: string; region: string; fetchImpl?: typeof fetch }): Promise<Buffer>` — POST `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, headers `Ocp-Apim-Subscription-Key`, `Content-Type: application/ssml+xml`, `X-Microsoft-OutputFormat: riff-24khz-16bit-mono-pcm`, `User-Agent: ai-clip-system`. Non-2xx → `VoiceError` with Thai message (401/403 → `คีย์ Azure ไม่ถูกต้อง`, 429 → `โควตา Azure เต็ม ลองใหม่ภายหลัง`).
  - In **`packages/core/src/audioHash.ts`** (shared with the web editor, so it must be synchronous and isomorphic — no `node:crypto`): `audioHash(line: Line, voice: CharacterVoice): string` = 64-bit FNV-1a hex of `JSON.stringify([voice.provider, voice.voiceName, voice.pitchPct, voice.ratePct, line.reading ?? line.text])`; `isAudioFresh(line, voice): boolean` — `line.audio?.hash === audioHash(line, voice)`. Export from `@clip/core`.
  - `ensureLineAudio(line: Line, voice: CharacterVoice, deps): Promise<Line>` — if fresh, return as is; else synthesize (cache file `data/audio/<hash>.wav`, reuse if exists), compute `durationMs` and `mouth`, return line with new `audio`.
  - `ensureEpisodeAudio(episode: Episode, deps): Promise<Episode>` — applies `ensureLineAudio` to every line using the speaker's voice, saves via repo.

- [ ] **Step 1: Write failing tests** (fake `fetchImpl` returning a WAV from the Task 4 helper)
  - `buildSsml escapes & < > " '` and formats `pitchPct 20, ratePct -10` as `pitch="+20%" rate="-10%"`.
  - `ensureLineAudio uses reading over text for the hash and the SSML`.
  - `ensureLineAudio skips synthesis when fresh` (fetch called 0 times) and `re-synthesizes after text edit` (hash differs).
  - `cached wav file is reused without calling fetch`.
  - `401 → VoiceError message 'คีย์ Azure ไม่ถูกต้อง'`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): azure thai voice with stale-audio detection`.

---

### Task 9: LLM clients

**Files:**
- Create: `apps/server/src/llm/{types.ts,json.ts,claudeCli.ts,claudeApi.ts,gemini.ts,paste.ts,factory.ts}`
- Test: `apps/server/test/llm.test.ts`

**Interfaces:**
- Produces:
  - `type LlmRequest = { prompt: string; imagePaths?: string[]; pastedResponse?: string }`
  - `interface LlmClient { name: string; complete(req: LlmRequest): Promise<string> }`
  - Errors: `LlmUnavailableError` (CLI missing / not logged in), `LlmQuotaError`, `PasteRequiredError { prompt: string }`, `LlmUnsupportedError` (e.g. images in paste mode). All carry a Thai `message`.
  - `extractJson(text: string): unknown` — strips ``` fences, parses the first balanced `{…}`; throws `SyntaxError` if none.
  - `createClaudeCli(opts: { spawnImpl?: typeof spawn; cwd?: string }): LlmClient` — runs `claude -p --output-format json --permission-mode dontAsk` (+ `--allowedTools Read --add-dir <dir of images>` when `imagePaths` given, and the prompt lists the absolute image paths to read), writes the prompt to **stdin** (Windows command-line length limits), `shell: process.platform === 'win32'`, timeout 300 s. Parses stdout JSON `{ is_error, result }`. ENOENT → `LlmUnavailableError('ไม่พบคำสั่ง claude กรุณาติดตั้ง Claude Code และล็อกอินก่อน')`; result text matching `/usage limit|rate limit|quota/i` → `LlmQuotaError('โควตา Claude ของแพ็กเกจเต็มชั่วคราว')`; other `is_error` or auth text `/login|authenticate/i` → `LlmUnavailableError`.
  - `createClaudeApi({ apiKey, model }): LlmClient` (@anthropic-ai/sdk, images as base64 blocks, max_tokens 16000).
  - `createGemini({ apiKey, model, fetchImpl? }): LlmClient` — POST `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, header `x-goog-api-key`, `generationConfig.responseMimeType = 'application/json'`, images as `inline_data`; 429 → `LlmQuotaError`.
  - `createPaste(): LlmClient` — returns `pastedResponse` if present, else throws `PasteRequiredError(prompt)`; images → `LlmUnsupportedError('โหมดคัดลอกวางยังใช้กับรูปภาพไม่ได้')`.
  - `createLlm(settings: Settings, deps?): LlmClient` — builds the configured client; when `llmFallback === 'gemini'` and a Gemini key exists, wraps it so `LlmQuotaError`/`LlmUnavailableError` from the primary retries once on Gemini and the returned client's `name` reports which one answered last (`lastUsed` property).

- [ ] **Step 1: Write failing tests** (fake spawn emitting given stdout/stderr/exit code; fake fetch)
  - `extractJson handles fenced and prose-wrapped JSON`.
  - `claudeCli sends the prompt on stdin, never passes --bare, returns result`.
  - `claudeCli ENOENT → LlmUnavailableError with Thai message`.
  - `claudeCli 'usage limit reached' → LlmQuotaError`.
  - `claudeCli with imagePaths passes --allowedTools Read and --add-dir`.
  - `gemini sends responseMimeType application/json and x-goog-api-key`.
  - `paste throws PasteRequiredError carrying the prompt, returns pastedResponse when given`.
  - `createLlm falls back to gemini on LlmQuotaError and sets lastUsed 'gemini'`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): llm clients with claude cli default and fallback`.

---

### Task 10: Script generation service

**Files:**
- Create: `apps/server/src/llm/generateValidated.ts`, `apps/server/src/services/scriptService.ts`
- Test: `apps/server/test/script.test.ts`

**Interfaces:**
- Consumes: `LlmClient`, `extractJson` (Task 9), repos (Task 5), `makeScriptSchema` and registries (Task 1).
- Produces:
  - `generateValidated<T>(llm: LlmClient, req: LlmRequest, schema: ZodType<T>, maxRetries = 2): Promise<T>` — on parse/validation failure re-asks with the original prompt plus `ข้อผิดพลาดจากรอบก่อน: <zod issues>`; after retries throws `GenerationError('AI ตอบกลับไม่ตรงรูปแบบ ลองกดเขียนใหม่อีกครั้ง')`. `PasteRequiredError` propagates untouched.
  - `buildScriptPrompt(ctx: { series: Series; characters: Character[]; backgrounds: Background[]; recent: {number;title;summary}[]; idea?: string }): string` — Thai prompt containing: series bible, style guide, each character's id/name/personality, background ids/names, the allowed enum values (expressions, actions, effects, cameras, slots), the last 10 summaries with the instruction ไม่ซ้ำพล็อตและมุกเดิม, target length 30–60 วินาที (6–14 lines), the instruction to propose an idea if none, the JSON shape of `Script`, and `ตอบเป็น JSON อย่างเดียว`.
  - `draftEpisode(seriesId: string, idea: string | undefined, deps, pastedResponse?: string): Promise<Episode>` — creates status `draft`; line/shot ids generated server-side (overwrite any LLM ids with `crypto.randomUUID()`).
  - `draftToday(seriesId, deps): Promise<Episode[]>` — creates `settings.episodesPerDay − (episodes created today for the series)` drafts (≥ 0), sequentially.
  - `rewriteEpisode(episodeId, idea, deps, pastedResponse?)` — replaces the script, keeps number, status back to `draft`, clears `renderFile`.

- [ ] **Step 1: Write failing tests** (fake LlmClient with queued responses; series with placeholder characters/background)
  - `buildScriptPrompt includes every allowed expression and the last summaries`.
  - `draftEpisode saves a draft with episode number 1 and fresh line ids`.
  - `invalid first response (unknown backgroundId) triggers a retry containing the zod issue; second valid response succeeds`.
  - `three invalid responses → GenerationError`.
  - `draftToday with episodesPerDay 2 and one draft already today creates exactly 1`.
  - `paste provider without pastedResponse → PasteRequiredError whose prompt equals buildScriptPrompt(...)`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): script drafting with schema validation`.

---

### Task 11: Character generation with SVG sanitizing

**Files:**
- Create: `apps/server/src/svg/sanitize.ts`, `apps/server/src/services/characterService.ts`
- Test: `apps/server/test/character.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 5, 9, 10 (`generateValidated`).
- Produces:
  - `sanitizeSvgFragment(fragment: string): string` — wraps in `<svg xmlns="http://www.w3.org/2000/svg">…</svg>`, validates with `fast-xml-parser` `XMLValidator`; throws `SvgRejectedError` (Thai message `SVG ที่ได้ไม่ปลอดภัยหรือไม่สมบูรณ์`) on: invalid XML, any element `script`/`foreignObject`/`iframe`/`image`/`use` with non-`#` href, any attribute starting with `on`, any `href`/`xlink:href` not starting with `#`, `javascript:` anywhere, `<style>` containing `@import` or `url(` not starting with `#`. Returns the fragment unchanged when clean.
  - `sanitizeRig(rig: CharacterRig): CharacterRig` — applies to every bone svg and face part.
  - `buildCharacterPrompt(input: { description: string; imagePaths?: string[]; previous?: CharacterRig; instruction?: string }): string` — Thai prompt giving `RIG_CANVAS`, `BONES`, `SKELETON_PARENT`, `DEFAULT_PIVOTS`, required face parts (7 expressions × eyes/brows, 6 mouths from closed to widest), flat cartoon style with thick outlines, each part drawn in canvas coordinates so that unrotated parts assemble the full character, and the `CharacterRig` JSON shape. For revisions, includes the previous rig and the instruction.
  - `generateCharacter(input: { name: string; personality: string; description: string; imagePaths?: string[] }, deps, pastedResponse?): Promise<Character>` — validated + sanitized, saved unlocked, default voice `{ provider:'azure', voiceName:'th-TH-PremwadeeNeural', pitchPct: 0, ratePct: 0 }`.
  - `reviseCharacter(id, instruction, deps, pastedResponse?)` — rejects with `LockedError` if locked.
  - `lockCharacter(id, deps)`.

- [ ] **Step 1: Write failing tests**
  - `sanitizeSvgFragment passes '<circle cx="1" cy="1" r="2" fill="#000"/>'`.
  - rejects each of: `<script>alert(1)</script>`, `<rect onclick="x"/>`, `<a href="https://x">`, `<foreignObject/>`, `<image href="http://x/a.png"/>`, `<path d="M0 0"` (malformed), `<style>@import url(x)</style>`.
  - `generateCharacter rejects (after retries) an LLM rig containing a script tag and saves nothing`.
  - `generateCharacter saves a valid rig unlocked with the default voice`.
  - `reviseCharacter on a locked character → LockedError`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (sanitize errors count as validation failures inside `generateValidated` so the LLM gets a retry). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): svg character generation with sanitizing`.

---

### Task 12: Backgrounds

**Files:**
- Create: `apps/server/src/services/backgroundService.ts`
- Test: `apps/server/test/background.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 5, 9, 10, 11 (`sanitizeSvgFragment`).
- Produces:
  - `generateBackground(input: { name: string; description: string; tags: string[] }, deps, pastedResponse?): Promise<Background>` — prompt asks for `{ far, mid, near }` SVG fragments in `viewBox 0 0 1300 1920` with the floor line at y≈1750, flat style matching the characters, `near` mostly transparent; each layer sanitized; saved as `kind: 'svg'`.
  - `uploadBackground(input: { name: string; tags: string[]; file: { filename: string; data: Buffer } }, deps): Promise<Background>` — accepts `.png/.jpg/.jpeg` only (else Thai error `รองรับเฉพาะไฟล์ PNG หรือ JPG`), stores under `data/uploads/<uuid>.<ext>`, `kind: 'image'`.

- [ ] **Step 1: Write failing tests**: `valid layers saved as svg background`; `layer with onload attribute is rejected`; `upload .gif rejected with Thai message`; `upload .png stored under uploads with uuid name`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): svg and uploaded backgrounds`.

---

### Task 13: Resumable rendering and render queue

**Files:**
- Create: `apps/server/src/render/{bundle.ts,renderEpisode.ts,queue.ts}`
- Test: `apps/server/test/render.test.ts`, `apps/server/test/render.integration.test.ts`

**Interfaces:**
- Consumes: `buildTimeline`, `EpisodeRenderProps` (Tasks 3, 7), `ensureEpisodeAudio` (Task 8), repos (Task 5).
- Produces:
  - `getServeUrl(): Promise<string>` — `@remotion/bundler` `bundle({ entryPoint: packages/video/src/index.ts })`, cached for the process lifetime.
  - `renderConcurrency(safeMode: boolean, cpus = os.cpus().length): number` — safe: `max(1, floor(cpus/4))`; else `max(1, cpus − 2)`.
  - `scriptHash(script: Script): string` — sha256 of the script JSON.
  - `renderEpisode(episodeId: string, deps, onProgress?: (p: { shot: number; shots: number; progress: number }) => void): Promise<string /*output path*/>`:
    1. `ensureEpisodeAudio` (stale audio regenerated before rendering).
    2. Build `EpisodeRenderProps` (`assetBaseUrl = http://localhost:${PORT}`), `selectComposition` id `Episode`.
    3. For each shot, output `data/renders/<episodeId>/<scriptHash>/shot-<i>.mp4`; skip if `shot-<i>.done` marker exists; else `renderMedia({ codec: 'h264', frameRange: [from, from+duration−1], concurrency, inputProps })` then write the marker.
    4. Concatenate with ffmpeg (`ffmpeg-static`) concat demuxer `-c copy` into `data/renders/<episodeId>/EP<number>.mp4`; write `EP<number>-caption.txt` = caption + blank line + hashtags joined by spaces.
    5. Set episode `status 'done'`, `renderFile`.
    `deps.renderMedia`, `deps.selectComposition`, `deps.concat` are injectable for tests.
  - `type RenderJobView = { id: string; episodeId: string; episodeNumber: number; status: 'queued'|'running'|'done'|'failed'; notBefore: string | null; progress?: { shot: number; shots: number; progress: number }; error?: string }`
  - `createRenderQueue(deps): { enqueue(episodeId: string): void; start(): void; status(): RenderJobView[] }` — on `start()`: `requeueStale()`, then polls every 5 s; runs one job at a time; `notBefore` = next occurrence of `settings.renderAfterHour` (local time) when set, else now; sets episode status `rendering` while running; on error stores the Thai message and sets the episode back to its previous status.

- [ ] **Step 1: Write failing unit tests** (injected fakes)
  - `renderConcurrency(true, 12) === 3`, `renderConcurrency(false, 12) === 10`, `renderConcurrency(true, 2) === 1`.
  - `renderEpisode renders each shot with the timeline frameRange and concatenates in order`.
  - `resume: with shot-0.done present only shots 1.. are rendered`.
  - `editing the script changes scriptHash so old shot files are not reused`.
  - `stale audio is regenerated before rendering` (spy on ensureEpisodeAudio).
  - `queue: requeueStale at start; job with renderAfterHour 1 at 14:00 waits until 01:00 next day`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5: Integration test** `render.integration.test.ts`, skipped unless `RUN_RENDER_TESTS=1`: renders a 1-shot placeholder episode with a generated WAV, asserts the MP4 exists and `getVideoMetadata` from `@remotion/renderer` reports width 1080, height 1920, fps 30. Run `RUN_RENDER_TESTS=1 npx vitest run apps/server/test/render.integration.test.ts` → PASS.
- [ ] **Step 6:** Commit `feat(server): resumable per-shot rendering and queue`.

---

### Task 14: Reference clip analysis

**Files:**
- Create: `apps/server/src/services/referenceService.ts`
- Test: `apps/server/test/reference.test.ts`

**Interfaces:**
- Consumes: Tasks 5, 9.
- Produces:
  - `extractFrames(videoPath: string, outDir: string, opts?: { maxFrames?: number /*40*/ }): Promise<string[]>` — ffmpeg-static: `-vf fps=1,scale=540:-2`, `-frames:v maxFrames`, PNG output; returns sorted absolute paths.
  - `buildReferencePrompt(frameCount: number): string` — Thai: analyze pacing (seconds per shot), shot types, camera moves, subtitle placement/size/style, character staging, joke structure/beats; output a concise Thai style guide (bullets, ≤ 250 words); explicit rule: บอกเฉพาะรูปแบบ ห้ามคัดลอกเนื้อเรื่อง ตัวละคร ชื่อ หรือมุกจากคลิปนี้.
  - `analyzeReference(seriesId: string, upload: { filename: string; data: Buffer }, deps): Promise<string>` — saves the upload, extracts frames to `data/frames/<uuid>/`, calls the LLM with `imagePaths`, appends the result to `series.styleGuide` under a heading `## จากคลิปอ้างอิง <date>`, returns the new guide. Paste mode surfaces `LlmUnsupportedError`.

- [ ] **Step 1: Write failing tests**
  - `buildReferencePrompt contains the no-copy rule`.
  - `analyzeReference appends to styleGuide and passes all frame paths to the LLM` (fake extractFrames + fake LLM).
  - `extractFrames on a 3-second test clip returns 3 PNGs` — generate the clip in the test with ffmpeg-static `-f lavfi -i testsrc=duration=3:size=320x240:rate=30`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): reference clip style analysis`.

---

### Task 15: HTTP API

**Files:**
- Create: `apps/server/src/main.ts`, `apps/server/src/routes/{settings.ts,series.ts,characters.ts,backgrounds.ts,episodes.ts,render.ts,files.ts}`, `apps/server/src/app.ts` (`buildApp(deps): FastifyInstance`, used by `main.ts` and tests)
- Test: `apps/server/test/api.test.ts`

**Interfaces:**
- Consumes: all services above.
- Produces (JSON, prefix `/api`; every LLM-backed POST accepts optional `pastedResponse`):
  - `GET/PUT /settings` (API keys returned masked as `••••` + last 4)
  - `GET/POST /series`, `PUT /series/:id`, `POST /series/:id/reference` (multipart `file`)
  - `GET /characters`, `POST /characters/generate` (multipart: `name`, `personality`, `description`, optional `image`), `POST /characters/:id/revise {instruction}`, `POST /characters/:id/lock`, `PUT /characters/:id {name?, personality?, voice?}`, `POST /characters/:id/voice-test {text}` → `{ file }`
  - `GET /backgrounds`, `POST /backgrounds/generate`, `POST /backgrounds/upload` (multipart)
  - `GET /episodes?seriesId&createdOn`, `GET /episodes/:id`, `PUT /episodes/:id {idea?, script?}` (validated with `makeScriptSchema`; sets status `edited` when it was `draft`), `POST /episodes/draft {seriesId, idea?}`, `POST /episodes/draft-today {seriesId}`, `POST /episodes/:id/rewrite {idea}`, `POST /episodes/:id/lines/:lineId/audio` → updated line, `POST /episodes/:id/render`, `POST /episodes/:id/posted {aiLabelConfirmed: true}`
  - `GET /render-queue`
  - Static: `GET /files/*` serving `data/` (audio, uploads, renders) with path-traversal protection; in production also serves `apps/web/dist`.
  - Error mapping: `PasteRequiredError` → 409 `{ kind: 'paste', prompt }`; `LlmUnavailableError`/`LlmQuotaError`/`VoiceError`/`GenerationError`/`SvgRejectedError`/`LockedError`/zod → 4xx/5xx `{ message }` (Thai).
  - Server binds to `127.0.0.1:5170` only; seeds placeholder characters/background and one series `ซีรีส์ทดลอง` on first run.

- [ ] **Step 1: Write failing tests** using `app.inject` with fake services:
  - `POST /episodes/draft in paste mode → 409 with prompt; repeating with pastedResponse → 200 draft`.
  - `PUT /episodes/:id with unknown backgroundId → 400 Thai message`.
  - `POST /episodes/:id/posted without aiLabelConfirmed → 400 'กรุณายืนยันว่าติดป้าย AI-generated แล้ว'`.
  - `GET /settings masks keys`.
  - `GET /files/../app.db → 404`.
  - `first boot seeds ซีรีส์ทดลอง with ph-a and ph-b`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(server): http api`.

---

### Task 16: Web shell, Today and Settings pages

**Files:**
- Create: `apps/web/{package.json,vite.config.ts,index.html,tsconfig.json}`, `apps/web/src/{main.tsx,App.tsx,api.ts,styles.css}`, `apps/web/src/pages/{Today.tsx,Settings.tsx}`, `apps/web/src/components/PastePrompt.tsx`
- Test: `apps/web/test/api.test.ts`, `apps/web/test/today.test.tsx` (vitest + @testing-library/react + jsdom)

**Interfaces:**
- Consumes: Task 15 API.
- Produces:
  - `api.ts`: typed `request<T>(method, path, body?)`; on 409 `{kind:'paste'}` throws `PasteNeeded { prompt, retry(pastedResponse): Promise<T> }`.
  - `<PastePrompt prompt onSubmit />`: shows the prompt with a `คัดลอก` button, a textarea `วางคำตอบ JSON ที่นี่`, and `ส่ง`. Every page that calls an LLM endpoint uses it on `PasteNeeded`.
  - Layout: left nav `วันนี้ / ซีรีส์ / ตัวละคร / ฉากหลัง / ตั้งค่า`; UI font IBM Plex Sans Thai or Kanit; Vite proxy `/api` and `/files` to `127.0.0.1:5170`.
  - Today: series picker; `ร่างบทวันนี้` (calls draft-today); lists today's episodes with Thai status badges; done episodes show download link, `คัดลอกแคปชัน`, the checklist `ติดป้าย AI-generated แล้วหรือยัง` and `ทำเครื่องหมายว่าโพสต์แล้ว` (disabled until checked); render queue panel.
  - Settings: episodesPerDay (1–10), LLM provider radio with Thai labels (`Claude (แพ็กเกจของคุณ)`, `Claude API key`, `Gemini (ฟรี)`, `คัดลอกวางเอง`), fallback toggle, keys, models, Azure key/region, `โหมดถนอมเครื่อง` toggle, `เรนเดอร์ตอนกลางคืน` hour selector.
- [ ] **Step 1: Write failing tests**: `api request converts 409 paste into PasteNeeded and retry posts pastedResponse`; `Today disables โพสต์แล้ว until the AI checklist is ticked`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(web): shell, today and settings`.

---

### Task 17: Episode editor with live preview

**Files:**
- Create: `apps/web/src/pages/EpisodeEditor.tsx`, `apps/web/src/components/{LineCard.tsx,EpisodePreview.tsx}`
- Test: `apps/web/test/editor.test.tsx`

**Interfaces:**
- Consumes: `@clip/video` `Episode`, `calculateEpisodeMetadata`; `@clip/core` registries; API.
- Produces: route `/episodes/:id`.
  - Header: series name, `EP.<n>`, status badge, idea input + `✨ เขียนบทใหม่` (rewrite, confirm dialog `บทเดิมจะถูกแทนที่`).
  - Shot cards: background select, camera select (Thai labels: นิ่ง, ซูมเข้า, ซูมออก, แพนซ้าย, แพนขวา, สั่น), characters with slot/facing; add/remove/reorder shots and lines.
  - `LineCard`: speaker select, text textarea, collapsible `คำอ่าน` field, per-character expression and action selects (Thai labels for every enum), effect chips, `▶ ฟัง` (plays existing audio or generates it first), `🔄 สร้างเสียงใหม่`, badge `เสียงเก่า` when `!isAudioFresh(line, speakerVoice)` (from `@clip/core`, Task 8).
  - Autosave (debounced 800 ms) via `PUT /episodes/:id`; validation errors shown inline in Thai.
  - `EpisodePreview`: `@remotion/player` 9:16 on the right with the current unsaved script, `assetBaseUrl = window.location.origin`.
  - Footer: `เรนเดอร์คลิป →` (enqueue) and render progress.
- [ ] **Step 1: Write failing tests**: `editing text marks the line เสียงเก่า`; `changing expression autosaves the script once after 800 ms`; `rewrite asks for confirmation`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(web): episode editor with live preview`.

---

### Task 18: Series, Characters and Backgrounds pages

**Files:**
- Create: `apps/web/src/pages/{Series.tsx,Characters.tsx,Backgrounds.tsx}`, `apps/web/src/components/RigPreview.tsx`
- Test: `apps/web/test/characters.test.tsx`

**Interfaces:**
- Produces:
  - Series: name, bible textarea, style guide textarea, character membership, caption template, subtitle size/top, `วิเคราะห์คลิปอ้างอิง` file upload (shows progress text `กำลังวิเคราะห์…`, then the updated style guide).
  - Characters: list; `สร้างตัวละครจากคำบรรยาย` form (name, personality, description, optional reference image); `RigPreview` cycling through all 7 expressions, 5 actions and mouth 0–5 with Remotion `<Player>` on a one-shot sample script; revise input `สั่งแก้` (e.g. หูใหญ่ขึ้น); voice section (voice select, pitch, rate sliders, `ทดสอบเสียง` with sample text `สวัสดีครับ ผมชื่อ <name>`); `ล็อกตัวละคร` with confirm `ล็อกแล้วจะแก้หน้าตาไม่ได้ (แก้เสียงได้)`; locked characters hide revise.
  - Backgrounds: grid; `สร้างฉากจากคำบรรยาย`; upload PNG/JPG.
- [ ] **Step 1: Write failing tests**: `locked character hides สั่งแก้ but keeps voice controls`; `generate form posts multipart with image`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(web): series, characters and backgrounds`.

---

### Task 19: Windows setup, README and end-to-end check

**Files:**
- Create: `setup.bat`, `start.bat`, `README.md` (Thai), root scripts `build`, `start`
- Modify: `package.json`

**Interfaces:**
- `setup.bat`: checks `node -v` ≥ 22 (else Thai message with nodejs.org link and exit), runs `npm install`, `npm run build`, checks `claude --version` (warns in Thai if missing: install Claude Code and run `claude` once to log in).
- `start.bat`: `npm start` (server serves built web on `http://127.0.0.1:5170`) and opens the browser. Optional autostart is Phase 2.
- README (Thai): install steps, getting an Azure Speech free (F0) key and region, logging in to Claude Code, daily workflow, where files are saved, how to resume a render.

- [ ] **Step 1:** Copy the Remotion license finding from Task 1 into the README.
- [ ] **Step 2:** Write the scripts and README.
- [ ] **Step 3:** Run the full suite `npm test` → all PASS.
- [ ] **Step 4: End-to-end (manual, with real keys)** — in the browser: generate one character from a Thai description, lock it; generate a background; draft one episode in `ซีรีส์ทดลอง`; edit a line and check `เสียงเก่า` appears and `▶ ฟัง` regenerates; render with safe mode; kill the server mid-render, restart, confirm it resumes from the next shot; open the MP4 and check 1080×1920, Thai subtitles ≤ 2 lines at the top, mouth moves with speech; tick the AI checklist and mark posted. Record results in `docs/superpowers/plans/2026-12-09-phase1-e2e.md`.
- [ ] **Step 5:** Commit `chore: windows scripts, readme, e2e notes`.
