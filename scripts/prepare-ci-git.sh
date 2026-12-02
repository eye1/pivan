#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
prefix="${1:?Usage: prepare-ci-git.sh ABSOLUTE_DISPOSABLE_PREFIX [GITHUB_PATH_FILE]}"
path_file="${2:-}"
case "$prefix" in /*) ;; *) echo 'CI Git prefix must be absolute' >&2; exit 2 ;; esac
policy=tools/pivan-harness/managed_tools.py
require_fresh_prefix() {
  [ ! -e "$prefix" ] && [ ! -L "$prefix" ] || {
    echo "CI Git destination already exists: $prefix; use a fresh disposable prefix" >&2; exit 1;
  }
  [ -d "${prefix%/*}" ] || { echo 'CI Git parent must already exist' >&2; exit 1; }
}
record_path() {
  local binary="$1" owned_build="${2:-no}" current
  python3 -I -B "$policy" probe git "$binary"
  [ -n "$path_file" ] || return 0
  current="$(command -v git || true)"
  [ "$current" != "$binary" ] || return 0
  if [ "$owned_build" != yes ]; then
    require_fresh_prefix
    mkdir "$prefix" "$prefix/bin"
    ln -s "$binary" "$prefix/bin/git"
  fi
  printf '%s\n' "$prefix/bin" >> "$path_file"
}
if selected="$(python3 -I -B "$policy" select git 2>/dev/null)"; then
  binary="$(printf '%s' "$selected" | python3 -c 'import json,sys; print(json.load(sys.stdin)["path"])')"
  record_path "$binary"
  exit 0
fi
version=2.55.0
checksum=457fdb04dc8728e007d4688695e6912e6f680727920f2a40bf11eacc17505357
[ "$(python3 -I -B "$policy" minimum git)" = "$version" ] || {
  echo 'Refresh the checksummed CI Git source for the updated runtime minimum.' >&2; exit 1;
}
require_fresh_prefix
scratch="$(mktemp -d "${prefix}.source.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
curl --fail --location --silent --show-error --max-time 120 \
  "https://mirrors.edge.kernel.org/pub/software/scm/git/git-$version.tar.xz" -o "$scratch/source.tar.xz"
python3 - "$scratch/source.tar.xz" "$checksum" <<'PY'
import hashlib, pathlib, sys
if hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest() != sys.argv[2]:
    raise SystemExit('CI Git source checksum mismatch')
PY
tar -xf "$scratch/source.tar.xz" -C "$scratch"
make -C "$scratch/git-$version" -j2 NO_GETTEXT=YesPlease NO_TCLTK=YesPlease \
  NO_CURL=YesPlease NO_OPENSSL=YesPlease prefix="$prefix" install
record_path "$prefix/bin/git" yes
