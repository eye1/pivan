#!/bin/bash
invocation=$1
shift
name=${invocation##*/}
{
  printf '%s\0' "$name" "$#" "$@" "$PROBE_PYTHON"
  for key in RUSTFLAGS RUSTC RUSTDOC RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER RUSTUP_TOOLCHAIN BASH_ENV PYTHONDONTWRITEBYTECODE ${!PIVAN_@}; do
    if declare -p "$key" >/dev/null 2>&1; then printf '%s=%s\0' "$key" "${!key}"; fi
  done
  printf '\0'
} >> "$PROBE_ROOT/commands.jsonl"
scenario=${SCENARIO:-}
case "$scenario:$name:$*" in
  *rust-format*:npm:'run -s format:rust') echo 'intentional rust-format failure' >&2; exit 41 ;;
  *backend-script*:python3:scripts/check-rust-backend-guardrails.py) echo 'intentional backend-script failure' >&2; exit 42 ;;
  *backend-unittest*:python3:'-m unittest scripts.tests.test_rust_backend_guardrails') echo 'intentional backend-unittest failure' >&2; exit 43 ;;
  *frontend-tests*:npm:test) echo 'intentional frontend-tests failure' >&2; exit 44 ;;
  *app-build*:npm:'fixture-app-build --bundles app') echo 'intentional app-build failure' >&2; exit 45 ;;
  *python-analysis*:python3:scripts/check_python_dead_code.py) echo 'intentional python-analysis failure' >&2; exit 46 ;;
  *adr-locations*:python3:scripts/check_adr_code_locations.py) echo 'intentional adr-locations failure' >&2; exit 47 ;;
  *python-lint*:python3:scripts/check_python_lint.py) echo 'intentional python-lint failure' >&2; exit 48 ;;
  *rust-clippy*:python3:scripts/check_rust_lint.py) echo 'intentional rust-clippy failure' >&2; exit 49 ;;
  *harness-layers*:python3:scripts/check_harness_layers.py) echo 'intentional harness-layer violation' >&2; exit 1 ;;
  *production-file-sizes*:python3:scripts/check_production_file_sizes.py) echo 'intentional production-file-sizes failure' >&2; exit 48 ;;
  *doc-budgets*:python3:scripts/check_doc_budgets.py) echo 'intentional documentation budget violation' >&2; exit 1 ;;
  *markdown-links*:python3:scripts/check_markdown_links.py) echo 'intentional Markdown link violation' >&2; exit 1 ;;
  *doc-test-inputs*:python3:scripts/check_doc_test_inputs.py) echo 'intentional doc test inputs violation' >&2; exit 1 ;;
esac
case "$name" in
  python3)
    if [[ $1 == -B && $2 == */cargo_worktree.py ]]; then
      exec "$PROBE_PYTHON" "$@"
    elif [[ $1 == scripts/local_full_ci_applicability.py ]]; then
      tier=final
      args=("$@")
      for ((i=0; i<${#args[@]}; i++)); do
        if [[ ${args[i]} == --tier ]]; then tier=${args[i+1]}; fi
      done
      if [[ -n ${PROBE_PATHS:-} ]]; then
        IFS='|' read -r -a paths <<< "$PROBE_PATHS"
        exec "$PROBE_PYTHON" scripts/local_full_ci_applicability.py --json --tier "$tier" "${paths[@]}"
      fi
      profile=${PROFILE:-rust}
      applicable=true
      if [[ $profile == none || $profile == exempt ]]; then applicable=false; fi
      printf '{"tier":"%s","profile":"%s","applicable":%s,"domains":["%s"],"release_notes_changed":false,"classification_failed":false,"scaffold_changed":false,"app_build_required":false,"reason":"fixture","stages":[],"files":["fixture"]}\n' "$tier" "$profile" "$applicable" "$profile"
    elif [[ $1 == -m && $2 == pytest ]]; then
      if [[ $3 == --version ]]; then
        case $scenario in missing-pytest|broken-pytest) echo 'pytest unavailable fixture' >&2; exit 1 ;; esac
        echo 'pytest fixture version'
      elif [[ $3 == --help ]]; then
        case $scenario in missing-xdist|broken-xdist) ;; *) echo '-n numprocesses, --numprocesses=numprocesses' ;; esac
      elif [[ $scenario == failing-pytest ]]; then
        echo 'genuine pytest fixture failure' >&2; exit 1
      fi
    elif [[ $1 == - ]]; then
      exec "$PROBE_PYTHON" "$@"
    fi
    ;;
  rustup)
    [[ $RUSTUP_AUTO_INSTALL == 0 && $1 == which && $2 == --toolchain ]] || exit 92
    component=${!#}
    if [[ $scenario == missing-toolchain || $scenario == missing-$component ]]; then
      echo 'toolchain/component is not installed (fixture diagnostic)' >&2; exit 1
    fi
    printf '%s/selected toolchain/%s\n' "$PROBE_ROOT" "$component"
    ;;
  rustc|rustdoc)
    if [[ $scenario == broken-$name ]]; then echo 'broken executable fixture' >&2; exit 1; fi
    nightly_flag=false
    for arg in "$@"; do if [[ $arg == -Z ]]; then nightly_flag=true; fi; done
    if $nightly_flag; then
      [[ $invocation == *'selected toolchain'* ]] || exit 93
    else
      release=1.98.0-nightly
      if [[ $scenario == stable-compiler ]]; then release=1.90.0; fi
      printf '%s %s (fixture 2026-06-06)\nrelease: %s\n' "$name" "$release" "$release"
    fi
    ;;
  cargo)
    for arg in "$@"; do [[ $arg != +* ]] || exit 94; done
    if [[ $1 == --version ]]; then
      if [[ $scenario == broken-cargo ]]; then echo 'selected cargo dispatch fixture failure' >&2; exit 1; fi
      echo 'cargo 1.98.0-nightly'
    elif [[ $1 == udeps && $2 == --version ]]; then
      case $scenario in
        missing-udeps) echo 'error: no such command: `udeps`' >&2; exit 1 ;;
        broken-udeps) echo 'udeps dynamic loader fixture failure' >&2; exit 1 ;;
        wrong-udeps-version) echo 'cargo-udeps 0.0.0'; exit 0 ;;
      esac
      . scripts/cargo-udeps-pins.sh
      printf 'cargo-udeps %s\n' "$PINNED_UDEPS_VERSION"
    elif [[ $1 == rustc || $1 == udeps ]]; then
      [[ $RUSTUP_AUTO_INSTALL == 0 && $RUSTC == "$PROBE_ROOT/selected toolchain/rustc" && $RUSTDOC == "$PROBE_ROOT/selected toolchain/rustdoc" ]] || exit 95
      compiler=("$RUSTC" -Z binary-dep-depinfo)
      for key in RUSTC_WORKSPACE_WRAPPER RUSTC_WRAPPER; do
        if [[ -n ${!key} ]]; then compiler=("${!key}" "${compiler[@]}"); fi
      done
      "${compiler[@]}" || exit $?
      if [[ $1 == udeps && $scenario == unused-dependency ]]; then echo 'unused dependency fixture failure' >&2; exit 1; fi
    fi
    ;;
  npm) if [[ -n ${STOP_AT_NPM:-} ]]; then exit 73; fi ;;
esac
exit 0
