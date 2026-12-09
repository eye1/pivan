#!/bin/bash
set -euo pipefail

REPOSITORY='eye1/pivan'
LATEST_RELEASE="https://api.github.com/repos/$REPOSITORY/releases/latest"
DOWNLOADS="https://github.com/$REPOSITORY/releases/download/"
FIRST_LAUNCH="https://github.com/$REPOSITORY/blob/main/SETUP.md#first-launch"

fail() {
  printf 'install: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  rm -rf -- "${work:?}"
}

refuse_while_running() {
  local status=0
  pgrep -x Pivan >/dev/null || status=$?
  case "$status" in
    0) fail 'Pivan is running; quit it, then run this command again' ;;
    1) ;;
    *) fail 'could not check whether Pivan is running; nothing was installed' ;;
  esac
}

check_prerequisites() {
  [ "$(uname -s)" = 'Darwin' ] || fail 'this installer is for macOS'
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = '1' ] ||
    fail 'an Apple Silicon Mac is required'
  command -v brew >/dev/null || [ -x /opt/homebrew/bin/brew ] ||
    fail 'Homebrew is required; install it from https://brew.sh first'
  refuse_while_running
}

select_download() {
  /usr/bin/perl -MJSON::PP -0777 -ne '
    BEGIN { $prefix = shift @ARGV; }
    $release = eval { decode_json($_) };
    die "install: invalid latest-release metadata\n"
      unless ref($release) eq "HASH" && ref($release->{assets}) eq "ARRAY";
    @packages = grep {
      ref($_) eq "HASH" && ($_->{name} // "") =~ /\AInstall\.Pivan_.*_aarch64\.pkg\z/s
    } @{$release->{assets}};
    die "install: expected exactly one Apple Silicon PKG in the latest release\n"
      unless @packages == 1;
    $name = $packages[0]->{name};
    die "install: unexpected PKG filename\n" unless $name =~ /\A[A-Za-z0-9._-]+\z/;
    $url = $packages[0]->{browser_download_url} // "";
    die "install: unexpected PKG URL; nothing was downloaded\n"
      unless $url =~ m{\A\Q$prefix\E([A-Za-z0-9._-]+)/\Q$name\E\z} && $1 ne "." && $1 ne "..";
    print "$url\n";
  ' "$DOWNLOADS" "$1"
}

verify_package() {
  local asset="$1" expected actual
  local sidecar="$work/$asset.sha256"
  if ! IFS=' ' read -r expected _ < "$sidecar" ||
    [[ ! "$expected" =~ ^[0-9a-f]{64}$ ]] ||
    ! cmp -s "$sidecar" <(printf '%s  %s\n' "$expected" "$asset"); then
    fail 'the published checksum is malformed; nothing was installed'
  fi
  actual="$(shasum -a 256 "$work/$asset")" ||
    fail 'could not hash the PKG; nothing was installed'
  [ "$expected" = "${actual%% *}" ] ||
    fail 'the PKG does not match its published checksum; nothing was installed'
}

main() {
  [ "$#" -eq 0 ] || fail 'this installer takes no arguments'
  export LC_ALL=C
  check_prerequisites

  work="$(mktemp -d "${TMPDIR:-/tmp}/pivan-install.XXXXXX")" || fail 'could not create a temporary directory'
  trap cleanup EXIT

  local url asset
  curl -q --proto '=https' -fsS -H 'Accept: application/vnd.github+json' -o "$work/latest.json" "$LATEST_RELEASE" ||
    fail 'could not read the latest release from GitHub'
  url="$(select_download "$work/latest.json")" || exit 1
  [ -n "$url" ] || fail 'invalid latest-release metadata'
  asset="${url##*/}"

  printf 'Downloading %s\n' "$asset"
  curl -q --proto '=https' --proto-redir '=https' -fL --progress-bar -o "$work/$asset" "$url" ||
    fail 'the PKG download failed; nothing was installed'
  curl -q --proto '=https' --proto-redir '=https' -fsSL -o "$work/$asset.sha256" "$url.sha256" ||
    fail 'could not download the published checksum; nothing was installed'
  verify_package "$asset"
  refuse_while_running

  printf 'Checksum verified. Installing %s to /Applications/Pivan.app, /Library/Pivan and /usr/local/bin/pivan-harness.\n' "$asset"
  sudo installer -pkg "$work/$asset" -target / </dev/null || fail 'the macOS installer did not complete successfully'
  printf 'To open Pivan, run: open /Applications/Pivan.app\nFirst launch: %s\n' "$FIRST_LAUNCH"
}

main "$@"
