# ZoomCut Authoring Guide — Screen Studio `f(t)` Video Recorder

Read this reference when writing a Playwright recorder script for a new `[CONTENT]` target or invoking `scripts/studio_ft_engine.py render --plan <plan.json>`.

## 0. `/zoomcut --story` Human-Approval Checklist & Pure-GUI Rules

Before writing or running a Playwright recorder in `--story` mode:

1. **Draft the User Story (`B1..Bn`) first** from real DOM inspection and **pause for explicit human approval** before recording.
2. **Enforce Pure-GUI zero-overlay output** inside both the Playwright script and FFmpeg pipeline:
   - Never splice intro/outro covers, title cards, or chapter slates into the MP4.
   - Never add FFmpeg `drawtext` / `subtitles` filters or DOM-injected subtitle bars.
   - Never inject step badges, callout boxes, coach marks, or guidance overlays into the DOM; dismiss any native app tour before `ft.mark_story_start()`.
   - Record pure FULL GUI user play following the real user feature road with only `CURSOR_HALO_INIT_SCRIPT` and Screen Studio zoom-in/out framing.

## 1. Minimal Playwright Recorder Template

Import the engine directly from `.agents/skills/zoomcut/scripts/studio_ft_engine.py` (add its directory to `sys.path`).

```python
#!/usr/bin/env python3
import os
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

SKILL_SCRIPTS = Path(__file__).resolve().parents[1] / ".agents/skills/zoomcut/scripts"
sys.path.insert(0, str(SKILL_SCRIPTS))

from studio_ft_engine import (
    CURSOR_HALO_INIT_SCRIPT,
    FTController,
    center_of,
    make_focus_kfs,
    norm_center,
    process_recording,
    smooth_move,
)

APP_URL = os.environ.get("APP_URL", "http://127.0.0.1:3188")
OUT_DIR = Path(os.environ.get("OUT_DIR", "./artifacts/video-demo"))
VIEWPORT = {"width": 1440, "height": 900}


def main() -> int:
    raw_dir = OUT_DIR / "scratch" / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    for old in raw_dir.glob("*.webm"):
        old.unlink()

    ft = FTController(weights={"intake": 0.25, "decision": 0.45, "payoff": 0.30})
    milestones = {"intake": 0.0, "decision": 0.0, "payoff": 0.0}
    console_errors, fatal_errors = [], []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--disable-blink-features=AutomationControlled"],
        )
        ctx = browser.new_context(
            viewport=VIEWPORT,
            record_video_dir=str(raw_dir),
            record_video_size=VIEWPORT,
            accept_downloads=True,
        )
        # Re-anchor raw video clock immediately after context creation
        ft.t_video0 = time.monotonic()
        page = ctx.new_page()
        page.add_init_script(CURSOR_HALO_INIT_SCRIPT)
        page.on("console", lambda m: (console_errors.append(m.text), fatal_errors.append(m.text)) if m.type == "error" else None)
        page.on("pageerror", lambda e: fatal_errors.append(str(e)))

        # Load & settle BEFORE starting B1 so startup latency is excluded from the cut
        page.goto(f"{APP_URL}/app", wait_until="networkidle")
        page.wait_for_selector("main, [data-canvas-node='true']", timeout=15000)
        page.wait_for_timeout(800)

        ft.mark_story_start()
        cursor = (720.0, 450.0)
        page.mouse.move(*cursor)

        def check_health() -> bool:
            overflow_x = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            return len(fatal_errors) == 0 and overflow_x <= 0

        # --- B1: Context & Entry ---
        b1_s = ft.now_raw()
        target = page.locator("...").first
        fx, fy = norm_center(target, VIEWPORT["width"], VIEWPORT["height"])
        cursor = smooth_move(page, cursor, center_of(target), duration_s=0.45)
        target.click()
        page.wait_for_timeout(600)
        milestones["intake"] = 1.0
        ft.sample("B1:intake", milestones, check_health())
        b1_e = ft.now_raw()
        ft.add_segment("B1", b1_s, b1_e, make_focus_kfs(b1_e - b1_s, fx, fy, zoom=1.42), speed=1.0)

        # --- B2..Bn: Repeat state-gated beats ---
        # Always wait for real UI / network completion before advancing milestones!

        wall_close = ft.now_raw()
        raw_video = Path(page.video.path())
        ctx.close()
        browser.close()

    predicates = {
        "P1_intake": milestones["intake"] >= 1.0,
        "P2_decision": milestones["decision"] >= 1.0,
        "P3_payoff_and_ft": milestones["payoff"] >= 1.0 and ft.samples[-1]["f_t"] >= 0.99 and len(fatal_errors) == 0,
    }
    summary = process_recording(
        raw_video=raw_video,
        wall_close=wall_close,
        cut_segments=ft.cut_segments,
        samples=ft.samples,
        predicates=predicates,
        out_dir=OUT_DIR,
        video_stem="feature-demo",
        title="Feature Demo · f(t) Trajectory & Screen Studio Zoom Curve z(t)",
        theme_name="warm_editorial",
        extra_summary={"console_errors": console_errors, "fatal_errors": fatal_errors},
    )
    return 0 if summary["all_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
```

## 2. CLI Cut-Plan Schema (`studio_ft_engine.py render --plan cut_plan.json`)

Use the CLI renderer when you already captured a raw `.webm`/`.mp4` (for example via Playwright or another capture runner) and want to iterate on cutting, speed ramps, or zoom curves without re-recording:

```json
{
  "raw_video": "./artifacts/scratch/raw/capture.webm",
  "wall_close": 42.6,
  "out_dir": "./artifacts/out",
  "video_stem": "atelier-gate-feature",
  "title": "Atelier Gate · f(t) & Screen Studio Zoom Curve z(t)",
  "fps": 30,
  "canvas_size": [1440, 900],
  "window_size": [1344, 840],
  "corner_radius": 18,
  "theme": "warm_editorial",
  "poster_index": 1,
  "anti_flicker": true,
  "cut_segments": [
    {
      "id": "B1",
      "raw_start": 3.8,
      "raw_end": 9.4,
      "speed": 1.0,
      "kfs": [
        [0.0, 1.0, 0.5, 0.5],
        [0.8, 1.42, 0.36, 0.48],
        [4.6, 1.42, 0.36, 0.48],
        [5.6, 1.0, 0.5, 0.5]
      ]
    }
  ],
  "samples": [
    {"t": 0.0, "t_raw": 4.0, "phase": "B1:intake", "f_t": 0.35, "health": 1.0}
  ],
  "predicates": {
    "P1_intake": true,
    "P2_final_ft": true
  }
}
```

## 3. Camera, Pacing, and Cutting Rules of Thumb

| Situation | Recommended Zoom `z` | Speed | Notes |
| --- | --- | --- | --- |
| Opening context / establishing beat | `1.00` (hold `0.6–0.9s`) | `1.0` | Let the viewer orient before zooming in |
| Button click, A/B card choice, pin inspection | `1.38–1.50` | `1.0` | Center on midpoint of compared elements (`norm_center`) |
| Fine detail (badge, swatch, tooltip, ZIP button) | `1.46–1.60` | `1.0` | Clamp `(fx, fy)` to `[0.08, 0.92]`; never exceed `1.8x` unless text is huge |
| Consecutive actions on same panel | Hold `1.40` across seam | `1.0` | Avoid unnecessary zoom-out/zoom-in yo-yo between adjacent beats |
| Routine scrolling / page navigation / long load | `1.05–1.15` | `1.25–2.0` | Or trim dead waits completely between `raw_end` of beat `k` and `raw_start` of beat `k+1` |
| Final payoff / gallery / sealed handoff | `1.00–1.12` | `1.0` | Hold at least `1.5–2.5s` so the viewer can read the result |

### Avoiding Common Pitfalls & Anti-Flicker Architecture

- **5 Hz frame-rate mismatch stutter (`-loop 1` PNG defaults to 25 fps)**: FFmpeg's `image2` demuxer defaults looped static PNGs (backdrop + rounded-corner mask) to `25 fps`. Overlaying a `30 fps` clip onto a `25 fps` backdrop forces `-r 30` to duplicate every 5th frame (`0.20s` strobe). `studio_ft_engine.py` prevents this by passing `-framerate {fps}` before every `-loop 1 -i` input, normalizing every stream with `fps={fps},settb=1/{fps},setpts=N`, and encoding with `-fps_mode cfr`.
- **15 Hz pixel-snap shimmer (`zoompan` integer crop truncation)**: FFmpeg's `zoompan` casts `x`, `y`, `iw/z`, `ih/z` to integers and resamples with bilinear filtering, causing visible crawl/shimmer on dot-grid canvases and `1px` UI borders during slow drifts. `studio_ft_engine.py` replaces `zoompan` with floating-point bicubic `perspective` (`interpolation=cubic:eval=frame:sense=source`) in `rgba` followed by Lanczos scaling.
- **Micro-drift shimmer during focus holds**: keep `(zoom, fx, fy)` constant while the viewer reads a card (e.g., `1.44 -> 1.44`, not `1.44 -> 1.46`). With `anti_flicker: true` (default), `stabilize_camera_keyframes` automatically snaps accidental micro-drifts (`|dz| <= 0.025`, `|dfx|, |dfy| <= 0.02`) across holds `>= 0.5s`.
- **Automated anti-flicker CLI check**: validate any rendered video in `< 1s` without re-rendering:
  ```bash
  python3 .agents/skills/zoomcut/scripts/studio_ft_engine.py check-flicker out.mp4 --trace out-ft-trace.json
  ```
- **Thermal hygiene (Boat VM offload)**: on fanless laptops (MacBook Air), run Playwright recording and FFmpeg rendering inside a remote Boat VM (`boat new --no-env --no-snapshots`, `boat files put`, `boat exec`, `boat files get`, `boat delete`) so local CPU stays cool.
- **WebM startup drift**: Playwright starts recording slightly after `new_context()`. Always capture `wall_close = ft.now_raw()` right before `ctx.close()` so `pts_drift = max(0, wall_close - raw_dur)` aligns every cut window to actual PTS.
- **FFmpeg expression nesting**: keep 3–5 camera keyframes per beat (~15–30 total). Avoid micro-keyframes closer than `0.04s`.
- **Zero-duration trims**: ensure every beat spans at least `0.5s` of raw footage before cutting.
- **Telemetry pollution (Atelier Gate)**: when recording against `https://atelier-gate.vercel.app`, navigate with `?dev=1` first or attach `Cookie: ag_dev=1` and `X-Atelier-Dev: 1` headers so sessions classify as `developer`.

## 4. Existing In-Repo Reference

For a full production example in this repository showing all 6 beats, real ZIP verification, zero-JSON checks, raw cutting, and Screen Studio rendering, inspect `scripts/verify_v8_image_spec_set_ft.py`.
