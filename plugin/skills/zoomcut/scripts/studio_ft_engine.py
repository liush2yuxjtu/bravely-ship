#!/usr/bin/env python3
"""
Reusable Screen Studio zoom-in/out renderer, raw-video cutter, and mathematical
f(t) playback & verification engine for project-level video recording skills.

Usage:
  1. Import inside a Playwright user-journey recorder script:
       from studio_ft_engine import (
           CURSOR_HALO_INIT_SCRIPT,
           FTController,
           center_of,
           make_focus_kfs,
           norm_center,
           point_in,
           process_recording,
           smooth_move,
       )
  2. Run post-production from a JSON cut plan:
       python3 studio_ft_engine.py render --plan cut_plan.json
  3. Run automated anti-flicker verification on a rendered MP4:
       python3 studio_ft_engine.py check-flicker demo.mp4 [--trace demo-ft-trace.json]
  4. Check toolchain availability (no browser or video recording performed):
       python3 studio_ft_engine.py check-env
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

Keyframe = Tuple[float, float, float, float]  # (t_sec, zoom, fx, fy)

THEMES: Dict[str, Dict[str, Any]] = {
    "warm_editorial": {
        "bg_hex": "#ebe7de",
        "r_expr": "clip(236 - 14*(X/W) - 10*(Y/H), 0, 255)",
        "g_expr": "clip(233 - 15*(X/W) - 11*(Y/H), 0, 255)",
        "b_expr": "clip(225 - 17*(X/W) - 13*(Y/H), 0, 255)",
        "shadow_hex": "#111214",
        "shadow_alpha": 0.22,
        "track_hex": "#cbc5b8@0.8",
        "pill_hex": "#0f7b4f",
        "svg_bg": "#f5f4f0",
        "svg_plot_bg": "#ffffff",
        "svg_border": "#e1dfd6",
        "svg_grid": "#e7e5dd",
        "svg_phase": "#d6d3c9",
        "svg_text": "#111214",
        "svg_muted": "#56585e",
        "svg_ft": "#0f7b4f",
        "svg_zoom": "#d9381e",
    },
    "dark_studio": {
        "bg_hex": "#16181d",
        "r_expr": "clip(26 + 14*(X/W) + 8*(Y/H), 0, 255)",
        "g_expr": "clip(29 + 15*(X/W) + 10*(Y/H), 0, 255)",
        "b_expr": "clip(36 + 18*(X/W) + 12*(Y/H), 0, 255)",
        "shadow_hex": "#000000",
        "shadow_alpha": 0.42,
        "track_hex": "#3a3f4b@0.85",
        "pill_hex": "#38bdf8",
        "svg_bg": "#f5f4f0",
        "svg_plot_bg": "#ffffff",
        "svg_border": "#e1dfd6",
        "svg_grid": "#e7e5dd",
        "svg_phase": "#d6d3c9",
        "svg_text": "#111214",
        "svg_muted": "#56585e",
        "svg_ft": "#0f7b4f",
        "svg_zoom": "#d9381e",
    },
}

CURSOR_HALO_INIT_SCRIPT = """() => {
  window.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('__screen_studio_cursor__')) return;
    const dot = document.createElement('div');
    dot.id = '__screen_studio_cursor__';
    dot.style.cssText = 'position:fixed;left:-50px;top:-50px;width:28px;height:28px;border-radius:999px;border:2.5px solid #d9381e;background:rgba(217,56,30,0.16);box-shadow:0 4px 16px rgba(17,18,20,0.22);pointer-events:none;z-index:99999;transform:translate(-50%,-50%);transition:transform 90ms cubic-bezier(0.22,1,0.36,1), background-color 120ms ease;';
    const core = document.createElement('div');
    core.style.cssText = 'position:absolute;left:50%;top:50%;width:7px;height:7px;border-radius:999px;background:#111214;transform:translate(-50%,-50%);';
    dot.appendChild(core);
    document.body.appendChild(dot);

    window.addEventListener('mousemove', e => {
      dot.style.left = e.clientX + 'px';
      dot.style.top = e.clientY + 'px';
    }, { passive: true });
    window.addEventListener('mousedown', e => {
      dot.style.transform = 'translate(-50%,-50%) scale(0.76)';
      dot.style.backgroundColor = 'rgba(15,123,79,0.28)';
      const ring = document.createElement('div');
      ring.style.cssText = 'position:fixed;left:' + e.clientX + 'px;top:' + e.clientY + 'px;width:24px;height:24px;border-radius:999px;border:2.5px solid #0f7b4f;pointer-events:none;z-index:99998;transform:translate(-50%,-50%) scale(1);opacity:0.9;transition:transform 420ms cubic-bezier(0.22,1,0.36,1), opacity 420ms ease;';
      document.body.appendChild(ring);
      requestAnimationFrame(() => {
        ring.style.transform = 'translate(-50%,-50%) scale(2.6)';
        ring.style.opacity = '0';
      });
      setTimeout(() => ring.remove(), 460);
    }, { passive: true });
    window.addEventListener('mouseup', () => {
      dot.style.transform = 'translate(-50%,-50%) scale(1)';
      dot.style.backgroundColor = 'rgba(217,56,30,0.16)';
    }, { passive: true });
  });
}"""


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(val)))


def ease_in_out_cubic(u: float) -> float:
    u = clamp(u, 0.0, 1.0)
    return 4.0 * u * u * u if u < 0.5 else 1.0 - pow(-2.0 * u + 2.0, 3) / 2.0


def smooth_move(
    page: Any,
    start: Tuple[float, float],
    end: Tuple[float, float],
    steps: int = 20,
    duration_s: float = 0.42,
) -> Tuple[float, float]:
    """Move Playwright mouse smoothly along a cubic ease-in-out trajectory."""
    steps = max(1, int(steps))
    dt = max(0.0, float(duration_s)) / steps
    for i in range(1, steps + 1):
        u = ease_in_out_cubic(i / steps)
        page.mouse.move(
            start[0] + (end[0] - start[0]) * u,
            start[1] + (end[1] - start[1]) * u,
        )
        if dt > 0:
            time.sleep(dt)
    return (float(end[0]), float(end[1]))


def center_of(locator: Any) -> Tuple[float, float]:
    """Return viewport (x, y) center of a Playwright Locator."""
    box = locator.bounding_box()
    if not box:
        raise RuntimeError("Target element has no bounding box")
    return (box["x"] + box["width"] / 2.0, box["y"] + box["height"] / 2.0)


def point_in(locator: Any, rx: float, ry: float) -> Tuple[float, float]:
    """Return a relative point (rx, ry in [0, 1]) inside a Playwright Locator."""
    box = locator.bounding_box()
    if not box:
        raise RuntimeError("Target element has no bounding box")
    return (box["x"] + box["width"] * rx, box["y"] + box["height"] * ry)


def norm_center(
    locator: Any,
    viewport_width: int = 1440,
    viewport_height: int = 900,
    margin: float = 0.08,
) -> Tuple[float, float]:
    """Return clamped normalized (fx, fy) center for Screen Studio camera targeting."""
    cx, cy = center_of(locator)
    return (
        round(clamp(cx / float(viewport_width), margin, 1.0 - margin), 4),
        round(clamp(cy / float(viewport_height), margin, 1.0 - margin), 4),
    )


def make_focus_kfs(
    duration_s: float,
    fx: float,
    fy: float,
    zoom: float = 1.44,
    ease_in_s: float = 0.65,
    ease_out_s: float = 0.85,
    start_zoom: float = 1.0,
    start_pos: Tuple[float, float] = (0.5, 0.5),
    end_zoom: float = 1.0,
    end_pos: Tuple[float, float] = (0.5, 0.5),
) -> List[Keyframe]:
    """Build a standard 4-point Screen Studio zoom-in -> hold -> zoom-out curve."""
    dur = max(0.3, float(duration_s))
    z = clamp(zoom, 1.0, 2.5)
    fx = clamp(fx, 0.0, 1.0)
    fy = clamp(fy, 0.0, 1.0)
    t_in = min(dur * 0.38, max(0.15, float(ease_in_s)))
    t_out = max(t_in + 0.15, dur - min(dur * 0.38, max(0.15, float(ease_out_s))))
    if t_out >= dur - 0.08:
        return [
            (0.0, clamp(start_zoom, 1.0, 2.5), clamp(start_pos[0], 0.0, 1.0), clamp(start_pos[1], 0.0, 1.0)),
            (dur * 0.5, z, fx, fy),
            (dur, clamp(end_zoom, 1.0, 2.5), clamp(end_pos[0], 0.0, 1.0), clamp(end_pos[1], 0.0, 1.0)),
        ]
    return [
        (0.0, clamp(start_zoom, 1.0, 2.5), clamp(start_pos[0], 0.0, 1.0), clamp(start_pos[1], 0.0, 1.0)),
        (round(t_in, 4), z, fx, fy),
        (round(t_out, 4), z, fx, fy),
        (round(dur, 4), clamp(end_zoom, 1.0, 2.5), clamp(end_pos[0], 0.0, 1.0), clamp(end_pos[1], 0.0, 1.0)),
    ]


class FTController:
    """
    Tracks raw video wall time, live f(t) state samples, and cut segments
    so mathematical state progression controls playback, cuts, and camera focus.
    """

    def __init__(self, weights: Dict[str, float]) -> None:
        if not weights or sum(weights.values()) <= 0:
            raise ValueError("weights must contain positive milestone weights")
        total = float(sum(weights.values()))
        self.weights: Dict[str, float] = {k: float(v) / total for k, v in weights.items()}
        self.t_video0: float = time.monotonic()
        self.t_story0: float = self.t_video0
        self.samples: List[Dict[str, Any]] = []
        self.cut_segments: List[Dict[str, Any]] = []

    def mark_story_start(self) -> float:
        self.t_story0 = time.monotonic()
        return self.now_raw()

    def now_raw(self) -> float:
        return round(time.monotonic() - self.t_video0, 3)

    def now_story(self) -> float:
        return round(time.monotonic() - self.t_story0, 3)

    def compute_ft(self, milestones: Dict[str, float], health_ok: bool) -> float:
        if not health_ok:
            return 0.0
        weighted = sum(
            w * clamp(milestones.get(k, 0.0), 0.0, 1.0)
            for k, w in self.weights.items()
        )
        return round(clamp(weighted, 0.0, 1.0), 4)

    def sample(
        self,
        phase: str,
        milestones: Dict[str, float],
        health_ok: bool,
        extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        f_val = self.compute_ft(milestones, health_ok)
        rec: Dict[str, Any] = {
            "t": self.now_story(),
            "t_raw": self.now_raw(),
            "phase": phase,
            "f_t": f_val,
            "health": 1.0 if health_ok else 0.0,
            "milestones": {k: round(clamp(milestones.get(k, 0.0), 0.0, 1.0), 4) for k in self.weights},
        }
        if extra:
            rec.update(extra)
        self.samples.append(rec)
        return rec

    def add_segment(
        self,
        beat_id: str,
        raw_start: float,
        raw_end: float,
        kfs: Sequence[Keyframe],
        speed: float = 1.0,
    ) -> Dict[str, Any]:
        seg = {
            "id": str(beat_id),
            "raw_start": round(float(raw_start), 3),
            "raw_end": round(float(raw_end), 3),
            "speed": max(0.25, min(4.0, float(speed))),
            "kfs": [
                (
                    round(float(t), 4),
                    round(clamp(z, 1.0, 2.5), 4),
                    round(clamp(fx, 0.0, 1.0), 4),
                    round(clamp(fy, 0.0, 1.0), 4),
                )
                for (t, z, fx, fy) in kfs
            ],
        }
        self.cut_segments.append(seg)
        return seg


def normalize_keyframes(keyframes: Sequence[Keyframe], min_dt: float = 0.04) -> List[Keyframe]:
    """Sort, clamp, and deduplicate keyframes, ensuring clean t=0 anchor."""
    if not keyframes:
        return [(0.0, 1.0, 0.5, 0.5)]
    cleaned: List[Keyframe] = []
    for t, z, fx, fy in sorted(keyframes, key=lambda item: float(item[0])):
        kf: Keyframe = (
            max(0.0, float(t)),
            clamp(z, 1.0, 2.5),
            clamp(fx, 0.0, 1.0),
            clamp(fy, 0.0, 1.0),
        )
        if cleaned and abs(kf[0] - cleaned[-1][0]) < min_dt:
            cleaned[-1] = kf
        else:
            cleaned.append(kf)
    if cleaned[0][0] > 0.001:
        cleaned.insert(0, (0.0, cleaned[0][1], cleaned[0][2], cleaned[0][3]))
    return cleaned


def stabilize_camera_keyframes(
    keyframes: Sequence[Keyframe],
    zoom_eps: float = 0.025,
    pos_eps: float = 0.02,
    min_hold_s: float = 0.5,
) -> List[Keyframe]:
    """
    Anti-flicker keyframe stabilizer: snaps tiny imperceptible camera micro-drifts
    during steady focus holds (e.g. zoom 1.44 -> 1.46 or fy 0.62 -> 0.64 across
    a reading hold) to constant coordinates so fine dot-grid UIs and 1px borders
    never creep or shimmer while holding still. Genuine transitions are untouched.
    """
    kfs = normalize_keyframes(keyframes)
    if len(kfs) <= 1:
        return kfs
    out: List[Keyframe] = [kfs[0]]
    for t, z, fx, fy in kfs[1:]:
        pt, pz, pfx, pfy = out[-1]
        dt = t - pt
        dz = abs(z - pz)
        dfx = abs(fx - pfx)
        dfy = abs(fy - pfy)
        if (
            dt >= min_hold_s
            and (dz > 0 or dfx > 0 or dfy > 0)
            and dz <= zoom_eps
            and dfx <= pos_eps
            and dfy <= pos_eps
        ):
            out.append((t, pz, pfx, pfy))
        else:
            out.append((t, z, fx, fy))
    return out


def eval_camera_curve(keyframes: Sequence[Keyframe], t: float) -> Tuple[float, float, float]:
    """Evaluate C2 cosine-eased Screen Studio camera curve C(t) = (zoom, fx, fy)."""
    kfs = normalize_keyframes(keyframes)
    if t <= kfs[0][0]:
        _, z, fx, fy = kfs[0]
        return (z, fx, fy)
    for i in range(len(kfs) - 1):
        t0, z0, x0, y0 = kfs[i]
        t1, z1, x1, y1 = kfs[i + 1]
        if t <= t1:
            if t1 <= t0 + 1e-6:
                return (z1, x1, y1)
            u = clamp((t - t0) / (t1 - t0), 0.0, 1.0)
            s = 0.5 - 0.5 * math.cos(math.pi * u)
            return (
                z0 + (z1 - z0) * s,
                x0 + (x1 - x0) * s,
                y0 + (y1 - y0) * s,
            )
    _, z, fx, fy = kfs[-1]
    return (z, fx, fy)


def build_ffmpeg_piecewise_expr(
    keyframes: Sequence[Keyframe],
    val_index: int,
    fps: int = 30,
) -> str:
    """Compile piecewise cosine-eased keyframes into an FFmpeg expression over frame index `in`."""
    kfs = normalize_keyframes(keyframes)
    if len(kfs) == 1:
        return f"{kfs[0][val_index]:.5f}"

    expr = f"{kfs[-1][val_index]:.5f}"
    for i in range(len(kfs) - 2, -1, -1):
        t0 = kfs[i][0]
        t1 = kfs[i + 1][0]
        v0 = kfs[i][val_index]
        v1 = kfs[i + 1][val_index]
        dt = max(0.001, t1 - t0)
        if abs(v1 - v0) < 1e-5:
            seg = f"{v0:.5f}"
        else:
            seg = f"({v0:.5f}+({v1 - v0:.5f})*(0.5-0.5*cos(PI*((in/{fps})-{t0:.4f})/{dt:.4f})))"
        expr = f"if(lt(in/{fps},{t1:.4f}),{seg},{expr})"
    return expr


def build_perspective_corner_exprs(
    keyframes: Sequence[Keyframe],
    canvas_w: int,
    canvas_h: int,
    fps: int = 30,
) -> Tuple[str, str, str, str]:
    """
    Compile camera keyframes (t, zoom, fx, fy) into 4 exact floating-point
    source-corner curves (xL, yT, xR, yB) for FFmpeg `perspective` (cubic,
    per-frame). Interpolating the clamped crop-box corners preserves exact
    aspect ratio and bounds at every frame while avoiding `zoompan`'s integer
    crop truncation and bilinear shimmer.
    """
    kfs = normalize_keyframes(keyframes)
    w_f, h_f = float(canvas_w), float(canvas_h)
    corner_kfs: List[Tuple[float, float, float, float, float]] = []
    for t, z, fx, fy in kfs:
        cw = w_f / z
        ch = h_f / z
        xl = clamp(fx * w_f - cw / 2.0, 0.0, w_f - cw)
        yt = clamp(fy * h_f - ch / 2.0, 0.0, h_f - ch)
        corner_kfs.append((t, xl, yt, xl + cw, yt + ch))

    def compile_channel(ch_idx: int) -> str:
        if len(corner_kfs) == 1:
            return f"{corner_kfs[0][ch_idx]:.5f}"
        expr = f"{corner_kfs[-1][ch_idx]:.5f}"
        for i in range(len(corner_kfs) - 2, -1, -1):
            t0 = corner_kfs[i][0]
            t1 = corner_kfs[i + 1][0]
            v0 = corner_kfs[i][ch_idx]
            v1 = corner_kfs[i + 1][ch_idx]
            dt = max(0.001, t1 - t0)
            if abs(v1 - v0) < 1e-4:
                seg = f"{v0:.5f}"
            else:
                seg = f"({v0:.5f}+({v1 - v0:.5f})*(0.5-0.5*cos(PI*((in/{fps})-{t0:.4f})/{dt:.4f})))"
            expr = f"if(lt(in/{fps},{t1:.4f}),{seg},{expr})"
        return expr

    return (
        compile_channel(1),
        compile_channel(2),
        compile_channel(3),
        compile_channel(4),
    )


def ffprobe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


def ffprobe_video_meta(path: Path) -> Dict[str, Any]:
    raw = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,width,height,pix_fmt,avg_frame_rate:format=duration,size",
            "-of",
            "json",
            str(path),
        ],
        text=True,
    )
    parsed = json.loads(raw)
    stream = (parsed.get("streams") or [{}])[0]
    fmt = parsed.get("format") or {}
    return {
        "codec": stream.get("codec_name"),
        "width": stream.get("width"),
        "height": stream.get("height"),
        "pix_fmt": stream.get("pix_fmt"),
        "avg_frame_rate": stream.get("avg_frame_rate"),
        "duration_s": round(float(fmt.get("duration", 0.0)), 3),
        "bytes": int(fmt.get("size", 0)),
    }


def _xml_escape(text: str) -> str:
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def map_samples_to_cut_timeline(
    samples: List[Dict[str, Any]],
    beat_time_map: List[Tuple[float, float, float, float, float]],
    pts_drift: float,
    cut_dur: float,
) -> None:
    """
    Map sample timestamps onto exact final cut timeline (`t_cut`).
    beat_time_map entries: (raw_s, raw_e, cut_s, actual_seg_dur, speed).
    """
    if not samples:
        return
    if not beat_time_map:
        for s in samples:
            s["t_cut"] = round(clamp(float(s.get("t", 0.0)), 0.0, cut_dur), 3)
        return

    for idx, s in enumerate(samples):
        if "t_raw" in s and s["t_raw"] is not None:
            raw_pts = float(s["t_raw"]) - pts_drift
            mapped: Optional[float] = None
            for rs, re, cut_s, actual_dur, _spd in beat_time_map:
                if rs - 0.05 <= raw_pts <= re + 0.05:
                    frac = clamp((raw_pts - rs) / max(0.001, re - rs), 0.0, 1.0)
                    mapped = cut_s + frac * actual_dur
                    break
            if mapped is None:
                if raw_pts < beat_time_map[0][0]:
                    mapped = 0.0
                elif raw_pts > beat_time_map[-1][1]:
                    mapped = cut_dur
                else:
                    # Sample fell in a trimmed gap between beats: snap to boundary
                    for b_i in range(len(beat_time_map) - 1):
                        if beat_time_map[b_i][1] < raw_pts < beat_time_map[b_i + 1][0]:
                            mapped = beat_time_map[b_i + 1][2]
                            break
            s["t_cut"] = round(clamp(mapped if mapped is not None else cut_dur, 0.0, cut_dur), 3)
        elif idx < len(beat_time_map):
            rs, re, cut_s, actual_dur, _spd = beat_time_map[idx]
            s["t_cut"] = round(cut_s + actual_dur, 3) if idx > 0 else round(cut_s, 3)
        else:
            s["t_cut"] = round(cut_dur, 3)


def render_ft_and_camera_svg(
    samples: Sequence[Dict[str, Any]],
    camera_kfs: Sequence[Keyframe],
    cut_duration: float,
    predicates: Dict[str, bool],
    out_svg: Path,
    title: str = "Screen Studio f(t) Verification Trajectory & Zoom Curve z(t)",
    theme_name: str = "warm_editorial",
) -> None:
    theme = THEMES.get(theme_name, THEMES["warm_editorial"])
    width, height = 1120, 440
    pad_l, pad_r, pad_t, pad_b = 68, 68, 52, 60
    plot_w = width - pad_l - pad_r
    plot_h = height - pad_t - pad_b
    max_t = max(float(cut_duration), 1.0)

    max_zoom = max((kf[1] for kf in camera_kfs), default=1.65)
    zoom_span = max(0.65, round(max_zoom - 1.0 + 0.05, 2))

    def px(tv: float) -> float:
        return pad_l + (clamp(tv, 0.0, max_t) / max_t) * plot_w

    def py(yv: float) -> float:
        return pad_t + (1.0 - clamp(yv, 0.0, 1.0)) * plot_h

    ordered_samples = sorted(samples, key=lambda s: float(s.get("t_cut", s.get("t", 0.0))))
    f_pts = " ".join(
        f"{px(float(s.get('t_cut', s.get('t', 0.0)))):.1f},{py(float(s.get('f_t', 0.0))):.1f}"
        for s in ordered_samples
    )
    f_area = (
        f"{px(float(ordered_samples[0].get('t_cut', 0.0))):.1f},{py(0):.1f} "
        f"{f_pts} "
        f"{px(float(ordered_samples[-1].get('t_cut', max_t))):.1f},{py(0):.1f}"
        if ordered_samples
        else ""
    )

    z_samples = []
    for i in range(121):
        tv = (i / 120.0) * max_t
        z, _, _ = eval_camera_curve(camera_kfs, tv)
        z_norm = (z - 1.0) / zoom_span
        z_samples.append(f"{px(tv):.1f},{py(z_norm):.1f}")
    z_pts = " ".join(z_samples)

    seen: List[Dict[str, Any]] = []
    for s in ordered_samples:
        if not seen or seen[-1].get("phase") != s.get("phase"):
            seen.append(s)

    phase_lines = []
    for idx, item in enumerate(seen):
        x = px(float(item.get("t_cut", item.get("t", 0.0))))
        y_label = pad_t + 14 + (idx % 2) * 14
        phase_lines.append(
            f'<line x1="{x:.1f}" y1="{pad_t}" x2="{x:.1f}" y2="{pad_t + plot_h}" '
            f'stroke="{theme["svg_phase"]}" stroke-dasharray="4 4" stroke-width="1"/>'
            f'<text x="{x + 4:.1f}" y="{y_label}" fill="{theme["svg_muted"]}" '
            f'font-size="11" font-family="sans-serif">{_xml_escape(item.get("phase", ""))}</text>'
        )

    y_ticks = []
    for v in (0.0, 0.25, 0.5, 0.75, 1.0):
        y = py(v)
        z_tick = 1.0 + v * zoom_span
        y_ticks.append(
            f'<line x1="{pad_l}" y1="{y:.1f}" x2="{pad_l + plot_w}" y2="{y:.1f}" '
            f'stroke="{theme["svg_grid"]}" stroke-width="1"/>'
            f'<text x="{pad_l - 10}" y="{y + 4:.1f}" text-anchor="end" fill="{theme["svg_ft"]}" '
            f'font-size="12" font-family="sans-serif">{v:.2f}</text>'
            f'<text x="{pad_l + plot_w + 10}" y="{y + 4:.1f}" text-anchor="start" fill="{theme["svg_zoom"]}" '
            f'font-size="12" font-family="sans-serif">{z_tick:.2f}x</text>'
        )

    all_pass = bool(predicates) and all(predicates.values())
    status_color = theme["svg_ft"] if all_pass else theme["svg_zoom"]
    passed_cnt = sum(1 for v in predicates.values() if v)
    final_ft = float(ordered_samples[-1].get("f_t", 0.0)) if ordered_samples else 0.0
    status_label = "PASS" if all_pass else "CHECK"
    status = (
        f"{status_label} ({passed_cnt}/{len(predicates)} checks) · f(T) = {final_ft:.2f} · {cut_duration:.1f}s Cut"
        if ordered_samples
        else "NO SAMPLES"
    )

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <rect width="{width}" height="{height}" fill="{theme["svg_bg"]}" rx="16"/>
  <rect x="{pad_l}" y="{pad_t}" width="{plot_w}" height="{plot_h}" fill="{theme["svg_plot_bg"]}" stroke="{theme["svg_border"]}" rx="8"/>
  {''.join(y_ticks)}
  {''.join(phase_lines)}
  {f'<polygon points="{f_area}" fill="{theme["svg_ft"]}" fill-opacity="0.11"/>' if f_area else ''}
  <polyline points="{z_pts}" fill="none" stroke="{theme["svg_zoom"]}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
  {f'<polyline points="{f_pts}" fill="none" stroke="{theme["svg_ft"]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>' if f_pts else ''}
  <text x="{pad_l}" y="30" fill="{theme["svg_text"]}" font-size="15" font-weight="700" font-family="sans-serif">{_xml_escape(title)}</text>
  <text x="{width - pad_r}" y="30" text-anchor="end" fill="{status_color}" font-size="13.5" font-weight="600" font-family="sans-serif">{_xml_escape(status)}</text>
  <text x="{pad_l + plot_w / 2:.1f}" y="{height - 18}" text-anchor="middle" fill="{theme["svg_muted"]}" font-size="12" font-family="sans-serif">Final Cut Time t (s) · Green = f(t) user-journey progress (left) · Red = Screen Studio zoom z(t) (right)</text>
</svg>
"""
    out_svg.write_text(svg, encoding="utf-8")


def _run_ffmpeg(cmd: List[str]) -> None:
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        tail = "\n".join(proc.stderr.splitlines()[-25:])
        raise RuntimeError(f"FFmpeg command failed ({proc.returncode}):\n{tail}")


def _sample_window_frame_diffs(
    video_path: Path,
    start_s: float,
    num_frames: int = 12,
    sample_w: int = 320,
    sample_h: int = 200,
) -> List[float]:
    """Decode `num_frames` consecutive frames into memory and compute mean abs RGB diffs."""
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-ss",
            f"{max(0.0, float(start_s)):.3f}",
            "-i",
            str(video_path),
            "-frames:v",
            str(int(num_frames)),
            "-vf",
            f"scale={sample_w}:{sample_h}",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ]
    )
    frame_bytes = sample_w * sample_h * 3
    count = len(raw) // frame_bytes
    if count < 2:
        return []
    frames = [memoryview(raw)[i * frame_bytes : (i + 1) * frame_bytes] for i in range(count)]
    diffs: List[float] = []
    for i in range(1, count):
        prev_f = frames[i - 1]
        curr_f = frames[i]
        # Subsample every 3rd byte (stride 3) for fast, accurate channel-balanced diff
        total = 0
        samples = 0
        for idx in range(0, frame_bytes, 3):
            total += abs(curr_f[idx] - prev_f[idx])
            samples += 1
        diffs.append(round(total / max(1, samples), 3))
    return diffs


def verify_anti_flicker(
    mp4_path: Path,
    camera_kfs: Optional[Sequence[Keyframe]] = None,
    cut_raw_path: Optional[Path] = None,
    fps: int = 30,
    max_windows: int = 6,
) -> Dict[str, Any]:
    """
    Automated anti-flicker gate for rendered Screen Studio MP4 videos.
    Detects:
      1. Duplicate-frame / 5Hz frame-rate mismatch stutter during camera motion
         (e.g. a near-zero diff < 0.15 sandwiched between moving frames > 2.0).
      2. Integer-truncation pixel-snap shimmer / sudden jolts during steady camera holds
         (comparing against cut_raw_path when provided, or detecting isolated > 1.0
         spikes surrounded by < 0.08 static frames).
    """
    mp4_path = Path(mp4_path)
    dur = ffprobe_duration(mp4_path)
    meta = ffprobe_video_meta(mp4_path)

    motion_windows: List[Tuple[str, float]] = []
    hold_windows: List[Tuple[str, float]] = []

    if camera_kfs and len(camera_kfs) >= 2:
        kfs = normalize_keyframes(camera_kfs)
        for i in range(len(kfs) - 1):
            t0, z0, x0, y0 = kfs[i]
            t1, z1, x1, y1 = kfs[i + 1]
            span = t1 - t0
            if span < 0.45:
                continue
            moving = abs(z1 - z0) >= 0.05 or abs(x1 - x0) >= 0.04 or abs(y1 - y0) >= 0.04
            mid_start = clamp(t0 + max(0.12, span * 0.25), 0.0, max(0.0, dur - 0.5))
            if moving:
                motion_windows.append((f"motion@{mid_start:.2f}s", round(mid_start, 2)))
            elif span >= 0.85:
                hold_windows.append((f"hold@{mid_start:.2f}s", round(mid_start, 2)))

    half = max(1, max_windows // 2)
    selected: List[Tuple[str, str, float]] = []
    for label, ts in motion_windows[:half]:
        selected.append(("motion", label, ts))
    for label, ts in hold_windows[: max_windows - len(selected)]:
        selected.append(("hold", label, ts))

    if not selected and dur >= 1.0:
        for frac in (0.12, 0.45, 0.78):
            ts = round(clamp(dur * frac, 0.1, max(0.1, dur - 0.55)), 2)
            selected.append(("auto", f"probe@{ts:.2f}s", ts))

    stutter_drops = 0
    hold_shimmer_jolts = 0
    window_reports: List[Dict[str, Any]] = []

    for kind, label, ts in selected:
        diffs = _sample_window_frame_diffs(mp4_path, ts, num_frames=12)
        win_stutters = 0
        win_jolts = 0

        if kind in ("motion", "auto") and len(diffs) >= 3:
            for j in range(1, len(diffs) - 1):
                if diffs[j] < 0.15 and diffs[j - 1] > 2.0 and diffs[j + 1] > 2.0:
                    win_stutters += 1

        raw_diffs: Optional[List[float]] = None
        if kind == "hold" and len(diffs) >= 3:
            if cut_raw_path and Path(cut_raw_path).exists():
                raw_diffs = _sample_window_frame_diffs(Path(cut_raw_path), ts, num_frames=12)
                for d_out, d_raw in zip(diffs, raw_diffs):
                    if d_out - d_raw > 1.2 and d_out > 1.2:
                        win_jolts += 1
            else:
                for j in range(1, len(diffs) - 1):
                    if diffs[j] > 1.0 and diffs[j - 1] < 0.08 and diffs[j + 1] < 0.08:
                        win_jolts += 1

        stutter_drops += win_stutters
        hold_shimmer_jolts += win_jolts
        rep: Dict[str, Any] = {
            "kind": kind,
            "label": label,
            "start_s": ts,
            "diffs": diffs,
            "stutter_drops": win_stutters,
            "hold_shimmer_jolts": win_jolts,
        }
        if raw_diffs is not None:
            rep["raw_diffs"] = raw_diffs
        window_reports.append(rep)

    rate_parts = str(meta.get("avg_frame_rate") or "0/1").split("/")
    actual_fps = (
        float(rate_parts[0]) / float(rate_parts[1])
        if len(rate_parts) == 2 and float(rate_parts[1]) > 0
        else 0.0
    )
    cfr_ok = abs(actual_fps - float(fps)) <= 0.15 if fps > 0 else True
    passed = cfr_ok and stutter_drops == 0 and hold_shimmer_jolts == 0

    return {
        "passed": passed,
        "target_fps": int(fps),
        "actual_fps": round(actual_fps, 3),
        "cfr_ok": cfr_ok,
        "stutter_drops": stutter_drops,
        "hold_shimmer_jolts": hold_shimmer_jolts,
        "windows": window_reports,
    }


def process_recording(
    raw_video: Path,
    wall_close: float,
    cut_segments: Sequence[Dict[str, Any]],
    samples: List[Dict[str, Any]],
    predicates: Dict[str, bool],
    out_dir: Path,
    video_stem: str = "demo-screen-studio",
    title: str = "Screen Studio f(t) Verification Trajectory & Zoom Curve z(t)",
    fps: int = 30,
    canvas_size: Tuple[int, int] = (1440, 900),
    window_size: Tuple[int, int] = (1344, 840),
    corner_radius: int = 18,
    theme_name: str = "warm_editorial",
    poster_index: int = 1,
    pts_drift_override: Optional[float] = None,
    anti_flicker: bool = True,
    extra_summary: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Execute the complete post-production pipeline:
      Step A: Compensate Playwright WebM PTS drift, trim/speed-ramp beats, concat 30fps cut.
      Step B: Stabilize micro-drifts and render subpixel cubic `perspective` zoom-in/out +
              rounded bezel + shadow + progress bar with locked CFR timebases across all inputs.
      Step C: Run automated anti-flicker gate, extract 6-frame filmstrip, poster JPG,
              dual-axis f(t)/z(t) SVG, and trace JSON.
    """
    raw_video = Path(raw_video)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    work_dir = out_dir / "scratch" / f"{video_stem}-work"
    work_dir.mkdir(parents=True, exist_ok=True)

    if not raw_video.exists():
        raise FileNotFoundError(f"Raw video not found: {raw_video}")
    if not cut_segments:
        raise ValueError("cut_segments must contain at least one beat segment")

    theme = THEMES.get(theme_name, THEMES["warm_editorial"])
    canvas_w, canvas_h = int(canvas_size[0]), int(canvas_size[1])
    win_w, win_h = int(window_size[0]), int(window_size[1])
    pad_x = max(0, (canvas_w - win_w) // 2)
    pad_y = max(12, (canvas_h - win_h) // 2 - 6)
    bar_y = min(canvas_h - 10, pad_y + win_h + 16)
    pill_w = min(48, max(24, win_w // 36))
    pill_travel = max(1, win_w - pill_w)
    r = max(0, int(corner_radius))

    raw_dur = ffprobe_duration(raw_video)
    pts_drift = (
        float(pts_drift_override)
        if pts_drift_override is not None
        else max(0.0, float(wall_close) - raw_dur)
    )

    # Step A: Trim & normalize beats
    seg_files: List[Path] = []
    global_kfs: List[Keyframe] = []
    beat_time_map: List[Tuple[float, float, float, float, float]] = []
    cut_cursor = 0.0

    for idx, seg in enumerate(cut_segments):
        rs = clamp(float(seg["raw_start"]) - pts_drift, 0.0, max(0.0, raw_dur - 0.15))
        re = clamp(float(seg["raw_end"]) - pts_drift, rs + 0.15, raw_dur)
        spd = clamp(float(seg.get("speed", 1.0)), 0.25, 4.0)
        seg_id = str(seg.get("id", f"B{idx + 1}"))
        seg_out = work_dir / f"seg_{idx:02d}_{seg_id}.mp4"
        _run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(raw_video),
                "-vf",
                f"trim=start={rs:.3f}:end={re:.3f},setpts=(PTS-STARTPTS)/{spd:.4f},fps={fps}",
                "-an",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "14",
                "-pix_fmt",
                "yuv420p",
                str(seg_out),
            ]
        )
        actual_seg_dur = ffprobe_duration(seg_out)
        beat_time_map.append((rs, re, cut_cursor, actual_seg_dur, spd))
        raw_span = max(0.001, re - rs)
        local_kfs = seg.get("kfs") or [(0.0, 1.0, 0.5, 0.5), (raw_span, 1.0, 0.5, 0.5)]
        for rel_t, z, fx, fy in local_kfs:
            frac = clamp(float(rel_t) / raw_span, 0.0, 1.0)
            t_global = round(cut_cursor + frac * actual_seg_dur, 4)
            kf: Keyframe = (t_global, clamp(z, 1.0, 2.5), clamp(fx, 0.0, 1.0), clamp(fy, 0.0, 1.0))
            if global_kfs and abs(t_global - global_kfs[-1][0]) < 0.04:
                global_kfs[-1] = kf
            else:
                global_kfs.append(kf)
        cut_cursor += actual_seg_dur
        seg_files.append(seg_out)

    global_kfs = (
        stabilize_camera_keyframes(global_kfs)
        if anti_flicker
        else normalize_keyframes(global_kfs)
    )

    concat_list = work_dir / "concat.txt"
    concat_list.write_text(
        "\n".join(f"file '{f.resolve().as_posix()}'" for f in seg_files) + "\n",
        encoding="utf-8",
    )
    cut_raw_mp4 = work_dir / f"{video_stem}-cut-raw-{fps}fps.mp4"
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list),
            "-c",
            "copy",
            str(cut_raw_mp4),
        ]
    )
    cut_dur = ffprobe_duration(cut_raw_mp4)
    map_samples_to_cut_timeline(samples, beat_time_map, pts_drift, cut_dur)

    # Step B: Subpixel cubic Screen Studio zoom-in/out C(t) + rounded bezel + studio backdrop + progress bar
    xl_expr, yt_expr, xr_expr, yb_expr = build_perspective_corner_exprs(
        global_kfs, canvas_w, canvas_h, fps
    )

    studio_bg_png = work_dir / "studio_backdrop.png"
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c={theme['bg_hex']}:s={canvas_w}x{canvas_h}:d=1",
            "-vf",
            (
                "format=rgba,"
                f"geq=r='{theme['r_expr']}':g='{theme['g_expr']}':b='{theme['b_expr']}':a='255'"
            ),
            "-frames:v",
            "1",
            str(studio_bg_png),
        ]
    )

    mask_png = work_dir / "window_mask.png"
    mask_filter = (
        "format=gray,"
        f"geq=lum='if("
        f"lt(X,{r})*lt(Y,{r})*gt(hypot({r}-X,{r}-Y),{r})+"
        f"gt(X,W-{r})*lt(Y,{r})*gt(hypot(X-(W-{r}),{r}-Y),{r})+"
        f"lt(X,{r})*gt(Y,H-{r})*gt(hypot({r}-X,Y-(H-{r})),{r})+"
        f"gt(X,W-{r})*gt(Y,H-{r})*gt(hypot(X-(W-{r}),Y-(H-{r})),{r})"
        f",0,255)'"
        if r > 0
        else "format=gray"
    )
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c=white:s={win_w}x{win_h}:d=1",
            "-vf",
            mask_filter,
            "-frames:v",
            "1",
            str(mask_png),
        ]
    )

    backdrop_with_shadow = work_dir / "studio_backdrop_shadow.png"
    shadow_y = min(canvas_h - win_h, pad_y + 10)
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(studio_bg_png),
            "-i",
            str(mask_png),
            "-filter_complex",
            (
                f"[1:v]scale={win_w}:{win_h},format=gray[m];"
                f"color=c={theme['shadow_hex']}:s={win_w}x{win_h}:d=1,format=rgba[dark];"
                f"[dark][m]alphamerge,pad={canvas_w}:{canvas_h}:{pad_x}:{shadow_y}:color=0x00000000,"
                f"colorchannelmixer=aa={theme['shadow_alpha']},boxblur=18:2[sh];"
                "[0:v][sh]overlay=0:0:shortest=1"
            ),
            "-frames:v",
            "1",
            str(backdrop_with_shadow),
        ]
    )

    mp4_path = out_dir / f"{video_stem}.mp4"
    filter_complex = (
        f"[0:v]fps={fps},settb=1/{fps},setpts=N[bg];"
        f"[1:v]fps={fps},settb=1/{fps},setpts=N,"
        f"scale={canvas_w}:{canvas_h}:flags=lanczos,format=rgba,"
        f"perspective=x0='{xl_expr}':y0='{yt_expr}':x1='{xr_expr}':y1='{yt_expr}':"
        f"x2='{xl_expr}':y2='{yb_expr}':x3='{xr_expr}':y3='{yb_expr}':"
        f"interpolation=cubic:eval=frame:sense=source,"
        f"scale={win_w}:{win_h}:flags=lanczos[zoomed];"
        f"[2:v]fps={fps},format=gray,settb=1/{fps},setpts=N[winmask];"
        f"[zoomed][winmask]alphamerge[rounded];"
        f"color=c={theme['pill_hex']}:s={pill_w}x4:r={fps},settb=1/{fps},setpts=N[pill];"
        f"[bg][rounded]overlay={pad_x}:{pad_y}:shortest=1,"
        f"drawbox=x={pad_x}:y={bar_y}:w={win_w}:h=4:color={theme['track_hex']}:t=fill[base];"
        f"[base][pill]overlay=x='{pad_x}+{pill_travel}*min(1,t/{max(0.1, cut_dur):.4f})':y={bar_y}:shortest=1,"
        "format=yuv420p"
    )
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-framerate",
            str(fps),
            "-loop",
            "1",
            "-i",
            str(backdrop_with_shadow),
            "-i",
            str(cut_raw_mp4),
            "-framerate",
            str(fps),
            "-loop",
            "1",
            "-i",
            str(mask_png),
            "-filter_complex",
            filter_complex,
            "-t",
            f"{cut_dur:.3f}",
            "-r",
            str(fps),
            "-fps_mode",
            "cfr",
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(mp4_path),
        ]
    )

    video_meta = ffprobe_video_meta(mp4_path)
    final_dur = float(video_meta["duration_s"])

    anti_flicker_report: Optional[Dict[str, Any]] = None
    effective_predicates: Dict[str, bool] = dict(predicates)
    if anti_flicker:
        anti_flicker_report = verify_anti_flicker(
            mp4_path=mp4_path,
            camera_kfs=global_kfs,
            cut_raw_path=cut_raw_mp4,
            fps=fps,
        )
        effective_predicates.setdefault("anti_flicker_gate", bool(anti_flicker_report["passed"]))

    # Step C: Extract 6 verification frames, 3x2 filmstrip, poster, SVG curve, and trace JSON
    fractions = (0.04, 0.22, 0.42, 0.62, 0.78, 0.92)
    sample_times = [
        round(clamp(final_dur * f, 0.1, max(0.1, final_dur - 0.15)), 2)
        for f in fractions
    ]
    studio_frames: List[Path] = []
    for idx, ts in enumerate(sample_times):
        f_png = out_dir / f"{video_stem}-frame-{idx + 1}.png"
        _run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-ss",
                f"{ts:.2f}",
                "-i",
                str(mp4_path),
                "-frames:v",
                "1",
                str(f_png),
            ]
        )
        studio_frames.append(f_png)

    p_idx = int(clamp(poster_index, 0, len(sample_times) - 1))
    poster_jpg = out_dir / f"{video_stem}-poster.jpg"
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-ss",
            f"{sample_times[p_idx]:.2f}",
            "-i",
            str(mp4_path),
            "-frames:v",
            "1",
            "-q:v",
            "3",
            str(poster_jpg),
        ]
    )

    filmstrip_path = out_dir / f"{video_stem}-filmstrip.png"
    _run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            *[arg for f in studio_frames for arg in ("-i", str(f))],
            "-filter_complex",
            "xstack=inputs=6:layout=0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0,scale=1680:-1",
            str(filmstrip_path),
        ]
    )

    svg_path = out_dir / f"{video_stem}-ft-curve.svg"
    render_ft_and_camera_svg(
        samples=samples,
        camera_kfs=global_kfs,
        cut_duration=final_dur,
        predicates=effective_predicates,
        out_svg=svg_path,
        title=title,
        theme_name=theme_name,
    )

    summary: Dict[str, Any] = {
        "video_stem": video_stem,
        "raw_video": str(raw_video),
        "raw_duration_s": round(raw_dur, 2),
        "pts_drift_s": round(pts_drift, 3),
        "final_cut_duration_s": round(final_dur, 2),
        "cut_saved_s": round(max(0.0, raw_dur - final_dur), 2),
        "video_meta": video_meta,
        "anti_flicker": anti_flicker_report,
        "f_t_initial": samples[0]["f_t"] if samples else 0.0,
        "f_t_final": samples[-1]["f_t"] if samples else 0.0,
        "predicates": effective_predicates,
        "all_passed": bool(effective_predicates) and all(effective_predicates.values()),
        "camera_keyframes": [
            {"t": round(t, 2), "zoom": round(z, 2), "fx": round(fx, 3), "fy": round(fy, 3)}
            for (t, z, fx, fy) in global_kfs
        ],
        "artifacts": {
            "video_mp4": str(mp4_path),
            "poster_jpg": str(poster_jpg),
            "filmstrip_png": str(filmstrip_path),
            "ft_curve_svg": str(svg_path),
            "frames": [str(p) for p in studio_frames],
        },
        "samples": samples,
    }
    if extra_summary:
        summary.update(extra_summary)

    trace_path = out_dir / f"{video_stem}-ft-trace.json"
    trace_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    summary["artifacts"]["ft_trace_json"] = str(trace_path)
    return summary


def check_env() -> Dict[str, Any]:
    """Verify local Python, Playwright, FFmpeg, FFprobe, and anti-flicker `perspective` filter availability."""
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    perspective_ok = False
    if ffmpeg:
        try:
            out = subprocess.check_output(
                [ffmpeg, "-hide_banner", "-filters"],
                stderr=subprocess.DEVNULL,
                text=True,
            )
            perspective_ok = " perspective " in out
        except Exception:
            perspective_ok = False
    playwright_ok = False
    playwright_err = None
    try:
        import playwright  # noqa: F401

        playwright_ok = True
    except Exception as exc:
        playwright_err = str(exc)

    return {
        "python": sys.version.split()[0],
        "ffmpeg": ffmpeg,
        "ffprobe": ffprobe,
        "perspective_ok": perspective_ok,
        "playwright_ok": playwright_ok,
        "playwright_error": playwright_err,
        "ready": bool(ffmpeg and ffprobe and perspective_ok and playwright_ok),
    }


def _cmd_render(args: argparse.Namespace) -> int:
    plan_path = Path(args.plan)
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    summary = process_recording(
        raw_video=Path(plan["raw_video"]),
        wall_close=float(plan["wall_close"]),
        cut_segments=plan["cut_segments"],
        samples=plan.get("samples", []),
        predicates=plan.get("predicates", {}),
        out_dir=Path(plan["out_dir"]),
        video_stem=plan.get("video_stem", "demo-screen-studio"),
        title=plan.get("title", "Screen Studio f(t) Verification Trajectory & Zoom Curve z(t)"),
        fps=int(plan.get("fps", 30)),
        canvas_size=tuple(plan.get("canvas_size", [1440, 900])),
        window_size=tuple(plan.get("window_size", [1344, 840])),
        corner_radius=int(plan.get("corner_radius", 18)),
        theme_name=plan.get("theme", "warm_editorial"),
        poster_index=int(plan.get("poster_index", 1)),
        pts_drift_override=plan.get("pts_drift_override"),
        anti_flicker=bool(plan.get("anti_flicker", True)),
        extra_summary=plan.get("extra_summary"),
    )
    print(json.dumps({k: v for k, v in summary.items() if k != "samples"}, indent=2, ensure_ascii=False))
    return 0 if summary["all_passed"] else 1


def _cmd_check_flicker(args: argparse.Namespace) -> int:
    mp4_path = Path(args.video)
    camera_kfs: Optional[List[Keyframe]] = None
    if args.trace:
        trace = json.loads(Path(args.trace).read_text(encoding="utf-8"))
        raw_kfs = trace.get("camera_keyframes") or []
        if raw_kfs:
            camera_kfs = [
                (float(k["t"]), float(k["zoom"]), float(k["fx"]), float(k["fy"]))
                for k in raw_kfs
            ]
    cut_raw_path = Path(args.raw_cut) if args.raw_cut else None
    report = verify_anti_flicker(
        mp4_path=mp4_path,
        camera_kfs=camera_kfs,
        cut_raw_path=cut_raw_path,
        fps=int(args.fps),
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["passed"] else 1


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Screen Studio zoom-in/out renderer, raw cutter, anti-flicker gate, and f(t) verifier."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("check-env", help="Verify Python, Playwright, FFmpeg, FFprobe, and perspective filter.")

    render_p = sub.add_parser("render", help="Cut and render a raw recording from a JSON cut plan.")
    render_p.add_argument("--plan", required=True, help="Path to JSON cut plan.")

    flicker_p = sub.add_parser(
        "check-flicker",
        help="Run automated anti-flicker verification (5Hz stutter & hold shimmer) on a rendered MP4.",
    )
    flicker_p.add_argument("video", help="Path to rendered MP4 video.")
    flicker_p.add_argument("--trace", help="Optional <stem>-ft-trace.json to target exact motion & hold windows.")
    flicker_p.add_argument("--raw-cut", help="Optional cut-raw-30fps.mp4 baseline for hold-jolt diffing.")
    flicker_p.add_argument("--fps", type=int, default=30, help="Expected constant frame rate (default: 30).")

    args = parser.parse_args(argv)
    if args.command == "check-env":
        status = check_env()
        print(json.dumps(status, indent=2))
        return 0 if status["ready"] else 1
    if args.command == "render":
        return _cmd_render(args)
    if args.command == "check-flicker":
        return _cmd_check_flicker(args)
    return 2


if __name__ == "__main__":
    sys.exit(main())
