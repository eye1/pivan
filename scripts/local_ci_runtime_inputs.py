"""Installed Node inputs for deterministic local frontend checks.

No test-suite success is reused. Unknown wrappers, external package links and
loader overrides remain executable-only. Values (including npm configuration)
are hashed, never written to the evidence record or diagnostic stream.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import platform
import shutil
import shlex
import stat
import subprocess
import sys

from scripts.local_ci_inputs import UnprovenInput, Snapshot, digest, file_identity, git


BUILD_STAGE = "TypeScript/Vite build"
KNIP_STAGE = "Dead code check (knip)"
LINT_STAGE = "ESLint"
REUSABLE = (BUILD_STAGE, KNIP_STAGE, LINT_STAGE)
# New top-level discovery roots/configurations need an input-reader review.
# Source additions inside the existing workstreams remain supported.
AUDITED_ROOT_ENTRIES = frozenset("""
.git .github .gitignore .knip.json .postcssrc.json .prettierrc .vscode .pytest_cache
README.md RELEASE_NOTES.md SETUP.md build-prod.sh dist docs eslint.config.mjs
index.html install-prod.sh launch-dev.sh launch-prod.sh node_modules
package-lock.json package-release-dmg.sh package.json public release-notes
scripts src src-tauri test-all.sh tooling tools tsconfig.json tsconfig.node.json
vite.config.ts vitest.config.ts
""".split())
AUDITED_CONFIGS = {
    "package.json": "bff319ea446e25f574c46f21d344bd64582c47e1d88e3ff255bd59b313daf70d",
    "vitest.config.ts": "08958e90884eb481e2ac350fb3572633421bf0dbb6233e37531815ea0b86d434",
    "src-tauri/src/pi_auth_ops/helper.js": "e50c32dee0ab53583706b583554cef90a8e98d2e1920492e4e5b407636c98a57",
    "package-lock.json": "7114c39cf83e693c981f72bf7e71f82ae48476ba04b81c59b84ab109c7785355",
    "eslint.config.mjs": "f34cb21fc9707eb28187f72d8527f53a7a2bb5790dfaa6a5ba067e2065bcb060",
    "tooling/frontend-boundaries.mjs": "0b03cbc5dc355bf8aed78feb7d25157761d5d0e587249661528bb73dd068815c",
    "tooling/eslint/architecture.mjs": "e44a19062c9168972537295a551e688b2606fbf2dd820c0cdd2ab694b9742feb",
    "vite.config.ts": "ea6af2ca00a3425c2c00755d0691f2391f27148407490a4f691645d1bbff8849",
    "tsconfig.json": "980d6cbe977ddfb52d3ab1bdd3fba30f8c1db9371b3b14aa4557d32bb00ce54b",
    "tsconfig.node.json": "9e2abb169ea87b7190613a1d4da57ca608463a453bd4231fa3aeee5e308370dd",
    ".knip.json": "ca1bf881e423d1565f6999478237d4398872086b5159fc61ec8921952a66f717",
}


def command(*args: str) -> str:
    result = subprocess.run(args, capture_output=True, timeout=30)
    if result.returncode or len(result.stdout) > 1024 * 1024:
        raise UnprovenInput("tool identity probe failed")
    return result.stdout.decode("utf-8", "strict")


def tree_identity(root: Path, *, dependencies: bool = False) -> Snapshot:
    """Hash bytes and names, with a separate in-run mutation observation.

    Package-manager links must stay inside this exact installation. Vite's
    invocation-generated temporary/config and optimization caches are not inputs
    to the uncached production build or knip command.
    """
    if root.is_symlink() or not root.is_dir():
        raise UnprovenInput("missing or external dependency/artifact root")
    root = root.resolve()
    rows, observations = [], []
    seen = {}
    total = 0
    for directory, dirs, files in os.walk(root, followlinks=False):
        relative = Path(directory).relative_to(root)
        if dependencies and relative == Path("."):
            dirs[:] = [name for name in dirs if name not in (".vite", ".vite-temp")]
        for name in sorted(dirs + files):
            path = Path(directory) / name
            label = path.relative_to(root).as_posix()
            metadata = path.lstat()
            if path.is_symlink():
                target = path.resolve(strict=True)
                if root not in target.parents or target.is_dir():
                    raise UnprovenInput("package link escapes installation or links a directory")
                rows.append((label, "link", os.readlink(path)))
                observations.append((label, metadata.st_ino, metadata.st_ctime_ns))
            elif path.is_dir():
                rows.append((label, "directory", metadata.st_mode & 0o7777))
            else:
                inode = (metadata.st_dev, metadata.st_ino)
                if inode not in seen:
                    seen[inode] = file_identity(path, max_bytes=128 * 1024 * 1024)
                    total += seen[inode][1][3]
                hashed, observation = seen[inode]
                rows.append((label, metadata.st_mode & 0o7777, hashed))
                observations.append((label, observation))
            if len(rows) > 100000 or total > 1024 * 1024 * 1024:
                raise UnprovenInput("dependency/artifact snapshot exceeds bounds")
    return Snapshot(digest(sorted(rows)), digest(sorted(observations)))


def native_identity(path: Path, seen: dict) -> None:
    """Bind Node and its linked non-system macOS libraries; unknown loaders miss."""
    path = path.resolve(strict=True)
    name = str(path)
    if name in seen:
        return
    if len(seen) >= 128:
        raise UnprovenInput("native dependency closure exceeds bounds")
    hashed, metadata = file_identity(path, max_bytes=128 * 1024 * 1024)
    seen[name] = (hashed, metadata)
    with path.open("rb") as stream:
        if stream.read(2) == b"#!":
            raise UnprovenInput("unsupported Node executable wrapper")
    for line in command("/usr/bin/otool", "-L", name).splitlines()[1:]:
        dependency = line.strip().split(" (", 1)[0]
        if dependency.startswith(("/usr/lib/", "/System/")):
            continue  # Bound to sw_vers/kernel build, including the dyld cache.
        if dependency.startswith("@loader_path/"):
            dependency = str(path.parent / dependency[len("@loader_path/"):])
        if not dependency.startswith("/"):
            raise UnprovenInput("unresolved native loader path")
        native_identity(Path(dependency), seen)


def git_controls(root: Path) -> Snapshot:
    # Knip reads Git-local exclude rules even though HEAD is not a semantic key.
    directory = Path(os.fsdecode(git(root, "rev-parse", "--absolute-git-dir")).strip())
    common = Path(os.fsdecode(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")).strip())
    paths = {directory / "info/exclude", common / "info/exclude"}
    if (root / ".git").is_file():
        paths.add(root / ".git")
    rows, observations = [], []
    for path in sorted(paths):
        try:
            hashed, metadata = file_identity(path)
        except FileNotFoundError:
            rows.append((str(path), "absent"))
            observations.append((str(path), "absent"))
        else:
            rows.append((str(path), hashed, metadata[2] & 0o7777))
            observations.append((str(path), metadata))
    return Snapshot(digest(rows), digest(observations))


def normalized_environment() -> dict[str, str]:
    environment = dict(os.environ)
    for key in ("PIVAN_LOCAL_CI_EVIDENCE", "PIVAN_HARNESS_PYTHON", "_", "SHLVL"):
        environment.pop(key, None)
    parts = []
    for part in environment.get("PATH", "").split(os.pathsep):
        path = Path(part)
        if path.name.startswith("pivan-local-ci-python."):
            metadata = path.lstat()
            if path.is_symlink() or not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077:
                raise UnprovenInput("untrusted Python routing adapter")
            if {item.name for item in path.iterdir()} != {"python3"}:
                raise UnprovenInput("unknown Python routing adapter contents")
            adapter = path / "python3"
            hashed, _ = file_identity(adapter, max_bytes=4096)
            lines = adapter.read_text().splitlines()
            words = shlex.split(lines[1]) if len(lines) == 2 else []
            if lines[:1] != ["#!/bin/sh"] or len(words) != 3 or words[0] != "exec" or words[2] != "$@" or not Path(words[1]).is_absolute():
                raise UnprovenInput("unknown Python routing adapter command")
            quoted = words[1].replace("'", "'\\''")
            if lines[1] != "exec '" + quoted + "' \"$@\"":
                raise UnprovenInput("noncanonical Python routing adapter")
            part = "<selected-python-" + hashed + ">"
        parts.append(part)
    environment["PATH"] = os.pathsep.join(parts)
    return environment


def runtime_identity(root: Path) -> Snapshot:
    if sys.platform != "darwin":
        raise UnprovenInput("initial native dependency contract is macOS-only")
    if any(path.name not in AUDITED_ROOT_ENTRIES and path.name != ".env" and not path.name.startswith(".env.") for path in root.iterdir()):
        raise UnprovenInput("unreviewed top-level input/configuration discovery")
    if json.loads((root / ".prettierrc").read_text()) != {
            "semi": True, "singleQuote": False, "trailingComma": "all", "printWidth": 100, "tabWidth": 2}:
        raise UnprovenInput("Prettier plugin/configuration discovery requires review")
    for name, expected in AUDITED_CONFIGS.items():
        if file_identity(root / name)[0] != expected:
            raise UnprovenInput("configuration input closure requires review")
    if json.loads((root / ".postcssrc.json").read_text()) != {"plugins": {}}:
        raise UnprovenInput("PostCSS configuration input closure requires review")
    package = json.loads((root / "package.json").read_text())
    if any(key in package for key in ("workspaces", "postcss", "babel")) or any(
            any(root.glob(pattern))
            for pattern in (".postcssrc", ".postcssrc.js", ".postcssrc.cjs", "postcss.config.*", ".babelrc*", "babel.config.*")):
        raise UnprovenInput("unreviewed configuration discovery")
    scripts = package["scripts"]
    if scripts.get("build") != "tsc && vite build" or scripts.get("lint") != "eslint src/" or any(
            name in scripts for name in ("prebuild", "postbuild", "prelint", "postlint")):
        raise UnprovenInput("command/lifecycle input closure requires review")
    if any(os.environ.get(key) for key in ("BASH_ENV", "ENV", "ESBUILD_BINARY_PATH", "OPENSSL_CONF", "OPENSSL_MODULES", "ICU_DATA")) or any(
            key.startswith(("DYLD_", "LD_", "TS_NODE_", "JITI_", "KNIP_", "ESLINT_")) or
            (key.startswith("NODE_") and value and key not in ("NODE_ENV", "NODE_NO_WARNINGS", "NODE_DISABLE_COLORS"))
            for key, value in os.environ.items()):
        raise UnprovenInput("unsupported runtime loader/startup override")
    node = shutil.which("node")
    npm = shutil.which("npm")
    if not node or not npm:
        raise UnprovenInput("missing Node/npm")
    npm_path = Path(npm).resolve()
    if npm_path.name != "npm-cli.js" or npm_path.parent.name != "bin":
        raise UnprovenInput("unsupported npm wrapper")
    npm_root = npm_path.parent.parent
    npx = shutil.which("npx")
    if not npx or Path(npx).resolve() != npm_root / "bin/npx-cli.js":
        raise UnprovenInput("unsupported npx wrapper")
    config = json.loads(command(npm, "config", "list", "--json"))
    if config.get("script-shell") not in (None, "sh", "/bin/sh") or config.get("node-options") or config.get("global") or config.get("workspace") or config.get("workspaces") or config.get("package") or config.get("call"):
        raise UnprovenInput("custom npm shell/loader/workspace/exec selection")
    environment = normalized_environment()
    graph = json.loads(command(node, str(root / "scripts/local_ci_import_inputs.mjs"), str(root)))
    if not graph.get("supported"):
        raise UnprovenInput("unbounded frontend import/config input")
    installation = root / "node_modules"
    for name in ("eslint", "tsc", "vite", "knip"):
        binary = installation / ".bin" / name
        if not binary.is_file() or not os.access(binary, os.X_OK) or installation not in binary.resolve().parents:
            raise UnprovenInput("missing or external required local executable")
    controls = git_controls(root)
    dependencies = tree_identity(installation, dependencies=True)
    npm_files = tree_identity(npm_root)
    native = {}
    native_identity(Path(node), native)
    # Current tool installation paths/bytes, platform and all effective controls.
    content = digest({"dependencies": dependencies.content, "npm": npm_files.content,
                      "native": {name: value[0] for name, value in native.items()},
                      "config": config, "environment": environment, "gitControls": controls.content,
                      "platform": platform.platform(), "osBuild": command("/usr/bin/sw_vers", "-buildVersion")})
    observation = digest((dependencies.observation, npm_files.observation, controls.observation, native))
    return Snapshot(content, observation)


def artifact_identity(root: Path, stage: str) -> str | None:
    if stage == BUILD_STAGE:
        if not (root / "dist/index.html").is_file():
            raise UnprovenInput("missing frontend build output")
        return tree_identity(root / "dist").content
    return None
