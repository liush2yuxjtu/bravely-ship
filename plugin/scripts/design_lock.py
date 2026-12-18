#!/usr/bin/env python3
"""Deterministic CLI backing the /design-lock skill.

Modes:
  --init   Scaffold a <=100-line DESIGN.md with curated tokens and explicit UI bans
  --scan   Extract existing CSS custom properties and hex colors from a project directory
  --audit  Verify UI files against DESIGN.md bans and line budget
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

DEFAULT_MAX_LINES = 100

DEFAULT_DESIGN_MD = """---
design_system: "warm-editorial"
max_lines: 100
banned_patterns:
  - "fonts.googleapis.com"
  - "cdn.tailwindcss.com"
  - "linear-gradient(135deg, #667eea"
  - "backdrop-filter: blur(24px)"
---

# DESIGN.md · UI Guardrail Contract

Keep this file under 100 lines. Backend and full-stack agents use these tokens and bans to ship UI directly without waiting on frontend merge queues.

## Color Tokens

- `--bg`: `#f6f3ec` (dark: `#141312`)
- `--surface`: `#fffdf9` (dark: `#1e1c1a`)
- `--ink`: `#24211c` (dark: `#f5f3ee`)
- `--muted`: `#6f685e` (dark: `#9e988f`)
- `--accent`: `#d96b43` (dark: `#e8835c`)
- `--ok`: `#1f7a5a` (dark: `#52c494`)
- `--line`: `rgba(36, 33, 28, 0.13)` (dark: `rgba(245, 243, 238, 0.12)`)

## Typography & Spacing

- System sans stack (`-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif`)
- Base body: `13px–15px`, line-height `1.5–1.6`
- Border radius: `10px–12px` for cards, `8px` for controls
- Grid gap: `12px–16px`

## Hard Bans

- No external Google Fonts or CDN CSS scripts in offline artifacts.
- No generic purple-blue AI slop gradients.
- No more than 1 primary accent color per view.
- Never hide core content behind stacked cards when a main-canvas + hideable sidebar fits.
"""

HEX_RE = re.compile(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b")
VAR_RE = re.compile(r"(--[a-zA-Z0-9_-]+)\s*:\s*([^;}{]+);")


def extract_banned_patterns(design_text: str) -> list[str]:
    patterns: list[str] = []
    in_frontmatter = False
    in_bans = False
    for idx, raw in enumerate(design_text.splitlines()):
        stripped = raw.strip()
        if idx == 0 and stripped == "---":
            in_frontmatter = True
            continue
        if in_frontmatter and stripped == "---":
            break
        if in_frontmatter:
            if stripped.startswith("banned_patterns:"):
                in_bans = True
                continue
            if in_bans and stripped.startswith("- "):
                val = stripped[2:].strip().strip('"').strip("'")
                if val:
                    patterns.append(val)
            elif in_bans and ":" in stripped:
                in_bans = False
    return patterns


def cmd_init(args: argparse.Namespace) -> int:
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(DEFAULT_DESIGN_MD, encoding="utf-8")
    lines = len(DEFAULT_DESIGN_MD.splitlines())
    res = {
        "mode": "init",
        "status": "PASS" if lines <= args.max_lines else "FAIL",
        "path": str(out_path.resolve()),
        "line_count": lines,
        "max_lines": args.max_lines,
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res["status"] == "PASS" else 2


def cmd_scan(args: argparse.Namespace) -> int:
    root = Path(args.dir)
    if not root.exists():
        print(json.dumps({"mode": "scan", "status": "FAIL", "error": f"Directory not found: {root}"}))
        return 1
    hex_counts: Counter[str] = Counter()
    css_vars: dict[str, str] = {}
    scanned = 0
    exts = {".css", ".scss", ".html", ".tsx", ".jsx", ".vue"}
    for p in root.rglob("*"):
        if not p.is_file() or p.suffix.lower() not in exts:
            continue
        if any(part in {"node_modules", ".git", "dist", "build"} for part in p.parts):
            continue
        scanned += 1
        try:
            content = p.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for h in HEX_RE.findall(content):
            hex_counts[h.lower()] += 1
        for k, v in VAR_RE.findall(content):
            if k not in css_vars:
                css_vars[k] = v.strip()

    res = {
        "mode": "scan",
        "status": "PASS",
        "dir": str(root.resolve()),
        "files_scanned": scanned,
        "top_hex_colors": [{"hex": k, "count": c} for k, c in hex_counts.most_common(12)],
        "css_variables_sample": dict(list(css_vars.items())[:20]),
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


def cmd_audit(args: argparse.Namespace) -> int:
    design_path = Path(args.design_file)
    if not design_path.exists():
        print(json.dumps({"mode": "audit", "status": "FAIL", "error": f"DESIGN.md not found: {design_path}"}))
        return 1
    design_text = design_path.read_text(encoding="utf-8")
    design_lines = len(design_text.splitlines())
    bans = extract_banned_patterns(design_text)

    targets: list[Path] = []
    if args.files:
        targets = [Path(f.strip()) for f in args.files.split(",") if f.strip()]
    elif args.dir:
        root = Path(args.dir)
        exts = {".css", ".scss", ".html", ".tsx", ".jsx", ".vue"}
        targets = [
            p
            for p in root.rglob("*")
            if p.is_file()
            and p.suffix.lower() in exts
            and not any(part in {"node_modules", ".git", "dist", "build"} for part in p.parts)
        ]

    violations: list[dict[str, Any]] = []
    for t in targets:
        if not t.exists():
            continue
        body = t.read_text(encoding="utf-8", errors="ignore")
        for pat in bans:
            if pat in body:
                violations.append({"file": str(t), "banned_pattern": pat})

    budget_ok = design_lines <= args.max_lines
    status = "PASS" if (budget_ok and not violations) else "FAIL"
    res = {
        "mode": "audit",
        "status": status,
        "design_file": str(design_path.resolve()),
        "design_line_count": design_lines,
        "max_lines": args.max_lines,
        "budget_ok": budget_ok,
        "banned_patterns_checked": bans,
        "files_audited": len(targets),
        "violations": violations,
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if status == "PASS" else 2


def main() -> int:
    p = argparse.ArgumentParser(description="DESIGN.md token scanner and UI ban auditor.")
    m = p.add_mutually_exclusive_group(required=True)
    m.add_argument("--init", action="store_true", help="Create a <=100-line DESIGN.md")
    m.add_argument("--scan", action="store_true", help="Scan CSS/HTML/TSX files for tokens")
    m.add_argument("--audit", action="store_true", help="Audit UI files against DESIGN.md bans")

    p.add_argument("--out", default="DESIGN.md", help="Output DESIGN.md path (for --init)")
    p.add_argument("--design-file", default="DESIGN.md", help="Path to DESIGN.md (for --audit)")
    p.add_argument("--dir", default=".", help="Directory to scan or audit")
    p.add_argument("--files", help="Comma-separated UI files to audit")
    p.add_argument("--max-lines", type=int, default=DEFAULT_MAX_LINES, help="Max allowed lines in DESIGN.md")

    args = p.parse_args()
    if args.init:
        return cmd_init(args)
    if args.scan:
        return cmd_scan(args)
    if args.audit:
        return cmd_audit(args)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
