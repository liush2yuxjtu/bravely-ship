#!/usr/bin/env python3
"""Deterministic CLI backing the /verify-gate skill.

Executes real verification commands, checks whether test files were edited in the same
working tree (anti-self-certification warning), and writes a machine-readable JSON receipt.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def is_test_path(path_str: str) -> bool:
    low = path_str.lower()
    return (
        "/tests/" in f"/{low}"
        or "/test/" in f"/{low}"
        or low.endswith("_test.py")
        or low.startswith("test_")
        or ".test." in low
        or ".spec." in low
    )


def get_git_state(cwd: str) -> dict[str, Any]:
    state: dict[str, Any] = {"is_git": False, "head": None, "changed_files": [], "tests_modified": []}
    head_proc = subprocess.run(
        ["git", "rev-parse", "--short", "HEAD"],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    if head_proc.returncode != 0:
        return state
    state["is_git"] = True
    state["head"] = head_proc.stdout.strip()
    st_proc = subprocess.run(
        ["git", "status", "--porcelain"],
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )
    changed: list[str] = []
    for line in st_proc.stdout.splitlines():
        if len(line) >= 4:
            p = line[3:].strip()
            if " -> " in p:
                p = p.split(" -> ", 1)[1]
            changed.append(p)
    state["changed_files"] = changed
    state["tests_modified"] = [f for f in changed if is_test_path(f)]
    return state


def run_one_check(cmd: str, cwd: str, timeout: int) -> dict[str, Any]:
    started = time.monotonic()
    try:
        proc = subprocess.run(
            cmd,
            shell=True,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        duration_ms = int((time.monotonic() - started) * 1000)
        combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
        digest = hashlib.sha256(combined.encode("utf-8", errors="replace")).hexdigest()[:16]
        return {
            "command": cmd,
            "exit_code": proc.returncode,
            "status": "PASS" if proc.returncode == 0 else "FAIL",
            "duration_ms": duration_ms,
            "output_sha256_16": digest,
            "stdout_tail": (proc.stdout or "")[-600:],
            "stderr_tail": (proc.stderr or "")[-600:],
        }
    except subprocess.TimeoutExpired:
        return {
            "command": cmd,
            "exit_code": 124,
            "status": "TIMEOUT",
            "duration_ms": timeout * 1000,
            "output_sha256_16": "",
            "stdout_tail": "",
            "stderr_tail": f"Timed out after {timeout}s",
        }


def main() -> int:
    p = argparse.ArgumentParser(description="Independent verification runner and evidence receipt emitter.")
    p.add_argument("--cmd", action="append", required=True, help="Verification command to execute (repeatable)")
    p.add_argument("--cwd", default=".", help="Working directory for commands")
    p.add_argument("--timeout", type=int, default=120, help="Per-command timeout seconds")
    p.add_argument("--out", default="verify-evidence.json", help="Path to write JSON evidence receipt")
    p.add_argument(
        "--fail-on-test-edit",
        action="store_true",
        help="Fail the gate if test files are modified alongside code without override",
    )
    args = p.parse_args()

    cwd = str(Path(args.cwd).resolve())
    git_state = get_git_state(cwd)
    checks = [run_one_check(c, cwd, args.timeout) for c in args.cmd]
    all_passed = all(c["status"] == "PASS" for c in checks)

    warnings: list[str] = []
    if git_state["tests_modified"]:
        warnings.append(
            "Test files were modified in the same working tree; confirm assertions were not weakened."
        )

    blocked_by_test_edit = bool(args.fail_on_test_edit and git_state["tests_modified"])
    overall = "PASS" if (all_passed and not blocked_by_test_edit) else "FAIL"

    receipt = {
        "schema_version": "1.0",
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "cwd": cwd,
        "overall_status": overall,
        "git": git_state,
        "warnings": warnings,
        "checks": checks,
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(receipt, ensure_ascii=False, indent=2))
    return 0 if overall == "PASS" else 2


if __name__ == "__main__":
    raise SystemExit(main())
