#!/bin/bash
# Fake installer Python effects; real identity/layout code still uses Python.
set -eu
python=$1
path=$2
shift 2
args=()
for argument in "$@"; do
  case "$argument" in -I|-B) ;; *) args+=("$argument") ;; esac
done
root=$FIXTURE_ROOT
printf '%s\0' "$path" "${args[@]}" >> "$root/operations"
binary_dir=${path%/*}
generation=${binary_dir%/*}
marker=$generation/healthy
requirements=$root/pivan-python-requirements.txt
scenario=${FAIL_STAGE:-}
case "${args[0]:-}" in
  -c)
    code=${args[1]}
    case "$code" in
      *'import os,'*) exec "$python" -I -B "${args[@]}" ;;
      *importlib.metadata*) if cmp -s "$marker" "$requirements"; then exit 0; else exit 1; fi ;;
      *) exit 0 ;;
    esac ;;
  --version)
    [ "${#args[@]}" -eq 1 ] || exit 34
    printf 'Python 3.12.14\n' ;;
  -m)
    case "${args[1]:-}" in
      venv)
        [ "$scenario" != venv ] || exit 31
        mkdir "${args[2]}/bin"
        cp -p "$path" "${args[2]}/bin/python3" ;;
      pip)
        case "$path" in *environments*) ;; *) exit 1 ;; esac
        for required in --isolated --no-deps --only-binary=:all:; do
          found=false
          for argument in "${args[@]}"; do [ "$argument" != "$required" ] || found=true; done
          [ "$found" = true ] || exit 1
        done
        [ "$scenario" != pip ] || exit 32
        if [ "$scenario" = interrupt ]; then kill -TERM "$PPID"; exit 35; fi
        cp "$requirements" "$marker"
        if [ "$scenario" = substitute ]; then
          environments=${generation%/*}
          mv "$environments" "${environments%/*}/retained-environments"
          ln -s "$root/outside" "$environments"
        fi ;;
      pytest)
        if [ -e "$marker" ] && [ "$scenario" != pytest ]; then exit 0; else exit 33; fi ;;
      *) exit 34 ;;
    esac ;;
  *) exit 34 ;;
esac
