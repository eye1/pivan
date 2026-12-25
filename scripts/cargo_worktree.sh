# shellcheck shell=bash
pivan_cargo_admit() {
  local cargo_python="$1" cargo_root="$2"
  if ! "$cargo_python" -B "$cargo_root/scripts/cargo_worktree.py" inherited "$cargo_root" 2>/dev/null; then
    exec 9< "$cargo_root/src-tauri" || return $?
  fi
  "$cargo_python" -B "$cargo_root/scripts/cargo_worktree.py" acquire "$cargo_root"
}
