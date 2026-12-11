from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from atomic_write import write_atomic

RESULT_VERSION = 1
DEFAULT_RULES_VERSION = "default-1"
RULES_PATH = ".pivan/change-size.json"
RULES_SCHEMA = 1
SCRIPT_SCHEMA = 1

CATEGORIES = (
    ("production", "Production code", True),
    ("test", "Tests", True),
    ("supporting", "Supporting / tooling", True),
    ("docs", "Docs", True),
    ("release-notes", "Release notes", True),
    ("shipped-guidance", "Shipped skills / prompts / scaffold", True),
    ("generated", "Lockfiles / generated", False),
)
CATEGORY_IDS = {row[0] for row in CATEGORIES}

MAX_RULES_BYTES = 256 * 1024
MAX_PATCH_BYTES = 64 * 1024 * 1024
MAX_FILES = 20000
MAX_RENAMES = 50
SCRIPT_TIMEOUT_SECONDS = 20
SCRIPT_OUTPUT_BYTES = 1024 * 1024
GIT_TIMEOUT_SECONDS = 120

LANGUAGES = {
    ".rs": "Rust", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".mjs": "JavaScript",
    ".cjs": "JavaScript", ".jsx": "JavaScript", ".py": "Python", ".sh": "Shell", ".bash": "Shell",
    ".zsh": "Shell", ".css": "CSS", ".html": "HTML", ".json": "JSON", ".yml": "YAML", ".yaml": "YAML",
    ".toml": "TOML", ".md": "Markdown", ".mdx": "Markdown", ".m": "Objective-C", ".swift": "Swift",
    ".lock": "Lockfile", ".plist": "XML", ".xml": "XML", ".svg": "SVG",
}
LANGUAGE_NAMES = {"Dockerfile": "Dockerfile", "Makefile": "Makefile"}

DEFAULT_RULES = (
    ("generated", ("package-lock.json", "**/package-lock.json", "**/Cargo.lock", "**/yarn.lock",
                   "**/pnpm-lock.yaml", "**/*.lock", "**/*.min.js", "**/*.min.css", "**/generated/**",
                   "**/*.generated.*", "**/dist/**", "src-tauri/gen/**", "src-tauri/bundled-node/**",
                   "src-tauri/bundled-pi-cli/**", "**/vendor/**")),
    ("release-notes", ("release-notes/**", "RELEASE_NOTES.md")),
    ("shipped-guidance", ("src-tauri/harness-skills/**", "src-tauri/harness-prompts/**",
                          "src-tauri/workspace-scaffold/**")),
    ("test", ("**/tests/**", "**/test/**", "**/__tests__/**", "**/test-fixtures/**", "**/test_*.py",
              "**/*_test.py", "**/conftest.py", "**/*.test.*", "**/*.spec.*", "**/tests.rs",
              "**/*_tests.rs")),
    ("docs", ("docs/**", "**/*.md", "**/*.mdx", "LICENSE")),
    ("production", ("src/**", "src-tauri/src/**", "src-tauri/crates/**", "tools/pivan-harness/runtime/**",
                    "tools/pivan-harness/*.py", "index.html")),
)

_glob_cache: dict[str, re.Pattern] = {}


class MeasureError(RuntimeError):
    pass


def glob_regex(pattern: str) -> re.Pattern:
    if pattern in _glob_cache:
        return _glob_cache[pattern]
    out, i = [], 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif pattern[i] == "*":
            out.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(pattern[i]))
            i += 1
    compiled = re.compile("".join(out) + r"\Z")
    _glob_cache[pattern] = compiled
    return compiled


def glob_match(pattern: str, path: str) -> bool:
    return glob_regex(pattern).match(path) is not None


def language_for(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    if name in LANGUAGE_NAMES:
        return LANGUAGE_NAMES[name]
    dot = name.rfind(".")
    return LANGUAGES.get(name[dot:].lower(), "other") if dot > 0 else "other"


def default_classify(path: str) -> tuple[str, str]:
    for category, globs in DEFAULT_RULES:
        if any(glob_match(glob, path) for glob in globs):
            return category, language_for(path)
    return "supporting", language_for(path)




EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"


def git_env(home: str, git_dir: str | None = None) -> dict[str, str]:
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": home, "LC_ALL": "C",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0", "GIT_ATTR_SOURCE": EMPTY_TREE}
    if git_dir:
        env["GIT_DIR"] = git_dir
    return env


GIT_CONFIG_OVERRIDES = ("core.autocrlf=false", "core.safecrlf=false", "core.quotepath=off",
                        "core.attributesFile=" + os.devnull, "diff.external=", "diff.noprefix=false",
                        "diff.mnemonicPrefix=false", "diff.algorithm=myers", "diff.renames=true",
                        "diff.renameLimit=2000", "diff.ignoreSubmodules=none", "diff.context=0",
                        "diff.interHunkContext=0", "diff.indentHeuristic=true")


def git_command(repo: Path, *args: str) -> list[str]:
    command = ["git", "-C", str(repo)]
    for override in GIT_CONFIG_OVERRIDES:
        command += ["-c", override]
    return command + list(args)


def run_git(repo: Path, args: list[str], env: dict[str, str], *, binary: bool = False, check: bool = True):
    try:
        result = subprocess.run(git_command(repo, *args), env=env, capture_output=True, check=False,
                                timeout=GIT_TIMEOUT_SECONDS, text=not binary)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise MeasureError(f"git {args[0]} unavailable or timed out: {exc}") from exc
    if check and result.returncode:
        detail = result.stderr if isinstance(result.stderr, str) else result.stderr.decode("utf-8", "replace")
        raise MeasureError(f"git {args[0]} failed: {detail.strip()[:300]}")
    return result


def resolve_commit(repo: Path, rev: str, env: dict[str, str]) -> str:
    return run_git(repo, ["rev-parse", "--verify", "--quiet", rev + "^{commit}"], env).stdout.strip()


def read_blob(repo: Path, treeish: str, path: str, env: dict[str, str], limit: int) -> bytes | None:
    spec = f"{treeish}:{path}"
    probe = run_git(repo, ["cat-file", "-e", spec], env, check=False)
    if probe.returncode:
        return None
    size = int(run_git(repo, ["cat-file", "-s", spec], env).stdout.strip())
    if size > limit:
        raise MeasureError(f"{path} exceeds {limit} bytes")
    return run_git(repo, ["cat-file", "blob", spec], env, binary=True).stdout




class Rules:
    def __init__(self, source: str, version: str, rules, exclude, script, fallback):
        self.source, self.version, self.rules = source, version, rules
        self.exclude, self.script, self.fallback = exclude, script, fallback
        self.overrides: dict[str, tuple[str, str]] = {}

    def classify(self, path: str) -> tuple[str, str]:
        if path in self.overrides:
            return self.overrides[path]
        if any(glob_match(glob, path) for glob in self.exclude):
            return "generated", language_for(path)
        for glob, category, language in self.rules:
            if glob_match(glob, path):
                return category, language or language_for(path)
        return default_classify(path)


def default_rules(fallback_reason: str | None = None) -> Rules:
    fallback = {"used": fallback_reason is not None, "reason": fallback_reason}
    return Rules("default", DEFAULT_RULES_VERSION, (), (), None, fallback)


def parse_rules_file(raw: bytes) -> tuple[list, list, str | None]:
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise MeasureError(f"rules file is not valid JSON: {exc}") from exc
    if not isinstance(data, dict) or data.get("schemaVersion") != RULES_SCHEMA:
        raise MeasureError("rules file schemaVersion is unknown")
    rules = []
    for item in data.get("rules", []):
        if (not isinstance(item, dict) or not isinstance(item.get("glob"), str)
                or item.get("category") not in CATEGORY_IDS
                or not isinstance(item.get("language", ""), str)):
            raise MeasureError("rules file has an invalid rule entry")
        rules.append((item["glob"], item["category"], item.get("language") or None))
    exclude = data.get("exclude", [])
    if not isinstance(exclude, list) or any(not isinstance(glob, str) for glob in exclude):
        raise MeasureError("rules file exclude must be a list of globs")
    script = data.get("script")
    if script is not None and (not isinstance(script, str) or script.startswith("/") or ".." in script.split("/")
                               or not script.endswith((".py", ".sh"))):
        raise MeasureError("rules file script must be a repo-relative .py or .sh path")
    return rules, exclude, script


def load_rules(repo: Path, head_tree: str, label: str, env: dict[str, str]) -> Rules:
    try:
        raw = read_blob(repo, head_tree, RULES_PATH, env, MAX_RULES_BYTES)
    except MeasureError as exc:
        return default_rules(str(exc))
    if raw is None:
        return default_rules()
    source, version = f"repo@{label}:{RULES_PATH}", f"{RULES_SCHEMA}"
    try:
        rules, exclude, script = parse_rules_file(raw)
    except MeasureError as exc:
        return default_rules(f"{RULES_PATH}: {exc}")
    return Rules(source, version, rules, exclude, script, {"used": False, "reason": None})


def run_rules_script(repo: Path, rules: Rules, base: str, head_tree: str, label: str, paths: list[str],
                     env: dict[str, str]) -> str | None:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-") as tmp:
        checkout = Path(tmp) / "tree"
        checkout.mkdir()
        try:
            archive = subprocess.run(git_command(repo, "archive", "--format=tar", head_tree), env=env,
                                     capture_output=True, timeout=GIT_TIMEOUT_SECONDS, check=False)
            if archive.returncode:
                return "rules script: could not extract the head tree"
            subprocess.run(["tar", "-x", "-C", str(checkout)], input=archive.stdout, check=True,
                           capture_output=True, timeout=GIT_TIMEOUT_SECONDS)
            script = checkout / rules.script
            if not script.is_file() or script.is_symlink():
                return "rules script: file missing or not a regular file"
            interpreter = [sys.executable, "-I"] if script.suffix == ".py" else ["/bin/bash"]
            command = interpreter + [str(script), base, label]
            sandbox = shutil.which("sandbox-exec")
            if sandbox:
                command = [sandbox, "-p", "(version 1)(allow default)(deny network*)"] + command
            clean = {"PATH": "/usr/bin:/bin", "HOME": tmp, "LC_ALL": "C"}
            done = subprocess.run(command, cwd=checkout, env=clean, capture_output=True,
                                  timeout=SCRIPT_TIMEOUT_SECONDS, check=False)
        except subprocess.TimeoutExpired:
            return "rules script: timed out"
        except (OSError, subprocess.SubprocessError) as exc:
            return f"rules script: could not run ({exc.__class__.__name__})"
    if done.returncode:
        return f"rules script: exited with status {done.returncode}"
    if len(done.stdout) > SCRIPT_OUTPUT_BYTES:
        return "rules script: output too large"
    try:
        data = json.loads(done.stdout.decode("utf-8"))
        if not isinstance(data, dict) or data.get("schemaVersion") != SCRIPT_SCHEMA:
            return "rules script: unknown output schemaVersion"
        known = set(paths)
        overrides = {}
        for item in data["files"]:
            if (not isinstance(item, dict) or not isinstance(item.get("path"), str)
                    or item.get("category") not in CATEGORY_IDS
                    or not isinstance(item.get("language", ""), str)):
                return "rules script: malformed file entry"
            if item["path"] in known:
                overrides[item["path"]] = (item["category"], item.get("language") or language_for(item["path"]))
    except (UnicodeDecodeError, ValueError, KeyError, TypeError):
        return "rules script: output is not valid JSON in the documented format"
    rules.overrides = overrides
    return None




def parse_raw(raw: bytes) -> list[dict]:
    parts = raw.split(b"\0")
    entries, i = [], 0
    while i < len(parts) and parts[i]:
        header = parts[i].decode("ascii", "replace").lstrip(":").split()
        old_mode, new_mode, status = header[0], header[1], header[4]
        kind = status[0]
        if kind in ("R", "C"):
            old, new = parts[i + 1].decode("utf-8", "replace"), parts[i + 2].decode("utf-8", "replace")
            i += 3
        else:
            old = new = parts[i + 1].decode("utf-8", "replace")
            i += 2
        entries.append({"kind": kind, "old": old, "path": new, "oldMode": old_mode, "newMode": new_mode})
    return entries


def read_patch(repo: Path, args: list[str], env: dict[str, str], files: list[dict], *, listed_all: bool) -> bool:
    proc = subprocess.Popen(git_command(repo, *args), env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)
    truncated, total, index, in_hunk = False, 0, -1, False
    try:
        for raw_line in proc.stdout:
            total += len(raw_line)
            if total > MAX_PATCH_BYTES:
                truncated = True
                break
            if raw_line.startswith(b"diff --git "):
                index += 1
                in_hunk = False
                continue
            if index < 0 or index >= len(files):
                continue
            current = files[index]
            if raw_line.startswith(b"Binary files ") or raw_line.startswith(b"GIT binary patch"):
                current["binary"] = True
            elif raw_line.startswith(b"@@"):
                in_hunk = True
            elif in_hunk and not current["binary"]:
                sign = raw_line[:1]
                if sign in (b"+", b"-"):
                    text = raw_line[1:].decode("utf-8", "replace")
                    chars = sum(1 for char in text if not char.isspace())
                    if sign == b"+":
                        current["linesAdded"] += 1
                        current["charsAdded"] += chars
                    else:
                        current["linesRemoved"] += 1
                        current["charsRemoved"] += chars
    finally:
        proc.stdout.close()
        if truncated:
            proc.kill()
        if proc.wait() not in (0, -9) and not truncated:
            raise MeasureError("git diff patch failed")
    if not truncated and listed_all and index + 1 != len(files):
        raise MeasureError("diff file list and patch disagree")
    return truncated


def empty_counts() -> dict:
    return {"files": 0, "linesAdded": 0, "linesRemoved": 0, "charsAdded": 0, "charsRemoved": 0}


def add_counts(total: dict, item: dict) -> None:
    total["files"] += 1
    for key in ("linesAdded", "linesRemoved", "charsAdded", "charsRemoved"):
        total[key] += item[key]


def aggregate(files: list[dict], truncated: bool, meta: dict) -> dict:
    by_category: dict[str, dict] = {}
    headline, everything = empty_counts(), empty_counts()
    renames = []
    for item in sorted(files, key=lambda row: row["path"]):
        bucket = by_category.setdefault(item["category"], {"counts": empty_counts(), "languages": {}})
        add_counts(bucket["counts"], item)
        add_counts(bucket["languages"].setdefault(item["language"], empty_counts()), item)
        add_counts(everything, item)
        if item["category"] != "generated":
            add_counts(headline, item)
        if item["kind"] == "R" and len(renames) < MAX_RENAMES:
            renames.append({"from": item["old"], "to": item["path"], "category": item["category"],
                            **{key: item[key] for key in ("linesAdded", "linesRemoved", "charsAdded", "charsRemoved")}})
    categories = []
    for identifier, label, counts_toward_headline in CATEGORIES:
        bucket = by_category.get(identifier)
        if bucket is None:
            continue
        categories.append({"id": identifier, "label": label, "headline": counts_toward_headline, **bucket["counts"],
                           "languages": [{"language": name, **counts}
                                         for name, counts in sorted(bucket["languages"].items())]})
    return {"schemaVersion": RESULT_VERSION, **meta, "truncated": truncated,
            "totals": {"headline": headline, "all": everything},
            "categories": categories, "renames": renames,
            "renameCount": sum(1 for item in files if item["kind"] == "R"),
            "binaryFiles": sum(1 for item in files if item["binary"])}


def measure_trees(repo: Path, base_commit: str, head_tree: str, head_commit: str | None, label: str,
                  env: dict[str, str], *, include_files: bool = False) -> dict:
    diff = ["--no-ext-diff", "--no-textconv", "--no-color", "-M", "-w"]
    raw = run_git(repo, ["diff", "--raw", "-z", *diff, base_commit, head_tree], env, binary=True).stdout
    entries = parse_raw(raw)
    total_entries = len(entries)
    truncated = total_entries > MAX_FILES
    entries = entries[:MAX_FILES]
    rules = load_rules(repo, head_tree, label, env)
    if rules.script and not rules.fallback["used"]:
        reason = run_rules_script(repo, rules, base_commit, head_tree, label, [e["path"] for e in entries], env)
        if reason:
            rules = default_rules(reason)
    files = []
    for entry in entries:
        submodule = "160000" in (entry["oldMode"], entry["newMode"])
        category, language = rules.classify(entry["old"] if entry["kind"] == "D" else entry["path"])
        files.append({**entry, "category": category, "language": language, "binary": submodule,
                      "linesAdded": 0, "linesRemoved": 0, "charsAdded": 0, "charsRemoved": 0})
    if files and read_patch(repo, ["diff", "-U0", *diff, base_commit, head_tree], env, files,
                            listed_all=len(entries) == total_entries):
        truncated = True
    meta = {"baseCommit": base_commit, "mergeCommit": head_commit, "rulesSource": rules.source,
            "rulesVersion": rules.version, "fallback": rules.fallback}
    result = aggregate(files, truncated, meta)
    if include_files:
        result["files"] = files
    return result


def isolated_git_dir(root: str, *object_dirs: Path) -> str:
    git_dir = Path(root) / "iso.git"
    subprocess.run(["git", "init", "-q", "--bare", str(git_dir)], check=True, capture_output=True,
                   env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": root,
                        "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}, timeout=GIT_TIMEOUT_SECONDS)
    (git_dir / "objects" / "info").mkdir(parents=True, exist_ok=True)
    write_atomic(git_dir / "objects" / "info" / "alternates", "".join(f"{path}\n" for path in object_dirs))
    return str(git_dir)


def common_objects(repo: Path) -> Path:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        out = run_git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], git_env(home)).stdout.strip()
    return Path(out) / "objects"


def measure_commits(repo: Path, base: str, head: str, *, include_files: bool = False) -> dict:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        probe = git_env(home)
        base_commit, head_commit = resolve_commit(repo, base, probe), resolve_commit(repo, head, probe)
        env = git_env(home, isolated_git_dir(home, common_objects(repo)))
        return measure_trees(repo, base_commit, head_commit, head_commit, head_commit[:12], env,
                             include_files=include_files)


def measure_worktree(repo: Path, base_ref: str, *, include_files: bool = False) -> dict:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        probe = git_env(home)
        head = resolve_commit(repo, "HEAD", probe)
        base_commit = run_git(repo, ["merge-base", base_ref, head], probe).stdout.strip()
        objects = common_objects(repo)
        scratch_objects = Path(home) / "objects"
        scratch_objects.mkdir()
        build = {**probe, "GIT_INDEX_FILE": str(Path(home) / "index"),
                 "GIT_OBJECT_DIRECTORY": str(scratch_objects), "GIT_ALTERNATE_OBJECT_DIRECTORIES": str(objects)}
        run_git(repo, ["read-tree", head], build)
        run_git(repo, ["add", "-A"], build)
        tree = run_git(repo, ["write-tree"], build).stdout.strip()
        env = git_env(home, isolated_git_dir(home, objects, scratch_objects))
        return measure_trees(repo, base_commit, tree, None, "worktree", env, include_files=include_files)


COMMENT_MARKER = "<!-- pivan-change-size:v1 -->"


def signed(added: int, removed: int) -> str:
    return f"+{added:,} / −{removed:,}"


def compact_characters(count: int) -> str:
    if count < 1000:
        return str(count)
    whole, decimal = divmod((count + 50) // 100, 10)
    return f"{whole:,}.{decimal}k"


def format_character_delta(counts: dict, total: dict | None = None) -> str:
    added, removed = counts["charsAdded"], counts["charsRemoved"]
    delta = f"+{compact_characters(added)} / −{compact_characters(removed)}"
    if total is None:
        return delta
    total_characters = total["charsAdded"] + total["charsRemoved"]
    if not total_characters:
        return f"{delta} · —"
    characters = added + removed
    share = (200 * characters + total_characters) // (2 * total_characters)
    return f"{delta} · {'<1%' if characters and not share else f'{share}%'}"


def render_markdown(record: dict) -> str:
    rows = ["| Category | Files | Lines | Characters |", "| --- | ---: | ---: | ---: |"]
    total = record["totals"]["headline"]

    def row(label, counts, *, headline=True, bold=False):
        cells = [label, f"{counts['files']:,}", signed(counts["linesAdded"], counts["linesRemoved"]),
                 format_character_delta(counts, total if headline else None)]
        rows.append("| " + " | ".join(f"**{cell}**" if bold else cell for cell in cells) + " |")

    for category in record["categories"]:
        headline = category["headline"]
        suffix = "" if headline else " (excluded from total)"
        row(category["label"] + suffix, category, headline=headline)
        if len(category["languages"]) > 1 or category["languages"][0]["language"] != "other":
            for language in category["languages"]:
                row("  ↳ " + language["language"], language, headline=headline)
    row("Total (excluding lockfiles / generated)", total, bold=True)
    notes = ["Whitespace-only changes are ignored. Characters exclude whitespace; percentages are shares of the total."]
    if record["renameCount"]:
        notes.append(f"{record['renameCount']} renamed file(s) are counted once, not as delete + add.")
    if record["binaryFiles"]:
        notes.append(f"{record['binaryFiles']} binary or submodule file(s) are counted as files only.")
    if record["truncated"]:
        notes.append("Very large change: figures are truncated and incomplete.")
    source = f"Rules: {record['rulesSource']} (version {record['rulesVersion']})"
    if record["fallback"]["used"]:
        source += f"; fell back to defaults — {record['fallback']['reason']}"
    base, head = record["baseCommit"][:12], (record["mergeCommit"] or "")[:12]
    return "\n".join([COMMENT_MARKER, "### Change size", "", *rows, "", *(f"_{note}_" for note in notes),
                      f"_{source}. Measured `{base}`..`{head}` by Pivan; informational only._", ""])
