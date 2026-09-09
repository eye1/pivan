#!/bin/bash
# Shared PKG/runtime path guard. Bash 3.2; no installed Python is needed to run it.
# Call only from the package script archive or a trusted source checkout.

pivan_layout_error() {
  printf 'Unsafe Pivan managed path: %s (%s)\n' "$1" "$2" >&2
  return 1
}

pivan_path_metadata() {
  if [ "$(/usr/bin/uname -s)" = Darwin ]; then
    /usr/bin/stat -f '%u %Lp' "$1"
  else
    /usr/bin/stat -c '%u %a' "$1"
  fi
}

pivan_check_node() {
  local path="$1" metadata owner mode
  [ ! -L "$path" ] || { pivan_layout_error "$path" 'symlink'; return 1; }
  metadata="$(pivan_path_metadata "$path")" || return 1
  owner="${metadata%% *}"
  mode="${metadata#* }"
  if [ "$owner" != 0 ] && [ "$owner" != "$EUID" ]; then
    pivan_layout_error "$path" "unexpected owner $owner"; return 1
  fi
  if [ "$((8#$mode & 0022))" -ne 0 ]; then
    # Only unprivileged disposable fixtures may traverse root-owned sticky temp
    # ancestors. The privileged production chain never permits writable parents.
    if [ "$EUID" -eq 0 ] || [ "$owner" != 0 ] || [ "$((8#$mode & 01000))" -eq 0 ]; then
      pivan_layout_error "$path" "group/world writable mode $mode"; return 1
    fi
  fi
  if [ "$(/usr/bin/uname -s)" = Darwin ] && /bin/ls -lde "$path" | /usr/bin/grep -Eq '^[[:space:]]*[0-9]+:.* allow '; then
    pivan_layout_error "$path" 'allow ACL requires explicit administrator review'; return 1
  fi
}

pivan_directory_chain() {
  local path="$1" create="${2:-no}" parent
  case "$path" in
    /*) ;;
    *) pivan_layout_error "$path" 'absolute path required'; return 1 ;;
  esac
  if [ "$path" != / ]; then
    case "/${path#/}/" in
      */../*|*/./*|*//*) pivan_layout_error "$path" 'non-canonical path'; return 1 ;;
    esac
  fi
  if [ "$path" != / ]; then
    parent="${path%/*}"
    pivan_directory_chain "${parent:-/}" "$create" || return 1
  fi
  if [ ! -e "$path" ] && [ ! -L "$path" ]; then
    [ "$create" = yes ] || { pivan_layout_error "$path" 'missing directory'; return 1; }
    # Parent was checked first and cannot be replaced by a less privileged user.
    (umask 022; /bin/mkdir -m 0755 "$path") || return 1
  fi
  pivan_check_node "$path" || return 1
  [ -d "$path" ] || { pivan_layout_error "$path" 'not a directory'; return 1; }
}

pivan_check_tree() {
  local root="$1" links="${2:-none}" unsafe path target
  [ -d "$root" ] || return 0
  # find is physical: never inspect or modify a symlink target. Batch metadata
  # selection avoids a subprocess per file in a real site-packages tree.
  unsafe="$(/usr/bin/find -P "$root" \( \( ! -user 0 ! -user "$EUID" \) -o \( ! -type l \( -perm -0020 -o -perm -0002 \) \) \) -print -quit)" || return 1
  [ -z "$unsafe" ] || { pivan_layout_error "$unsafe" 'unexpected owner or writable content'; return 1; }
  while IFS= read -r -d '' path; do
    target="$(/usr/bin/readlink "$path")" || return 1
    case "$links:$path" in
      python:"$root"/environments/env.*/bin/python|python:"$root"/environments/env.*/bin/python3|python:"$root"/environments/env.*/bin/python3.12)
        # venv's interpreter links retain the existing Homebrew base trust model.
        ;;
      python:"$root"/environments/env.*/lib64)
        [ "$target" = lib ] || { pivan_layout_error "$path" 'unexpected venv library link'; return 1; } ;;
      *) pivan_layout_error "$path" 'unexpected symlink'; return 1 ;;
    esac
  done < <(/usr/bin/find -P "$root" -type l -print0)
}

pivan_prepare_install_layout() {
  local root="$1" child
  pivan_directory_chain "$root" yes || return 1
  # Run before PKG payload extraction, not only in postinstall. Never recursively
  # repair ownership or follow pre-existing destinations while copying payloads.
  for child in harness prerequisites python git-tools; do
    if [ -e "$root/$child" ] || [ -L "$root/$child" ]; then
      pivan_directory_chain "$root/$child" || return 1
      if [ "$child" = python ]; then
        pivan_check_tree "$root/$child" python || return 1
      else
        pivan_check_tree "$root/$child" || return 1
      fi
    fi
  done
}
