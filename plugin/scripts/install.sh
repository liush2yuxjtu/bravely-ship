#!/usr/bin/env bash
set -euo pipefail

# Install bravely-ship skills into Claude Code, Cursor, Codex, or a target repo's .agents/skills.
# Usage:
#   ./scripts/install.sh --target repo --dir /path/to/repo
#   ./scripts/install.sh --target claude
#   ./scripts/install.sh --target cursor
#   ./scripts/install.sh --target codex
#   ./scripts/install.sh --target all

PLUGIN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
SKILLS_SRC="${PLUGIN_ROOT}/skills"
SCRIPTS_SRC="${PLUGIN_ROOT}/scripts"

TARGET="repo"
REPO_DIR="$(pwd -P)"
MODE="copy"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target)
      TARGET="${2:-}"
      shift 2
      ;;
    --dir)
      REPO_DIR="${2:-}"
      shift 2
      ;;
    --symlink)
      MODE="symlink"
      shift
      ;;
    --copy)
      MODE="copy"
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--target repo|claude|cursor|codex|all] [--dir /path/to/repo] [--copy|--symlink]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

install_to_dir() {
  local dest_skills="$1"
  local dest_scripts="$2"
  mkdir -p "$dest_skills" "$dest_scripts"

  for skill_dir in "${SKILLS_SRC}"/*; do
    [[ -d "$skill_dir" ]] || continue
    local name
    name="$(basename "$skill_dir")"
    local target_path="${dest_skills}/${name}"
    rm -rf "$target_path"
    if [[ "$MODE" == "symlink" ]]; then
      ln -s "$skill_dir" "$target_path"
    else
      cp -R "$skill_dir" "$target_path"
    fi
  done

  for script_file in "${SCRIPTS_SRC}"/*.py; do
    [[ -f "$script_file" ]] || continue
    local sname
    sname="$(basename "$script_file")"
    local starget="${dest_scripts}/${sname}"
    rm -f "$starget"
    if [[ "$MODE" == "symlink" ]]; then
      ln -s "$script_file" "$starget"
    else
      cp "$script_file" "$starget"
      chmod +x "$starget"
    fi
  done

  echo "Installed bravely-ship skills -> ${dest_skills}"
  echo "Installed bravely-ship scripts -> ${dest_scripts}"
}

case "$TARGET" in
  repo)
    install_to_dir "${REPO_DIR}/.agents/skills" "${REPO_DIR}/.agents/bravely-ship/scripts"
    ;;
  claude)
    install_to_dir "${HOME}/.claude/skills" "${HOME}/.claude/bravely-ship/scripts"
    ;;
  cursor)
    install_to_dir "${HOME}/.cursor/skills" "${HOME}/.cursor/bravely-ship/scripts"
    ;;
  codex)
    install_to_dir "${HOME}/.codex/skills" "${HOME}/.codex/bravely-ship/scripts"
    ;;
  all)
    install_to_dir "${HOME}/.claude/skills" "${HOME}/.claude/bravely-ship/scripts"
    install_to_dir "${HOME}/.cursor/skills" "${HOME}/.cursor/bravely-ship/scripts"
    install_to_dir "${HOME}/.codex/skills" "${HOME}/.codex/bravely-ship/scripts"
    ;;
  *)
    echo "Unsupported target: ${TARGET} (expected repo|claude|cursor|codex|all)" >&2
    exit 1
    ;;
esac
