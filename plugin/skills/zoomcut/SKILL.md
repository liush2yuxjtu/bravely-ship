---
name: zoomcut
description: "Record and cut polished, flicker-free Screen Studio style product demo, feature walkthrough, and user-journey MP4 videos from live web apps or raw captures, with subpixel cubic zoom-in/out camera framing, locked CFR anti-flicker rendering, cursor effects, clean cuts, and mathematical f(t) playback control. Supports `/zoomcut --story` to draft a pure-GUI user story for human approval before starting recording, strictly without covers, subtitles/字幕, or guidance overlays. Make sure to use this skill whenever the user wants to record a product or feature video, capture a user-flow walkthrough or verification reel, add zoom-in/out framing, trim or speed-ramp a raw UI recording, or drive playback with f(t) (including 录视频、产品演示视频、操作录屏、剪辑录屏、用户故事录屏) — even if they only ask to 'record a video' without naming Screen Studio, zoom, f(t), or Playwright. Do not use for visual HTML explainers (use `/eli5`), playable standalone baked HTML/React demos, static screenshots, AI text-to-video generation, general media transcoding, or E2E tests without a video deliverable."
metadata:
  short-description: Screen Studio zoom-in/out & f(t) video cutter
---

# ZoomCut — Screen Studio `f(t)` Video Recorder

Turn a requested `[CONTENT]` target into a verified, Screen Studio style MP4 video driven by a real user history, mathematical `f(t)` playback control, smooth zoom-in/out camera curves, and clean raw-video cutting.

Use [scripts/studio_ft_engine.py](./scripts/studio_ft_engine.py) for the reusable Playwright pointer helpers, `FTController`, raw-video cutting, anti-flicker subpixel cubic `perspective` rendering, automated `check-flicker` verification, filmstrip extraction, and `f(t)` + `z(t)` SVG plotting. Read [references/authoring-guide.md](./references/authoring-guide.md) when authoring a new recorder script or JSON cut plan.

## 0. Modes & Pure-GUI Scope

### Mode A: `/zoomcut --story <target>` (Human-Approved User Story First)

When invoked with `--story` (or when the user asks to confirm a user story before recording):

1. **Phase 1 — Inspect & Draft User Story (Do NOT Record Yet)**:
   - Inspect the live target app's real DOM controls, layout, and interactive paths. Never invent unverified UI states.
   - Open every story draft with a mandatory **Protagonist & Before/After Brief** before listing `B1..Bn`:
     - **具体人物（Who）**: one specific, named user (never a generic "user").
     - **岗位职责（Job）**: their exact title and accountability.
     - **协作队友（Teammates / Stakeholders）**: named coworkers or decision-makers in the loop.
     - **日常任务（Daily Task）**: the concrete high-stakes job-to-be-done they must ship.
     - **过去做不到 vs 现在做得到（Before vs After Table）**: side-by-side table contrasting concrete blockers they **could not** solve before against what the product lets them do **now**.
   - Present a concise, beat-by-beat **User Story** (`B1..Bn`) covering:
     - **Feature road (`B1..Bn`)**: exact GUI clicks, drags, sliders, switches, and visible state changes in real play order, following ONE single concrete task/entity end-to-end.
     - **On-screen causal grounding**: never reference phantom off-screen events (e.g., "just left a meeting" when no meeting is shown); anchor B1 in visible GUI state (such as unread messages or an incoming alert), and make `Bn` directly resolve the exact task/ID created in `B1..B(n-1)`.
     - **Developer-only mock boundary**: if recording requires mock external triggers (e.g., mock alert webhook or mock OAuth consent flow), explicitly mark them as developer-only recording fixtures isolated under test/fixture paths and never shipped to real production users.
     - **Camera & pacing plan**: target zoom `z` (default `<= 1.32` unless inspecting a dedicated detail panel), focus element, and dead-wait trimming.
     - **Pure-GUI confirmation**: explicitly confirm zero covers, zero subtitles, and zero guidance overlays.
   - **STOP and wait for explicit human approval** (`approve` / `confirm` / `开录` / `GO`) before launching Playwright capture or FFmpeg rendering.
2. **Phase 2 — Record & Deliver After Confirmation**:
   - Only after the user confirms (or revises and confirms) the User Story, execute Sections 1–6 end-to-end and deliver the verified MP4.

### Pure-GUI / Zero-Overlay Hard Rules (Mandatory for `--story`, Default for `/zoomcut`)

Record **FULL GUI user play and the real user feature road only**:

- **NO covers, title cards, intro slates, outro cards, or chapter dividers** (`无封面、无片头片尾、无章节插卡`). Frame 1 starts immediately on the clean, live, settled GUI. (External `<stem>-poster.jpg` thumbnail files are separate artifacts and must never be spliced into the MP4 timeline.)
- **NO subtitles, captions, or lower-third text bars** (`无字幕、无配文条`). Never inject FFmpeg `drawtext`, `subtitles`, or DOM caption overlays.
- **NO guidance overlays, coach marks, callout arrows, step badges, or tour banners** (`无引导浮层、无步骤角标、无气泡提示`). Dismiss app onboarding tours before `ft.mark_story_start()` and never inject tutorial/step banners into the page DOM.
- **Allowed visual cues only**: the real live application GUI, smooth human cursor halo + click ripple (`CURSOR_HALO_INIT_SCRIPT`), and smooth Screen Studio subpixel zoom-in/out framing (`C(t)`).

### Out of Scope

- Visual HTML explainers ("big visuals, few words") belong to `/eli5`, not `/zoomcut` or `/zoomcut --story`.
- Interactive standalone baked HTML / WebGL / WASM / WebGPU demos belong to `/standalone-html` or `/artifact-design`, not `/zoomcut`.

## 1. Preflight & Hygiene

1. Check dependencies first without launching a browser:
   ```bash
   python3 .agents/skills/zoomcut/scripts/studio_ft_engine.py check-env
   ```
   Confirm `ffmpeg`, `ffprobe`, `perspective_ok`, and `playwright_ok` are ready.
2. **Thermal & remote-sandbox hygiene**: on fanless laptops (such as MacBook Air), offload heavy Playwright headless recording and FFmpeg rendering to a remote **Boat VM** sandbox (`boat new` / `boat files` / `boat exec`) instead of running local headless Chrome + FFmpeg encoding.
3. Confirm the live target URL (`APP_URL`, e.g., a running local dev server or explicitly requested staging/production URL). Never fabricate UI states or mock outcomes unless the user explicitly asks for a fixture.
4. Follow project telemetry & security rules:
   - Never read, print, or commit `.env.local` or secret values.
   - When targeting `https://atelier-gate.vercel.app`, claim developer identity (`?dev=1`, `Cookie: ag_dev=1`, or `-H "X-Atelier-Dev: 1"`) so verification captures do not pollute external funnel metrics.

## 2. Design the User History (`B1..Bn`)

Structure `[CONTENT]` around **one specific protagonist** (具体人物 + 岗位职责 + 协作队友 + 日常任务) with a clear **Before vs After** shift (过去做不到 vs 现在做得到) on **one continuous task/entity** rather than disconnected feature clicks:

- **B1 — On-Screen Entry**: establish the starting screen cleanly using only visible on-screen cues (e.g., unread thread badge, incoming event, active workspace) with zero loading spinners, tour popovers, or unshown off-screen backstories.
- **B2..B(n-1) — Causal Decisions & Actions**: perform real clicks, comparisons, approvals, or state transitions where each beat is directly triggered by the previous beat's visible outcome.
- **Bn — Task-Matched Payoff & Proof**: reveal the resulting artifact, handoff, summary, or verified final state that resolves the **exact same task/ID** from earlier beats at full context (`zoom = 1.00`) long enough to read clearly.

Inspect real DOM selectors, accessible names, and layout coordinates before scripting. Keep UI copy clean and assert zero leaked internal/developer tokens when the product surface is customer-facing.

## 3. Control Play with `f(t)`

Use a mathematical progress and health function `f(t)` in `[0, 1]` to govern both recording progression and final playback pacing:

```text
f(t) = H(t) * sum(w_i * m_i(t))
```

- **Health gate `H(t)`**: `1.0` only while `console.error == 0`, `pageerror == 0`, horizontal overflow `scrollWidth - innerWidth <= 0`, and all content-specific invariants hold; otherwise `0.0`.
- **Milestone weights `w_i`**: assign positive weights across the user-history milestones `m_i(t) in [0, 1]` via `FTController(weights)`.
- **State-gated play**: advance between beats only after verifying actual DOM/network readiness (`wait_for_selector`, `wait_for_function`, `expect_response`, `expect_download`), then sample `ft.sample(phase, milestones, health_ok)` so `f(t)` rises monotonically across the journey.
- **Playback & camera coupling**: drive each beat's cut window `(raw_start, raw_end)`, playback speed `speed`, and Screen Studio camera curve `C(t) = (z(t), fx(t), fy(t))` directly from beat transitions and real `norm_center(locator)` coordinates:
  - Establishing / payoff beats: `z = 1.00`, centered `(0.50, 0.50)`, `speed = 1.0`.
  - Action / comparison beats: smooth C2 cosine ease-in to `z = 1.35..1.55` on the active element (`make_focus_kfs(...)`), hold through interaction, ease back out at beat completion.
  - Routine waits / scrolling: compress cleanly with `speed = 1.25..2.0` or cut dead idle spans completely.

## 4. Record Raw Footage (Playwright)

1. Launch Chromium at `1440x900` (`record_video_dir` pointing to a scratch directory so the raw `.webm` stays untouched as ground truth).
2. Inject `CURSOR_HALO_INIT_SCRIPT` via `page.add_init_script(...)` to show the Screen Studio cursor halo and click ripple.
3. Navigate, wait for `networkidle` and target selectors, dismiss any onboarding tour, and allow initial paint to settle **before** calling `ft.mark_story_start()` and recording `b1_start = ft.now_raw()`.
4. Use `smooth_move(page, cursor, center_of(locator))` for natural cubic-eased pointer trajectories between actions.
5. Capture `wall_close = ft.now_raw()` immediately before `ctx.close()` so the cutter can compensate for Playwright's WebM startup delay (`pts_drift = max(0, wall_close - raw_dur)`).

## 5. Cut Raw Video & Render Screen Studio Output

Pass the raw `.webm`, `wall_close`, `ft.cut_segments`, `ft.samples`, and boolean `predicates` to `process_recording(...)` (or run `python3 scripts/studio_ft_engine.py render --plan cut_plan.json`).

The engine performs three deterministic passes:

1. **Raw cutting & timeline alignment**: subtracts `pts_drift`, trims each beat cleanly (`trim`, `setpts=(PTS-STARTPTS)/speed`, constant `30fps`), concatenates `cut-raw-30fps.mp4`, measures exact `ffprobe` segment durations, and remaps both camera keyframes and `f(t)` samples to exact cut-timeline timestamps (`t_cut`).
2. **Anti-flicker Screen Studio framing & subpixel zoom**: stabilizes micro-drifts across steady focus holds (`stabilize_camera_keyframes`), compiles piecewise C2 cosine-eased floating-point corner curves `(xL, yT, xR, yB)` for FFmpeg `perspective` (`interpolation=cubic:eval=frame:sense=source`) in `rgba` (avoiding `zoompan`'s integer pixel truncation and 4:2:0 chroma shimmer), locks every input stream (`backdrop`, `cut-raw`, `mask`, `pill`) to identical `-framerate {fps}` and `settb=1/{fps},setpts=N` with `-fps_mode cfr` (preventing 5 Hz 25fps-vs-30fps duplicate/drop stutter), scales cleanly via Lanczos to `1344x840`, masks an `18px` rounded bezel over a soft-shadowed studio backdrop (`warm_editorial` or `dark_studio`), adds a synced bottom progress bar, and encodes `libx264` (`crf 18`, `yuv420p`, `+faststart`).
3. **Verification artifacts & automated anti-flicker gate**: runs `verify_anti_flicker(...)` automatically on motion and hold windows (adding `anti_flicker` metrics and `anti_flicker_gate` to predicates), then outputs `<stem>.mp4`, `<stem>-poster.jpg`, 6-frame `<stem>-filmstrip.png`, dual-axis `<stem>-ft-curve.svg` (`f(t)` + `z(t)`), and `<stem>-ft-trace.json`.

## 6. Verify Before Delivering

Verify all six layers before reporting completion:

1. **Mathematical gate**: `all_passed == true`, `f_t_final >= 0.99`, `health == 1.0` on every sample, and `console_errors` / `fatal_errors` empty.
2. **Anti-flicker gate**: confirm `anti_flicker.passed == true`, `anti_flicker.cfr_ok == true`, `anti_flicker.stutter_drops == 0`, and `anti_flicker.hold_shimmer_jolts == 0` in `<stem>-ft-trace.json` (or run `python3 .agents/skills/zoomcut/scripts/studio_ft_engine.py check-flicker <stem>.mp4 --trace <stem>-ft-trace.json`).
3. **Cut & codec gate**: check `<stem>-ft-trace.json` for positive `cut_saved_s` (dead startup/gaps trimmed), `codec == "h264"`, `pix_fmt == "yuv420p"`, and expected dimensions/duration.
4. **Visual frame & pure-GUI gate**: open and inspect `<stem>-filmstrip.png` and `<stem>-ft-curve.svg`. Verify the first frame is clean live GUI (zero splash/blank load and zero cover/title card), confirm zero subtitles/captions and zero guidance/coach-mark overlays across all 6 frames, verify zoomed regions stay centered and legible without clipping active controls, and confirm the payoff beat is clear.
5. **Dense 2-second 16-frame probe & 4 shareability gates (Mandatory)**: generate a dense 16-frame (`4x4`) probe contact sheet (`<stem>-dense-2s-probe.png`, ~1.5–2.0s interval across the full video) and visually inspect EVERY tile before shipping. Confirm all 4 shareability gates pass:
   - **Clean stage (`clean_stage`)**: zero unrelated channel history, zero loading spinners, zero broken images, zero typos.
   - **Zero developer clutter (`zero_dev_leak`)**: zero exposed debug panels (`TWEAKS`), slugs, internal eval metrics (`p@1`, `Code Graders`), or raw logs on customer-facing frames.
   - **Zero edge clipping (`zero_edge_clip`)**: keep camera zoom gentle (`z <= 1.32` unless inspecting a dedicated detail panel) so no header labels, button copy, or active cards are clipped off the left/right edges on ANY tile.
   - **Single-entity continuity (`single_entity_continuity`)**: follow ONE concrete user object end-to-end from opening input through final payoff with verifiable live state progression.
6. **Delivery scope**: keep outputs in the requested artifact or output directory by default. Copy into repo video folders (`videos/`, `deploy/app/site/videos/`, `deploy/app/site/posters/`) or deploy only when explicitly requested.
