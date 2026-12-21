from __future__ import annotations

from functools import lru_cache
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from agent.harness_kit import load_module
from scripts.check_markdown_links import COMMENT, blank, code_spans, without_fences

PACKAGE = Path(__file__).resolve().parents[1]
ROOT = PACKAGE.parents[1]
RH_TASK = ROOT / "src-tauri/harness-skills/.agents/skills/task"
SCHEMA = RH_TASK / "kanban.schema.json"


@pytest.fixture
def installed(tmp_path):
    package = tmp_path / "installed layout with spaces" / "harness"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    return package


def run(package, cwd, *args, **extra_env):
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.update(PATH="", PYTHONDONTWRITEBYTECODE="1", PIVAN_WORKSPACE_ROOT=str(cwd / "nonexistent"))
    env.update(extra_env)
    return subprocess.run([sys.executable, str(package / "cli.py"), *args], cwd=cwd,
                          env=env, capture_output=True, text=True, timeout=60)


@pytest.mark.parametrize("args", [(), ("list",), ("show", "checklist-schema.md"), ("path", "kanban.schema.json"), ("--help",)])
def test_retired_docs_refuses_without_effects_and_points_to_skill(installed, tmp_path, args):
    before = sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    result = run(installed, tmp_path, "docs", *args)
    assert result.returncode == 1 and result.stdout == ""
    assert "docs is retired" in result.stderr and "task/SKILL.md" in result.stderr
    skills = tmp_path / "skills root"
    located = run(installed, tmp_path, "docs", *args, PIVAN_BUILTIN_SKILLS_ROOT=str(skills))
    assert str(skills / "task") in located.stderr
    assert before == sorted(path.relative_to(installed).as_posix() for path in installed.rglob("*"))
    assert not list(tmp_path.glob("docs*"))
    catalog = run(installed, tmp_path, "--help").stdout
    assert "\n  docs " not in catalog and "docs list" not in catalog
    explained = run(installed, tmp_path, "help", "docs")
    assert explained.returncode == 0 and "Retired" in explained.stdout


def test_bundled_references_are_registered_for_installed_sessions():
    native = (ROOT / "src-tauri/src/bundled_skills.rs").read_text()
    references = (
        ("checklist-schema.md", "Installed workers lose the checklist field and phase contract"),
        ("kanban-json-schema.md", "Installed workers lose the Kanban record field guide"),
        ("kanban.schema.json", "Installed workers lose the machine-readable Kanban schema"),
    )
    for name, failure in references:
        assert (RH_TASK / name).is_file(), failure
        assert f'".agents/skills/task/{name}"' in native, failure


COMMAND_REFERENCE = re.compile(r"(?<![\w-])pivan-harness[ \t]+([a-z][\w-]*)")
COMMAND_TOKEN = re.compile(r'''"(?:\\.|[^"\\])*"|'[^']*'|<[^<>]*>|\{\{[^{}]*\}\}|[^\s"'<>|;&]+|[|;&]''')
OPTION = re.compile(r"(?<![\w-])--[a-z][a-z0-9-]*\b")
POSITIONAL_CHOICES = re.compile(r"(?m)^ {2}\{([a-z-]+(?:,[a-z-]+)*)\}(?:\s|$)")


def command_examples(text):
    text = COMMENT.sub(lambda match: blank(match[0]), text)
    prose = without_fences(text)
    for start, _, span in code_spans(prose):
        if COMMAND_REFERENCE.match(span.strip()):
            yield prose.count("\n", 0, start) + 1, span.strip()
    lines = iter(enumerate(zip(text.splitlines(), prose.splitlines(), strict=True), 1))
    for line_number, (line, visible) in lines:
        example = line.strip()
        if not visible.strip() and COMMAND_REFERENCE.match(example):
            while example.endswith("\\"):
                following = next(lines, None)
                if following is None:
                    break
                example = example[:-1] + " " + following[1][0].strip()
            yield line_number, example


def guidance_command_errors(text, cli, command_help):
    commands = cli.COMMANDS.keys() | cli.BUILTIN_HELP.keys() | set(cli.BUILTINS_WITH_HELP)
    for number, line in enumerate(text.splitlines(), 1):
        for name in COMMAND_REFERENCE.findall(line):
            if cli.retired_message(name) or cli.BUILTIN_HELP.get(name, ("", ""))[1].startswith("Retired"):
                yield f"{number}: {name}: retired command"
            elif name not in commands:
                yield f"{number}: {name}: unknown command"

    for number, example in command_examples(text):
        _, name, *arguments = COMMAND_TOKEN.findall(example)
        if name not in commands or name == "help" or cli.retired_message(name):
            continue
        tokens = []
        for token in arguments:
            if token in {"--", "|", ";", "&"}:
                break
            tokens.append(token)
        options = [token.strip("[]").split("=", 1)[0] for token in tokens]
        flags = {option for option in options if OPTION.fullmatch(option)}
        if not flags:
            continue
        help_text = command_help(name)
        choices = POSITIONAL_CHOICES.search(help_text)
        if choices and tokens[0] in choices[1].split(","):
            help_text = command_help(name, tokens[0])
        for flag in sorted(flags - set(OPTION.findall(help_text))):
            yield f"{number}: {name}: unknown option {flag}"


@pytest.fixture
def guidance_cli(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(PACKAGE))
    cli = load_module(PACKAGE / "cli.py", "pivan_cli_for_guidance")
    (tmp_path / "README.md").write_text("# Fixture\n")
    (tmp_path / "AGENTS.md").write_text("# Fixture guidance\n")
    (tmp_path / "epics").mkdir()

    @lru_cache(maxsize=None)
    def command_help(*args):
        result = run(PACKAGE, tmp_path, "--workspace", str(tmp_path), *args, "--help", PATH=os.defpath)
        assert result.returncode == 0, (args, result.stderr)
        return result.stdout

    return cli, command_help


def test_bundled_guidance_names_only_live_harness_commands_and_options(guidance_cli):
    files = [
        *(ROOT / "src-tauri/harness-skills/.agents/skills").rglob("*.md"),
        *(ROOT / "src-tauri/harness-prompts").rglob("*.md"),
        *(ROOT / "src-tauri/workspace-scaffold").rglob("*.md"),
        ROOT / "docs/cli/kanban.md",
        ROOT / "src-tauri/src/bundled_skills.rs",
    ]
    violations = [f"{path.relative_to(ROOT)}:{error}" for path in sorted(files)
                  for error in guidance_command_errors(path.read_text(encoding="utf-8"), *guidance_cli)]
    assert not violations, "Invalid pivan-harness references:\n" + "\n".join(violations)


def test_guidance_reference_scan_distinguishes_command_options_and_nested_options(guidance_cli):
    text = ('Use `pivan-harness imaginary-command <task>` or `pivan-harness task-start --body-file`.\n'
            '```bash\npivan-harness trace append <task>/trace.md \\\n  --stdin --not-a-flag\n```\n'
            '`pivan-harness trace append <task>/trace.md --bullet "literal --not-a-flag"`\n'
            '`pivan-harness help docs` explains why the old command refuses.\n')
    assert list(guidance_command_errors(text, *guidance_cli)) == [
        "1: imaginary-command: unknown command", "1: task-start: unknown option --body-file",
        "3: trace: unknown option --not-a-flag",
    ]


def test_bundled_v1_schema_keeps_known_contracts_and_allows_opaque_additions():
    schema = json.loads(SCHEMA.read_text())
    assert schema["$id"].endswith("src-tauri/harness-skills/.agents/skills/task/kanban.schema.json")
    assert schema["additionalProperties"] is True
    for name, definition in schema["$defs"].items():
        if definition.get("type") == "object":
            assert definition["additionalProperties"] is True, name
            assert definition["required"], name
    assert schema["$defs"]["scheduler"]["properties"]["stopRequested"]["type"] == ["boolean", "null"]
    assert schema["$defs"]["hitlGates"]["required"] == ["qaManualSmoke", "reviewPr"]
    assert schema["properties"]["schemaVersion"] == {"const": 1}
    assert schema["$defs"]["remoteCiCoverage"]["properties"]["version"] == {"const": 1}
    assert schema["$defs"]["mergeDelegation"]["properties"]["version"] == {"enum": [1, 2]}
    assert schema["$defs"]["mergeSession"]["required"] == [
        "rpcSessionId", "runId", "sessionPath", "taskIdentity", "submissionId", "pendingRefusal"]
    assert schema["$defs"]["remoteCiRequest"]["properties"]["mergeDelegation"]["$ref"] == "#/$defs/mergeDelegation"


def test_field_guide_matrix_covers_every_schema_root_property():
    schema = json.loads(SCHEMA.read_text())
    guide = (RH_TASK / "kanban-json-schema.md").read_text()
    matrix = guide.split("## Field-use and cardinality matrix", 1)[1].split("\n## ", 1)[0]
    handoff = {"handoffNextAction", "handoffResumePrompt", "handoffEvidence"}
    for name in set(schema["properties"]) - handoff - {"remoteCi"}:
        assert f"`{name}`" in matrix or f"`{name}[]`" in matrix, name
    assert "`remoteCi." in matrix


def test_validators_work_without_workspace_reference_copies(installed, tmp_path):
    workspace = tmp_path / "workspace"
    shutil.copytree(ROOT / "src-tauri/workspace-scaffold", workspace)
    assert not (workspace / "docs").exists()
    task = workspace / "epics/E0001-harness-improvements/T0001-example-completed"
    checklist = task / "checklist.md"
    valid = run(installed, tmp_path, "--workspace", str(workspace), "checklist", "verify", str(checklist))
    assert valid.returncode == 0, valid.stderr
    schema = json.loads(SCHEMA.read_text())
    record = dict.fromkeys(schema["required"])
    record.update(schemaVersion=1, classification={"workType": "test", "area": "kanban"},
                  currentLane="Done", substate="Complete",
                  allowedActions=[], forbiddenActions=[], stopConditions=[], repositories=[],
                  guardrails=[], transitions=[], warnings=[], historicalExecutionEvidence=[])
    (task / "kanban.json").write_text(json.dumps(record))
    valid_kanban = run(installed, tmp_path, "--workspace", str(workspace), "kanban-json-validate", str(workspace))
    assert valid_kanban.returncode == 0, valid_kanban.stdout + valid_kanban.stderr
    assert "files: 1" in valid_kanban.stdout
    checklist.write_text("malformed checklist\n")
    assert run(installed, tmp_path, "--workspace", str(workspace), "checklist", "verify", str(checklist)).returncode != 0
    (task / "kanban.json").write_text('{"schemaVersion": 999}')
    assert run(installed, tmp_path, "--workspace", str(workspace), "kanban-json-validate", str(task)).returncode != 0
