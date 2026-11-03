# Sourced after selecting Python. fd 9 holds the lease for this shell and children.
# No background coordinator, mutable lock file or cache disposal is involved.
pivan_cargo_admit() {
  local cargo_python="$1" cargo_root="$2"
  if ! "$cargo_python" -B "$cargo_root/scripts/cargo_worktree.py" inherited "$cargo_root" 2>/dev/null; then
    exec 9< "$cargo_root/src-tauri" || return $?
  fi
  "$cargo_python" -B "$cargo_root/scripts/cargo_worktree.py" acquire "$cargo_root"
}
