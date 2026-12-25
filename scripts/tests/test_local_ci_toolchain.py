import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

from scripts.local_full_ci_applicability import FAST_STAGES, FINAL_STAGES, evaluate


BASH_32 = subprocess.check_output(
    ["/bin/bash", "-c", 'printf %s "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"'], text=True
) == "3.2"


REPOSITORY_CHECKS = [
    ("python3", ("scripts/check_harness_layers.py",)),
    ("python3", ("-m", "unittest", "scripts.tests.test_check_harness_layers",
                 "scripts.tests.test_python_test_separation")),
    ("python3", ("scripts/check_production_file_sizes.py",)),
    ("python3", ("-m", "unittest", "scripts.tests.test_check_production_file_sizes")),
    ("python3", ("scripts/check_doc_budgets.py",)),
    ("python3", ("-m", "unittest", "scripts.tests.test_check_doc_budgets")),
    ("python3", ("scripts/check_markdown_links.py",)),
    ("python3", ("-m", "unittest", "scripts.tests.test_check_markdown_links")),
    ("python3", ("scripts/check_doc_test_inputs.py",)),
    ("python3", ("-m", "unittest", "scripts.tests.test_check_doc_test_inputs", "scripts.tests.test_documentation_routes")),
]


DRIVER = r'''
import json, os, pathlib, subprocess, sys
name, *args = sys.argv[1:]
root = pathlib.Path(os.environ["PROBE_ROOT"])
with (root / "commands.jsonl").open("ab") as log:
    fields = [name, str(len(args)), *args, sys.executable]
    fields += [k + "=" + v for k, v in os.environ.items()
               if k.startswith("PIVAN_") or k in {"RUSTFLAGS", "RUSTC", "RUSTDOC", "RUSTC_WRAPPER",
               "RUSTC_WORKSPACE_WRAPPER", "RUSTUP_TOOLCHAIN", "BASH_ENV", "PYTHONDONTWRITEBYTECODE"}]
    log.write(b"\0".join(field.encode() for field in fields) + b"\0\0")
scenario = os.environ.get("SCENARIO", "")
if name == "python3":
    if len(args) > 1 and args[0] == "-B" and args[1].endswith('/cargo_worktree.py'):
        os.execv(sys.executable, [sys.executable, *args])
    if args and args[0] == "scripts/local_full_ci_applicability.py":
        if os.environ.get("PROBE_PATHS"):
            tier = args[args.index("--tier") + 1]
            os.execv(sys.executable, [sys.executable, args[0], "--json", "--tier", tier,
                                     *os.environ["PROBE_PATHS"].split("|")])
        profile = os.environ.get("PROFILE", "rust")
        print(json.dumps(dict(tier=args[args.index("--tier") + 1], profile=profile,
            applicable=profile not in ("none", "exempt"), domains=[profile],
            release_notes_changed=False, classification_failed=False, scaffold_changed=False,
            app_build_required=False, reason="fixture",
            stages=[], files=["fixture"])))
    elif args[:2] == ["-m", "pytest"]:
        if args[2:] == ["--version"]:
            if scenario in ("missing-pytest", "broken-pytest"):
                sys.exit("pytest unavailable fixture")
            print("pytest fixture version")
        elif args[2:] == ["--help"]:
            if scenario not in ("missing-xdist", "broken-xdist"):
                print("-n numprocesses, --numprocesses=numprocesses")
        elif scenario == "failing-pytest":
            sys.exit("genuine pytest fixture failure")
    elif args and args[0] == "-":
        os.execv(sys.executable, [sys.executable, *args])
    # Repository guardrails, pytest and release-note checks are recording stubs.
elif name == "rustup":
    assert os.environ.get("RUSTUP_AUTO_INSTALL") == "0", "preflight must not install toolchains"
    assert args[:2] == ["which", "--toolchain"], args
    if scenario == "missing-toolchain" or scenario == "missing-" + args[-1]:
        sys.exit("toolchain/component is not installed (fixture diagnostic)")
    print(root / "selected toolchain" / args[-1])
elif name in ("rustc", "rustdoc"):
    if scenario == "broken-" + name:
        sys.exit("broken executable fixture")
    if "-Z" in args:
        assert "selected toolchain" in str(pathlib.Path(sys.argv[0])), sys.argv
    else:
        release = "1.90.0" if scenario == "stable-compiler" else "1.98.0-nightly"
        print(name + " " + release + " (fixture 2026-06-06)\nrelease: " + release)
elif name == "cargo":
    assert not any(arg.startswith("+") for arg in args), "not a rustup proxy"
    if args == ["--version"]:
        if scenario == "broken-cargo":
            sys.exit("selected cargo dispatch fixture failure")
        print("cargo 1.98.0-nightly")
    elif args == ["udeps", "--version"]:
        if scenario == "missing-udeps":
            sys.exit("error: no such command: `udeps`")
        if scenario == "broken-udeps":
            sys.exit("udeps dynamic loader fixture failure")
        pins = (pathlib.Path.cwd() / "scripts/cargo-udeps-pins.sh").read_text().splitlines()
        version = next(pin.split("=", 1)[1] for pin in pins if pin.startswith("PINNED_UDEPS_VERSION="))
        print(f"cargo-udeps {version}")
    elif args and args[0] in ("rustc", "udeps"):
        assert os.environ.get("RUSTUP_AUTO_INSTALL") == "0"
        assert os.environ["RUSTC"] == str(root / "selected toolchain" / "rustc")
        assert os.environ["RUSTDOC"] == str(root / "selected toolchain" / "rustdoc")
        compiler = [os.environ["RUSTC"], "-Z", "binary-dep-depinfo"]
        # Model Cargo's wrapper nesting, preserving both override variables.
        for key in ("RUSTC_WORKSPACE_WRAPPER", "RUSTC_WRAPPER"):
            if os.environ.get(key):
                compiler.insert(0, os.environ[key])
        subprocess.run(compiler, check=True)
        if args[0] == "udeps" and scenario == "unused-dependency":
            sys.exit("unused dependency fixture failure")
else:
    if name == "npm" and os.environ.get("STOP_AT_NPM"):
        sys.exit(73)
'''


class TestLocalCiToolchain(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="local CI toolchain ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.repo = self.root / "repo with spaces"
        (self.repo / "scripts").mkdir(parents=True)
        (self.repo / "src-tauri").mkdir()
        runtime = self.repo / "tools/pivan-harness/runtime"
        runtime.mkdir(parents=True)
        (runtime / "fixture.sh").write_text("true\n")
        self.executable(self.repo / "build-prod.sh", '#!/bin/bash\nexec npm fixture-app-build "$@"\n')
        source = Path(__file__).resolve().parents[2]
        for name in ("local-full-ci.sh", "local_full_ci_applicability.py", "ci_path_classifier.py", "cargo_worktree.py",
                     "cargo_worktree.sh", "cargo-udeps-pins.sh", "doc_test_inputs.py", "doc-test-inputs.json"):
            shutil.copy2(source / "scripts" / name, self.repo / "scripts" / name)
        self.bin = self.root / "bin with spaces"
        self.bin.mkdir()
        self.selected = self.root / "selected toolchain"
        self.selected.mkdir()
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith(("RUST", "CARGO", "PIVAN_"))
            and key not in ("BASH_ENV", "PYTHONPATH", "PYTHONPYCACHEPREFIX")
        }
        self.env.update(PATH=str(self.bin), PROBE_ROOT=str(self.root),
                        PROBE_PYTHON=sys.executable, TMPDIR=str(self.root),
                        PIVAN_WORKSPACE_ROOT="sentinel", PIVAN_WORKTREE_ROOT="sentinel",
                        PIVAN_REPOSITORIES_ROOT="sentinel")
        for command in ("dirname", "mktemp", "rm", "env", "tail", "cut", "grep", "head", "chmod", "sed", "find", "xargs", "cat"):
            (self.bin / command).symlink_to(shutil.which(command))
        probe = self.root / "probe.sh"
        shutil.copy2(source / "tools/pivan-harness/tests/fixtures/local_ci_probe.sh", probe)
        self.env["PROBE_DRIVER"] = str(probe)
        for folder, names in ((self.bin, ("python3", "cargo", "rustup", "npm", "npx", "node")),
                              (self.selected, ("cargo", "rustc", "rustdoc"))):
            for name in names:
                self.executable(folder / name, '#!/bin/bash\nexec /bin/bash "$PROBE_DRIVER" "$0" "$@"\n')

    def executable(self, path, content):
        path.write_text(content)
        path.chmod(0o755)
        return str(path)

    def run_ci(self, *, profile="rust", tier="final", scenario="", success=True, **env):
        self.env.update(PROFILE=profile, SCENARIO=scenario, **env)
        result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--" + tier],
                                cwd=self.repo, env=self.env, capture_output=True, text=True)
        self.last_result = result
        if success:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(list(self.root.glob("pivan-udeps-preflight.*")), [])
        self.assertEqual(list(self.root.glob("pivan-local-ci-python.*")), [])
        return result.stdout + result.stderr

    def commands(self):
        fields = iter((self.root / "commands.jsonl").read_bytes().split(b"\0")[:-1])
        result = []
        for name in fields:
            args = [next(fields).decode() for _ in range(int(next(fields)))]
            python = next(fields).decode()
            env = {}
            for field in fields:
                if not field:
                    break
                key, value = field.decode().split("=", 1)
                env[key] = value
            keys = ("RUSTFLAGS", "RUSTC", "RUSTDOC", "RUSTC_WRAPPER", "RUSTC_WORKSPACE_WRAPPER", "RUSTUP_TOOLCHAIN",
                    "PIVAN_WORKSPACE_ROOT", "PIVAN_REPOSITORIES_ROOT", "PIVAN_WORKTREE_ROOT",
                    "BASH_ENV", "PYTHONDONTWRITEBYTECODE")
            result.append({"name": name.decode(), "args": args, "python": python,
                           "routing": {k: v for k, v in env.items() if k.startswith("PIVAN_") and k != "PIVAN_BUILD_SENTINEL"},
                           "sentinel": env.get("PIVAN_BUILD_SENTINEL"), "env": {k: env.get(k) for k in keys}})
        return result

    def test_native_shape_probe_matches_extensible_python_driver(self):
        driver = self.root / "shape-parity.py"
        driver.write_text(DRIVER)
        cases = [
            ("npm", ["literal space", "", "line\nbreak"], ""),
            ("python3", ["scripts/local_full_ci_applicability.py", "--tier", "final"], ""),
            ("python3", ["-m", "pytest", "--version"], "missing-pytest"),
            ("python3", ["-m", "pytest", "--help"], ""),
            ("rustup", ["which", "--toolchain", "nightly-custom", "rustdoc"], "missing-rustdoc"),
            ("cargo", ["udeps", "--version"], "missing-udeps"),
        ]
        for name, args, scenario in cases:
            with self.subTest(name=name, args=args, scenario=scenario):
                env = {**self.env, "SCENARIO": scenario, "RUSTUP_AUTO_INSTALL": "0",
                       "PIVAN_BUILD_SENTINEL": "space and\nnewline"}
                python = subprocess.run([sys.executable, str(driver), name, *args],
                                        env=env, capture_output=True, text=True)
                native = subprocess.run([str(self.bin / name), *args], env=env, capture_output=True, text=True)
                self.assertEqual(python.returncode, native.returncode)
                self.assertEqual(python.stderr, native.stderr)
                if args[:1] == ["scripts/local_full_ci_applicability.py"]:
                    self.assertEqual(json.loads(python.stdout), json.loads(native.stdout))
                else:
                    self.assertEqual(python.stdout, native.stdout)
                records = self.commands()
                self.assertEqual(records[-2], records[-1])
                (self.root / "commands.jsonl").unlink()

    def assert_no_heavy_work(self):
        for command in self.commands():
            self.assertNotIn(command["name"], ("npm", "npx"), command)
            self.assertNotIn(command["args"][0] if command["args"] else "", ("clippy", "build", "test"))
            if command["args"][:2] == ["-m", "pytest"]:
                self.assertIn(command["args"], (["-m", "pytest", "--version"], ["-m", "pytest", "--help"]))

    def test_homebrew_first_and_proxy_layouts_use_matching_children(self):
        for proxy in (False, True):
            with self.subTest(proxy=proxy):
                if proxy:
                    (self.bin / "cargo").unlink()
                    (self.bin / "cargo").symlink_to(self.selected / "cargo")
                self.run_ci(RUSTC="parent compiler", RUSTDOC="parent docs",
                            UDEPS_TOOLCHAIN="nightly-custom", RUSTUP_TOOLCHAIN="parent-stable")
                commands = self.commands()
                actual = [c for c in commands if c["args"][:3] == ["udeps", "--workspace", "--manifest-path"]]
                self.assertTrue(actual)
                for command in actual:
                    self.assertEqual(command["env"]["RUSTC"], str(self.selected / "rustc"))
                    self.assertEqual(command["env"]["RUSTDOC"], str(self.selected / "rustdoc"))
                    self.assertEqual(command["env"]["RUSTUP_TOOLCHAIN"], "nightly-custom")
                for command in commands:
                    self.assertIsNone(command["env"]["BASH_ENV"])
                    for key in ("PIVAN_WORKSPACE_ROOT", "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT"):
                        self.assertIsNone(command["env"][key])
                    self.assertEqual(command["env"]["PYTHONDONTWRITEBYTECODE"], "1")
                    if command["args"] and command["args"][0] in ("scripts/check_rust_lint.py", "build", "test"):
                        self.assertEqual(command["env"]["RUSTC"], "parent compiler")
                        self.assertEqual(command["env"]["RUSTDOC"], "parent docs")
                        self.assertEqual(command["env"]["RUSTUP_TOOLCHAIN"], "parent-stable")
                probe = next(i for i, c in enumerate(commands) if c["args"][:2] == ["rustc", "--offline"])
                heavyweight = next(i for i, c in enumerate(commands) if c["name"] == "npm")
                self.assertLess(probe, heavyweight)
                self.assertEqual(self.env["RUSTC"], "parent compiler")

    def test_build_and_test_share_strict_flags_without_leaking_to_other_stages(self):
        self.run_ci(RUSTFLAGS="caller flags")
        commands = self.commands()
        cargo = {c["args"][0]: c for c in commands if c["name"] == "cargo" and c["args"]
                 and c["args"][0] in ("build", "test", "udeps")
                 and c["args"] != ["udeps", "--version"]}
        self.assertEqual(cargo["build"]["env"]["RUSTFLAGS"], "-D warnings -W unreachable-pub")
        self.assertEqual(cargo["test"]["env"]["RUSTFLAGS"], "-D warnings -W unreachable-pub")
        self.assertEqual(cargo["test"]["args"], ["test", "--workspace", "--manifest-path",
                                                   "src-tauri/Cargo.toml", "--", "--test-threads=1"])
        self.assertEqual(cargo["test"]["routing"], {})
        clippy, = [c for c in commands if c["name"] == "python3" and c["args"] == ["scripts/check_rust_lint.py"]]
        self.assertEqual(clippy["env"]["RUSTFLAGS"], "caller flags")
        self.assertFalse(any(c["name"] == "cargo" and c["args"][:1] == ["clippy"] for c in commands))
        self.assertEqual(cargo["udeps"]["env"]["RUSTFLAGS"], "caller flags")
        self.assertEqual(self.env["RUSTFLAGS"], "caller flags")

    def test_prerequisite_failures_are_specific_and_early_for_both_final_profiles(self):
        cases = {
            "missing-toolchain": "Unavailable toolchain/component",
            "missing-rustc": "Unavailable toolchain/component",
            "missing-rustdoc": "Unavailable toolchain/component",
            "broken-cargo": "Selected Cargo invocation failed",
            "broken-rustc": "Selected rustc invocation failed",
            "broken-rustdoc": "Selected rustdoc invocation failed",
            "stable-compiler": "Incompatible compiler",
            "missing-udeps": "Missing cargo-udeps",
            "broken-udeps": "cargo-udeps invocation failed",
            "wrong-udeps-version": "Incorrect cargo-udeps version",
        }
        for profile in ("rust", "full"):
            for scenario, message in cases.items():
                with self.subTest(profile=profile, scenario=scenario):
                    output = self.run_ci(profile=profile, scenario=scenario, success=False)
                    self.assertIn(message, output)
                    self.assert_no_heavy_work()
                    if scenario != "missing-udeps":
                        self.assertNotIn("Missing cargo-udeps", output)

    def test_missing_commands_and_nonexecutable_component(self):
        for command in ("rustup", "cargo"):
            with self.subTest(command=command):
                path = self.bin / command
                path.rename(path.with_suffix(".disabled"))
                output = self.run_ci(success=False)
                self.assertIn("Missing required command: " + command, output)
                self.assert_no_heavy_work()
                path.with_suffix(".disabled").rename(path)
        (self.selected / "rustdoc").chmod(0o644)
        self.assertIn("Unavailable rustdoc executable", self.run_ci(success=False))
        self.assert_no_heavy_work()

    def test_wrappers_are_preserved_and_incompatible_wrappers_fail_before_builds(self):
        compatible = self.executable(self.root / "cache wrapper", '#!/bin/bash\nexec "$@"\n')
        self.run_ci(RUSTC_WRAPPER=compatible, RUSTC_WORKSPACE_WRAPPER=compatible)
        (self.root / "commands.jsonl").unlink()
        incompatible = self.executable(self.root / "stable wrapper", '#!/bin/bash\necho "stable rejects -Z" >&2\nexit 1\n')
        output = self.run_ci(success=False, RUSTC_WRAPPER=incompatible)
        self.assertIn("Incompatible compiler/wrapper", output)
        self.assertIn("stable rejects -Z", output)
        self.assert_no_heavy_work()

    def test_full_preflight_precedes_npm_install(self):
        self.run_ci(profile="full", success=False, STOP_AT_NPM="1")
        commands = self.commands()
        npm, = [i for i, command in enumerate(commands) if command["name"] == "npm"]
        self.assertEqual(commands[npm]["args"][0], "ci")
        self.assertEqual(npm, len(commands) - 1)
        probe, = [i for i, command in enumerate(commands) if command["args"][:2] == ["rustc", "--offline"]]
        self.assertLess(probe, npm)

    def test_unrelated_profiles_never_probe_nightly(self):
        for profile in ("frontend", "harness", "exempt", "none", "rust", "full"):
            for tier in ("fast", "final"):
                if tier == "final" and profile in ("rust", "full"):
                    continue
                with self.subTest(profile=profile, tier=tier):
                    self.env.update(PROFILE=profile, SCENARIO="missing-toolchain")
                    subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--" + tier],
                                   cwd=self.repo, env=self.env, capture_output=True, text=True, check=False)
                    self.assertFalse(any(c["name"] == "rustup" for c in self.commands()))
                    self.assertFalse(any(c["args"][:1] == ["udeps"] for c in self.commands()))
                    (self.root / "commands.jsonl").unlink()

    def selected_checks(self):
        checks = []
        for command in self.commands():
            name, args = command["name"], command["args"]
            if name in ("npm", "npx"):
                checks.append((name, tuple(args)))
            elif name == "python3" and (
                args[:2] == ["-m", "unittest"]
                or args[:3] == ["-m", "pytest", "tools/pivan-harness/tests"]
                or args[:1] in (["scripts/check-rust-backend-guardrails.py"],
                               ["scripts/check_rust_lint.py"],
                               ["scripts/check_harness_layers.py"],
                               ["scripts/check_production_file_sizes.py"],
                               ["scripts/check_doc_budgets.py"],
                               ["scripts/check_markdown_links.py"],
                               ["scripts/check_doc_test_inputs.py"],
                               ["scripts/collect_release_note_fragments.py"],
                               ["tools/pivan-harness/cli.py"])
            ):
                checks.append((name, tuple(args)))
            elif name == "cargo" and args and args[0] in ("clippy", "build", "test", "udeps"):
                if args != ["udeps", "--version"]:
                    checks.append((name, tuple(args)))
        return checks

    def test_full_backend_failures_propagate_before_downstream_work(self):
        early = [
            *REPOSITORY_CHECKS,
            ("npm", ("ci", "--no-audit", "--no-fund")),
            ("npm", ("run", "-s", "format:rust")),
            ("python3", ("scripts/check-rust-backend-guardrails.py",)),
            ("python3", ("-m", "unittest", "scripts.tests.test_rust_backend_guardrails")),
        ]
        for failure, status, after_repo_checks in (("rust-format", 41, 2), ("backend-script", 42, 3),
                                                   ("backend-unittest", 43, 4)):
            count = len(REPOSITORY_CHECKS) + after_repo_checks
            with self.subTest(failure=failure):
                self.run_ci(profile="full", scenario=failure + ",frontend-tests", success=False)
                self.assertEqual(self.last_result.returncode, status)
                self.assertEqual(self.selected_checks(), early[:count])
                self.assertFalse(any(c["args"][:3] == ["-m", "pytest", "tools/pivan-harness/tests"]
                                     for c in self.commands()))
                self.assertEqual(list(self.root.glob("pivan-local-ci-decision.*")), [])
                (self.root / "commands.jsonl").unlink()

    @unittest.skipUnless(BASH_32, "complete harness profiles require macOS Bash 3.2")
    def test_full_success_runs_all_checks_exactly_once_in_order(self):
        self.run_ci(profile="full")
        self.assertEqual(self.selected_checks(), [
            *REPOSITORY_CHECKS,
            ("npm", ("ci", "--no-audit", "--no-fund")),
            ("npm", ("run", "-s", "format:rust")),
            ("python3", ("scripts/check-rust-backend-guardrails.py",)),
            ("python3", ("-m", "unittest", "scripts.tests.test_rust_backend_guardrails")),
            ("python3", ("-m", "unittest", "scripts.tests.test_rust_layers")),
            ("npm", ("run", "-s", "version:check")),
            ("npm", ("run", "-s", "format:js")),
            ("npm", ("run", "-s", "lint")),
            ("npm", ("run", "-s", "build")),
            ("npm", ("test",)),
            ("npx", ("knip", "--production")),
            ("python3", ("scripts/collect_release_note_fragments.py", "--check")),
            ("python3", ("-m", "pytest", "tools/pivan-harness/tests", "-q", "-n", "8", "--dist=worksteal", "-o",
                         "faulthandler_timeout=120", "@scripts/script-tests.txt")),
            ("python3", ("tools/pivan-harness/cli.py", "--version")),
            ("python3", ("scripts/check_rust_lint.py",)),
            ("cargo", ("build", "--workspace")),
            ("cargo", ("test", "--workspace", "--manifest-path", "src-tauri/Cargo.toml", "--", "--test-threads=1")),
            ("cargo", ("udeps", "--workspace", "--manifest-path", "src-tauri/Cargo.toml", "--all-targets")),
            ("npm", ("fixture-app-build", "--bundles", "app")),
        ])

    def test_clippy_ratchet_failure_blocks_later_rust_stages(self):
        self.run_ci(scenario="rust-clippy", success=False)
        self.assertEqual(self.last_result.returncode, 49)
        self.assertEqual(self.selected_checks()[-1], ("python3", ("scripts/check_rust_lint.py",)))

    def test_python_analysis_runs_once_and_failure_blocks_expensive_delivery(self):
        for profile in ("frontend", "rust", "harness", "full"):
            for scenario, script, status in (
                ("python-analysis", "check_python_dead_code.py", 46),
                ("python-lint", "check_python_lint.py", 48),
            ):
                with self.subTest(profile=profile, scenario=scenario):
                    (self.root / "commands.jsonl").unlink(missing_ok=True)
                    self.run_ci(profile=profile, scenario=scenario, success=False)
                    commands = self.commands()
                    self.assertEqual(sum(c["args"] == [f"scripts/{script}"] for c in commands), 1)
                    self.assertEqual(self.last_result.returncode, status)
                    self.assertFalse(any(c["name"] in ("npm", "cargo", "rustup") for c in commands))

    def test_adr_check_failure_blocks_docs_only_profile(self):
        self.run_ci(profile="exempt", scenario="adr-locations", success=False)
        self.assertEqual(self.last_result.returncode, 47)
        self.assertEqual(self.commands()[-1]["args"], ["scripts/check_adr_code_locations.py"])
        self.assertEqual(self.selected_checks(), [])

    def test_harness_layer_failure_blocks_docs_only_profile(self):
        self.run_ci(profile="exempt", scenario="harness-layers", success=False)
        self.assertEqual(self.last_result.returncode, 1)
        self.assertEqual(self.selected_checks(), [("python3", ("scripts/check_harness_layers.py",))])

    def test_production_file_size_failure_blocks_docs_only_profile(self):
        self.run_ci(profile="exempt", scenario="production-file-sizes", success=False)
        self.assertEqual(self.last_result.returncode, 48)
        stop = REPOSITORY_CHECKS.index(("python3", ("scripts/check_production_file_sizes.py",))) + 1
        self.assertEqual(self.selected_checks(), REPOSITORY_CHECKS[:stop])

    def test_repository_doc_guard_failure_blocks_docs_only_profile(self):
        for scenario, stage, failed_command in (
            ("doc-budgets", "Doc budgets", "scripts/check_doc_budgets.py"),
            ("markdown-links", "Markdown links", "scripts/check_markdown_links.py"),
            ("doc-test-inputs", "Doc test inputs", "scripts/check_doc_test_inputs.py"),
        ):
            with self.subTest(stage=stage):
                (self.root / "commands.jsonl").unlink(missing_ok=True)
                self.run_ci(profile="exempt", scenario=scenario, success=False)
                self.assertEqual(self.last_result.returncode, 1)
                stop = REPOSITORY_CHECKS.index(("python3", (failed_command,))) + 1
                self.assertEqual(self.selected_checks(), REPOSITORY_CHECKS[:stop])

    def test_declared_stages_match_dispatch_and_keep_profiles_isolated(self):
        for tier, profiles in (("fast", FAST_STAGES), ("final", FINAL_STAGES)):
            for profile, expected in profiles.items():
                if not BASH_32 and profile in ("full", "harness"):
                    continue
                with self.subTest(profile=profile, tier=tier):
                    output = self.run_ci(profile=profile, tier=tier)
                    stages = re.findall(r"^━━━ (.*?) ━━━$", output, re.M)
                    if tier == "final" and profile not in ("none", "exempt"):
                        expected = ("Python dead code", "Python correctness lint") + expected
                    if profile != "none":
                        expected = (
                            "ADR code locations", "Harness layers", "Production file sizes", "Doc budgets", "Markdown links",
                            "Doc test inputs",
                        ) + expected
                    self.assertEqual(stages, ["Classification", *expected])
                    for args in (("scripts/check_adr_code_locations.py",), *(args for _, args in REPOSITORY_CHECKS)):
                        matches = [c for c in self.commands() if tuple(c["args"]) == args]
                        self.assertEqual(len(matches), int(profile != "none"))
                    checks = self.selected_checks()
                    self.assertEqual(len(checks), len(set(checks)), checks)
                    backend = ("python3", ("scripts/check-rust-backend-guardrails.py",))
                    unittests = ("python3", ("-m", "unittest", "scripts.tests.test_rust_backend_guardrails"))
                    for command in (backend, unittests):
                        self.assertEqual(checks.count(command), int(profile in ("rust", "full")))
                    if tier == "fast":
                        self.assertFalse(any(name == "cargo" for name, _ in checks))
                        self.assertNotIn(("npm", ("test",)), checks)
                    if profile == "full" and tier == "fast":
                        self.assertLess(checks.index(("npm", ("run", "-s", "build"))), checks.index(backend))
                    (self.root / "commands.jsonl").unlink()

    def test_real_assembly_decisions_match_actual_dispatch(self):
        cases = [
            ["src-tauri/tauri.conf.json"],
            ["src-tauri/src/webkit_snapshot.m", "docs/guide.md"],
            ["src-tauri/bundled-pi-cli/package-lock.json"],
            ["src-tauri/harness-skills/.agents/skills/task/SKILL.md"],
            ["vite.config.ts"],
            ["src/App.tsx"],
            ["src-tauri/crates/pivan-domain/src/lib.rs"],
            ["scripts/check-rust-backend-guardrails.py"],
            ["README.md"],
        ]
        if BASH_32:
            cases += [["package-lock.json"], ["src/App.tsx", "src-tauri/src/lib.rs"],
                      ["scripts/package-unified-installer-pkg.sh"],
                      ["tools/pivan-harness/cli.py"]]
        app_command = ("npm", ("fixture-app-build", "--bundles", "app"))
        for paths in cases:
            for tier in ("fast", "final"):
                with self.subTest(paths=paths, tier=tier):
                    (self.root / "commands.jsonl").unlink(missing_ok=True)
                    decision = evaluate(paths)
                    stages = ["Classification", *decision.stages_for(tier)]
                    unsupported_bash = not BASH_32 and "Bash 3.2 compatibility" in stages
                    output = self.run_ci(tier=tier, PROBE_PATHS="|".join(paths), success=not unsupported_bash)
                    expected = tier == "final" and decision.app_build_required
                    if unsupported_bash:
                        stages = stages[:stages.index("Bash 3.2 compatibility") + 1]
                        self.assertEqual(self.last_result.returncode, 1)
                        self.assertNotIn("profile passed", output)
                        expected = False
                    self.assertEqual(re.findall(r"^━━━ (.*?) ━━━$", output, re.M), stages)
                    checks = self.selected_checks()
                    self.assertEqual(len(checks), len(set(checks)), checks)
                    self.assertEqual(checks.count(app_command), int(expected))
                    if decision.profile == "rust":
                        self.assertNotIn(("npm", ("test",)), checks)
                        self.assertFalse(any("pytest" in args for _, args in checks))

    def test_app_assembly_failure_is_fatal_for_narrow_and_full(self):
        paths_cases = ["src-tauri/Cargo.toml", "vite.config.ts"]
        if BASH_32:
            paths_cases.append("package-lock.json")
        for paths in paths_cases:
            with self.subTest(paths=paths):
                output = self.run_ci(PROBE_PATHS=paths, scenario="app-build", success=False)
                self.assertEqual(self.last_result.returncode, 45)
                self.assertIn("intentional app-build failure", output)
                self.assertNotIn("profile passed", output)
                self.assertEqual(self.selected_checks().count(
                    ("npm", ("fixture-app-build", "--bundles", "app"))), 1)
                (self.root / "commands.jsonl").unlink()

    def test_production_build_forwards_only_requested_bundle_targets(self):
        source = Path(__file__).resolve().parents[2]
        shutil.copy2(source / "build-prod.sh", self.repo / "build-prod.sh")
        for argv, forwarded in [([], []), (["--bundles", "app"], ["--bundles", "app"]),
                                (["--app-bundle-only"], ["--bundles", "app"]),
                                (["--bundles", "app,dmg"], ["--bundles", "app,dmg"])]:
            with self.subTest(argv=argv):
                result = subprocess.run(["/bin/bash", "build-prod.sh", *argv], cwd=self.repo,
                                        env=self.env, capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                probes = [c for c in self.commands() if c['name'] == 'python3']
                self.assertEqual([c['args'][-2] for c in probes], ['inherited', 'acquire'])
                self.assertEqual([(c["name"], c["args"]) for c in self.commands() if c['name'] != 'python3'], [
                    ("npm", ["run", "-s", "version:check"]),
                    ("npx", ["tauri", "build", *forwarded]),
                    ("node", ["scripts/check_notices_in_bundle.mjs",
                              str(self.repo.resolve() / "src-tauri/target/release/bundle/macos/Pivan.app")]),
                ])
                (self.root / "commands.jsonl").unlink()
        for argv in (["--bundles"], ["--unknown"]):
            result = subprocess.run(["/bin/bash", "build-prod.sh", *argv], cwd=self.repo,
                                    env=self.env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)
            self.assertFalse((self.root / "commands.jsonl").exists())

    def test_real_stage_failure_is_not_mislabeled_or_skipped(self):
        output = self.run_ci(scenario="unused-dependency", success=False)
        self.assertIn("unused dependency fixture failure", output)
        self.assertNotIn("Missing cargo-udeps", output)
        self.assertNotIn("profile passed", output)


if __name__ == "__main__":
    unittest.main()
