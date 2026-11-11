#!/usr/bin/env python3
"""Bounded signed Ubuntu acquisition for disposable Linux GitHub runners only."""
from __future__ import annotations

import fcntl
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

PACKAGES = (
    "pkg-config", "libwebkit2gtk-4.1-dev", "libgtk-3-dev",
    "libayatana-appindicator3-dev", "librsvg2-dev", "libasound2-dev", "patchelf",
)
TOTAL_SECONDS = 360
ATTEMPT_SECONDS = (120, 180)
CLEANUP_SECONDS = 5
HOSTS = {
    "azure.archive.ubuntu.com", "archive.ubuntu.com", "security.ubuntu.com",
}
EC2_ARCHIVE_SUFFIX = ".ec2.archive.ubuntu.com"
EC2_REGION = re.compile(r"[a-z]{2}(?:-[a-z]+)+-[1-9][0-9]*")
FATAL = re.compile(
    r"NO_PUBKEY|BADSIG|EXPKEYSIG|not signed|signature|Hash Sum mismatch|"
    r"401|403|404|Release file|Unable to locate package|has no installation candidate|"
    r"dpkg|Could not get lock|Unable to acquire|Permission denied|Malformed|"
    r"Conflicting values|Certificate verification failed|unauthenticated", re.I,
)
TRANSPORT = re.compile(
    r"Temporary failure resolving|Could not resolve|Could not connect|"
    r"Connection (?:failed|timed out|refused|reset)|Network is unreachable|"
    r"Timeout was reached|timed out|Error reading from server|[\s:]50[234]\s", re.I,
)


class SetupError(Exception):
    def __init__(self, category: str, detail: str = "unspecified"):
        self.category = category
        self.detail = detail
        super().__init__(category)


def ubuntu_host(host: str | None) -> bool:
    """Recognize the official namespace, not a registry of live AWS regions."""
    if host in HOSTS:
        return True
    if not host or len(host) > 253 or not host.endswith(EC2_ARCHIVE_SUFFIX):
        return False
    region = host[:-len(EC2_ARCHIVE_SUFFIX)]
    return len(region) <= 63 and EC2_REGION.fullmatch(region) is not None


def ubuntu_uri(uri: str) -> bool:
    parsed = urlsplit(uri)
    if not ubuntu_host(parsed.hostname):
        if parsed.hostname and parsed.hostname.endswith(".ubuntu.com"):
            # Only a bounded official-domain host token, never a raw URI,
            # credentials, query, path or arbitrary third-party input.
            host = parsed.hostname if re.fullmatch(r"[a-z0-9.-]{1,253}", parsed.hostname) else "invalid"
            raise SetupError("unsupported-source", "ubuntu-host-" + host)
        return False
    # urlsplit lowercases Unicode Kelvin sign to ASCII k in hostname; validate
    # the raw authority too so normalization cannot admit non-ASCII DNS labels.
    if (not parsed.netloc.isascii() or parsed.scheme not in ("http", "https")
            or parsed.username is not None or parsed.password is not None
            or parsed.port is not None or parsed.path.rstrip("/") != "/ubuntu"
            or parsed.query or parsed.fragment):
        raise SetupError("unsupported-source", "uri-shape")
    return True


def validate_suites(suites: list[str], codename: str) -> None:
    allowed = {codename + suffix for suffix in ("", "-updates", "-backports", "-security")}
    if not suites or not set(suites) <= allowed:
        raise SetupError("unsupported-suite")


def alternate_uri(uri: str, suite: str) -> str:
    host = "security.ubuntu.com" if suite.endswith("-security") else "archive.ubuntu.com"
    return f"{urlsplit(uri).scheme}://{host}/ubuntu/"


def runner_uri(uri: str, mirror_file: Path | None) -> str:
    """Resolve only the runner image's fixed local mirror manifest.

    Select its highest-priority official host explicitly so APT's mirror method
    cannot add invisible attempts beyond our one controlled fallback.
    """
    if not uri.startswith("mirror"):
        return uri
    if uri != "mirror+file:/etc/apt/apt-mirrors.txt" or mirror_file is None:
        raise SetupError("unsupported-source", "mirror-reference")
    if not mirror_file.is_file() or mirror_file.stat().st_size > 65536:
        raise SetupError("unsupported-source", "mirror-manifest-unavailable")
    entries = []
    for line in mirror_file.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = re.fullmatch(r"(https?://\S+)\s+priority:([1-9]\d*)\s*", line)
        if not match:
            raise SetupError("unsupported-source", "mirror-entry-format")
        if not ubuntu_uri(match[1]):
            raise SetupError("unsupported-source", "mirror-entry-host")
        entries.append((int(match[2]), match[1]))
    if not entries or len({priority for priority, _ in entries}) != len(entries):
        raise SetupError("unsupported-source", "mirror-priorities")
    return min(entries)[1]


def source_copies(path: Path, codename: str, fallback: bool, mirror_file: Path | None = None) -> str:
    """Copy exact Ubuntu hosts only; preserve raw signing fields and originals."""
    text = path.read_text()
    result = []
    if path.suffix == ".sources":
        for block in re.split(r"\n\s*\n", text.strip()):
            fields = {}
            for match in re.finditer(r"^([\w-]+):[^\n]*(?:\n[ \t]+[^\n]*)*", block, re.M):
                key = match[1].lower()
                if key in fields:
                    raise SetupError("unsupported-source", "duplicate-field")
                fields[key] = match
            if "uris" not in fields:
                if block and not all(line.startswith("#") for line in block.splitlines()):
                    raise SetupError("unsupported-source", "missing-uris")
                continue
            uris = [runner_uri(uri, mirror_file) for uri in fields["uris"][0].split(":", 1)[1].split()]
            recognized = [ubuntu_uri(uri) for uri in uris]
            if not any(recognized):
                continue
            if not all(recognized) or len(uris) != 1:
                raise SetupError("unsupported-source", "multiple-or-mixed-uris")
            if fields.get("enabled") and fields["enabled"][0].split(":", 1)[1].strip().lower() == "no":
                continue
            if ("types" not in fields or "suites" not in fields or "components" not in fields
                    or set(fields["types"][0].split(":", 1)[1].split()) - {"deb", "deb-src"}):
                raise SetupError("unsupported-source", "fields-or-types")
            if any(key in fields for key in ("trusted", "allow-insecure", "allow-weak", "allow-downgrade-to-insecure")):
                raise SetupError("unsafe-source")
            suites = fields["suites"][0].split(":", 1)[1].split()
            validate_suites(suites, codename)
            if not fallback:
                match = fields["uris"]
                result.append(block[:match.start()] + "URIs: " + uris[0] + block[match.end():])
                continue
            for suite in suites:
                rewritten = block
                replacements = [(fields["uris"], "URIs: " + alternate_uri(uris[0], suite)),
                                (fields["suites"], "Suites: " + suite)]
                for match, value in sorted(replacements, key=lambda pair: pair[0].start(), reverse=True):
                    rewritten = rewritten[:match.start()] + value + rewritten[match.end():]
                result.append(rewritten)
    else:
        for line in text.splitlines():
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            match = re.fullmatch(r"\s*(deb(?:-src)?)\s+(\[[^\]]*\]\s+)?(\S+)\s+(\S+)\s+(.+)", line)
            if not match:
                raise SetupError("unsupported-source", "classic-format")
            kind, options, uri, suite, components = match.groups()
            uri = runner_uri(uri, mirror_file)
            if not ubuntu_uri(uri):
                continue
            validate_suites([suite], codename)
            if re.search(r"(?:trusted|allow-insecure|allow-weak|allow-downgrade-to-insecure)\s*=", options or "", re.I):
                raise SetupError("unsafe-source")
            if fallback:
                uri = alternate_uri(uri, suite)
            result.append(f"{kind} {options or ''}{uri} {suite} {components}")
    return "\n\n".join(result) + "\n" if result else ""


class Installer:
    def __init__(self, source_root: Path, state_root: Path, codename: str,
                 total: float = TOTAL_SECONDS, attempts: tuple = ATTEMPT_SECONDS,
                 commands: tuple = ("/usr/bin/apt-get", "/usr/bin/dpkg", "/usr/bin/dpkg-query")):
        self.source_root, self.state_root, self.codename = source_root, state_root, codename
        self.started = time.monotonic()
        self.deadline = self.started + total
        self.total, self.attempts = total, attempts
        self.apt, self.dpkg, self.query = commands
        self.process = None

    def remaining(self) -> float:
        return self.deadline - time.monotonic() - CLEANUP_SECONDS

    def stop_child(self) -> None:
        if self.process is None:
            return
        process = self.process
        # Kill the owned session even if its leader exited before a child.
        try:
            os.killpg(process.pid, signal.SIGTERM)
            # Reap the leader before signalling remaining children. A poll can
            # race with TERM delivery; macOS reports EPERM for zombie-only groups.
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                pass
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=2)
        self.process = None

    def run(self, argv: list[str], until: float | None = None) -> str:
        remaining = self.remaining()
        budget = min(remaining, until - time.monotonic()) if until is not None else remaining
        if budget <= 0:
            raise SetupError("aggregate-deadline" if remaining <= 0 else "transport-timeout")
        with tempfile.TemporaryFile() as log:
            self.process = subprocess.Popen(argv, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                                            env={**os.environ, "LC_ALL": "C", "DEBIAN_FRONTEND": "noninteractive"})
            timed_out = False
            try:
                status = self.process.wait(timeout=budget)
            except subprocess.TimeoutExpired:
                timed_out, status = True, 124
            except BaseException:
                self.stop_child()
                raise
            self.stop_child()
            if log.tell() > 1024 * 1024:
                raise SetupError("diagnostic-overflow")
            log.seek(0)
            output = log.read().decode(errors="replace")
        if timed_out or status:
            # Fixed tokens only: retain useful failure provenance without raw
            # APT URLs/credentials/paths or changing the acceptance classifier.
            operation = next((name for flag, name in (
                ('--no-download', 'transaction'), ('--download-only', 'download'),
                ('update', 'update'), ('--audit', 'audit'), ('-W', 'verify'))
                if flag in argv), 'command')
            fatal = FATAL.search(output)
            marker = re.sub(r'[^a-z0-9]+', '-', fatal[0].lower()).strip('-') if fatal else 'none'
            embedded = bool(fatal and ((fatal.start() and output[fatal.start() - 1].isalnum())
                                      or (fatal.end() < len(output) and output[fatal.end()].isalnum())))
            detail = f'{operation}-marker-{marker}' + ('-embedded' if embedded else '')
            if marker == 'permission-denied':
                # Identify the failing layer, never echo the potentially secret
                # line itself. A network EACCES is not a scratch-mode diagnosis.
                line = output[output.rfind('\n', 0, fatal.start()) + 1:].split('\n', 1)[0]
                context = ('network' if re.search(r'\bconnect|\bsocket|\bnetwork', line, re.I) else
                           'file' if re.search(r'\bopen|\bwrite|\bcreate|\brename|\bmkdir', line, re.I) else 'unknown')
                owned = any(arg.split('=', 1)[1] in line for arg in argv
                            if arg.startswith('Dir::') and '=' in arg and arg.split('=', 1)[1] != '/dev/null')
                detail += f'-{context}-' + ('owned-scratch' if owned else 'unattributed')
            if timed_out:
                # A later stall must not turn an earlier trust/config error into fallback.
                if fatal:
                    raise SetupError('fatal-metadata-or-configuration', detail)
                raise SetupError('aggregate-deadline' if self.remaining() <= 0 else 'transport-timeout', detail)
            category = 'fatal-metadata-or-configuration' if fatal else (
                'transport' if TRANSPORT.search(output) else 'command-failure')
            raise SetupError(category, detail)
        if self.remaining() <= 0:
            raise SetupError("aggregate-deadline")
        return output

    def safe_package_state(self) -> None:
        # Probe POSIX locks used by APT/dpkg; never delete lock files.
        for relative in ("dpkg/lock-frontend", "dpkg/lock", "apt/lists/lock"):
            with (self.state_root / relative).open("a+") as lock:
                try:
                    fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError:
                    raise SetupError("unsafe-package-state")
        if self.run([self.dpkg, "--audit"]).strip():
            raise SetupError("unsafe-package-state")

    def acquire(self, root: Path, attempt: int) -> list[str]:
        parts = root / "sources.list.d"
        parts.mkdir()
        files = [self.source_root / "sources.list", *sorted((self.source_root / "sources.list.d").glob("*"))]
        count = 0
        for source in files:
            if not source.is_file() or (source.name != "sources.list" and source.suffix not in (".list", ".sources")):
                continue
            try:
                copy = source_copies(source, self.codename, fallback=attempt == 2,
                                     mirror_file=self.source_root / "apt-mirrors.txt")
            except SetupError as error:
                name = re.sub(r"[^a-zA-Z0-9_.-]", "_", source.name)[:80]
                print(f"dependency-setup source={name} category={error.category} detail={error.detail}", flush=True)
                raise
            if copy:
                (parts / source.name).write_text(copy)
                count += 1
                hosts = sorted(set(re.findall(r"https?://([^/\s]+)", copy)))
                print(f"dependency-setup attempt={attempt} hosts={','.join(hosts)}", flush=True)
        if not count:
            raise SetupError("unsupported-source")
        lists, archives = root / "lists", root / "archives"
        (lists / "partial").mkdir(parents=True)
        (archives / "partial").mkdir(parents=True)
        options = [
            "-o", "Dir::Etc::sourcelist=/dev/null", "-o", f"Dir::Etc::sourceparts={parts}",
            "-o", f"Dir::State::lists={lists}", "-o", f"Dir::Cache::archives={archives}",
            "-o", "Acquire::http::Timeout=30", "-o", "Acquire::https::Timeout=30",
            "-o", "Acquire::Retries=1", "-o", "APT::Update::Error-Mode=any",
            "-o", "Acquire::AllowInsecureRepositories=false",
            "-o", "Acquire::AllowDowngradeToInsecureRepositories=false",
            "-o", "APT::Get::AllowUnauthenticated=false", "-o", "DPkg::Lock::Timeout=0",
        ]
        until = time.monotonic() + self.attempts[attempt - 1]
        self.run([self.apt, *options, "update"], until)
        self.run([self.apt, *options, "install", "-y", "--no-install-recommends", "--download-only", *PACKAGES], until)
        return options

    def install(self) -> None:
        self.safe_package_state()
        with tempfile.TemporaryDirectory(prefix="pivan-ci-deps-") as temporary:
            root = Path(temporary)
            # Only copied public Ubuntu metadata/archives live here. Keep the
            # owner and no public write, but let APT's _apt sandbox traverse it.
            root.chmod(0o755)
            options = None
            for attempt in (1, 2):
                directory = root / str(attempt)
                directory.mkdir()
                try:
                    options = self.acquire(directory, attempt)
                    break
                except SetupError as error:
                    print(f"dependency-setup attempt={attempt} category={error.category} "
                          f"elapsed={time.monotonic() - self.started:.1f}s budget={self.total}s detail={error.detail}", flush=True)
                    if attempt == 2 or error.category not in ("transport", "transport-timeout"):
                        raise
                    self.safe_package_state()
            self.safe_package_state()
            # Mutation is never retried; all required archives must already exist.
            try:
                self.run([self.apt, *options, "install", "-y", "--no-install-recommends", "--no-download", *PACKAGES])
            except SetupError as error:
                raise SetupError("package-transaction-" + error.category)
            self.safe_package_state()
            for package in PACKAGES:
                if self.run([self.query, "-W", "-f=${db:Status-Status}", package]).strip() != "installed":
                    raise SetupError("package-verification")
        print(f"dependency-setup result=success attempts={attempt} "
              f"elapsed={time.monotonic() - self.started:.1f}s budget={self.total}s", flush=True)


def interrupted(signum, frame):
    raise SetupError("cancelled")


def main() -> int:
    if (sys.platform != "linux" or os.geteuid() != 0 or len(sys.argv) != 1
            or os.environ.get("CI") != "true" or os.environ.get("GITHUB_ACTIONS") != "true"):
        print("Dependency setup requires root in Linux GitHub Actions; no arguments.", file=sys.stderr)
        return 1
    for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, interrupted)
    try:
        release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
        if release.get("ID", "").strip('"') != "ubuntu":
            raise SetupError("unsupported-os")
        Installer(Path("/etc/apt"), Path("/var/lib"), release["VERSION_CODENAME"].strip('"')).install()
    except (SetupError, OSError, KeyError, ValueError) as error:
        category = error.category if isinstance(error, SetupError) else "configuration"
        detail = error.detail if isinstance(error, SetupError) else 'unspecified'
        print(f"dependency-setup result=failure category={category} detail={detail}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
