import ast
from pathlib import Path

import pytest


HARNESS = Path(__file__).resolve().parents[1]
RULE = (
    "ADR 0014: durable files are replaced atomically; use atomic_write.write_atomic "
    "(managed_tools.py: its private atomic write, _write_executable)."
)


def open_mode_violation(call):
    function = call.func
    if isinstance(function, ast.Name) and function.id == "open":
        position = 1
    elif isinstance(function, ast.Attribute) and function.attr == "open":
        owner = function.value.id if isinstance(function.value, ast.Name) else None
        if owner in {"os", "tempfile", "shutil"}:
            return None
        position = 1 if owner in {"builtins", "io"} else 0
    else:
        return None

    mode = next((kw.value for kw in call.keywords if kw.arg == "mode"), None)
    if mode is None:
        mode = next((arg for arg in call.args[:position + 1] if isinstance(arg, ast.Starred)), None)
    if mode is None and len(call.args) > position:
        mode = call.args[position]
    if mode is None:
        mode = next((kw.value for kw in call.keywords if kw.arg is None), None)
    if mode is not None and not (
        isinstance(mode, ast.Constant) and isinstance(mode.value, str) and not set(mode.value) & set("wx+")
    ):
        return f"{ast.unparse(function)}(mode={ast.unparse(mode)})"
    return None


def violations(path, source):
    result = []
    for node in ast.walk(ast.parse(source, filename=str(path))):
        if not isinstance(node, ast.Call):
            continue
        function = node.func
        if isinstance(function, ast.Attribute) and function.attr in {"write_text", "write_bytes", "truncate"}:
            form = f".{function.attr}()"
        else:
            form = open_mode_violation(node)
        if form:
            result.append((node.lineno, form))
    return [f"{path}:{line}: {form} — {RULE}" for line, form in sorted(result)]


def test_production_harness_has_no_in_place_durable_writes():
    failures = [
        violation
        for path in sorted(HARNESS.rglob("*.py"))
        if "tests" not in path.relative_to(HARNESS).parts
        for violation in violations(path.relative_to(HARNESS.parent.parent), path.read_bytes())
    ]
    assert not failures, "\n" + "\n".join(failures)


@pytest.mark.parametrize(("source", "form"), [
    ("p.write_text(s)", ".write_text()"),
    ("p.write_bytes(b)", ".write_bytes()"),
    ("get_stream().truncate(0)", ".truncate()"),
    ("open(p, 'w')", "open(mode='w')"),
    ("open(p, mode='r+')", "open(mode='r+')"),
    ("builtins.open('state', 'w')", "builtins.open(mode='w')"),
    ("io.open(p, 'xb')", "io.open(mode='xb')"),
    ("io.open(p, mode='w')", "io.open(mode='w')"),
    ("p.open('a+')", "p.open(mode='a+')"),
    ("p.open(mode='x')", "p.open(mode='x')"),
    ("obj.path().open('wb')", "obj.path().open(mode='wb')"),
    ("open(p, selected)", "open(mode=selected)"),
    ("io.open(p, 1)", "io.open(mode=1)"),
    ("p.open(mode=f'{selected}')", "p.open(mode=f'{selected}')"),
    ("open(p, *args)", "open(mode=*args)"),
    ("p.open(**kwargs)", "p.open(mode=kwargs)"),
])
def test_forbidden_forms_report_source_and_fix(source, form):
    assert violations("fixture.py", f"\n{source}\n") == [
        f"fixture.py:2: {form} — ADR 0014: durable files are replaced atomically; "
        "use atomic_write.write_atomic (managed_tools.py: its private atomic write, _write_executable)."
    ]


@pytest.mark.parametrize("source", [
    "open(p)", "p.open()", "open(p, 'rb')", "io.open(p, mode='r')", "p.open('a')",
    "builtins.open('state', 'rb')",
    "os.open(p, flags)", "os.fdopen(fd, 'wb')", "tempfile.TemporaryFile(mode='w+b')",
    "shutil.copyfile(src, dst)", "p.write_textual(x)", "p.truncate_preview()",
    "p.write_bytes_later", "label = 'p.write_text(s)'",
])
def test_allowed_forms(source):
    assert violations("fixture.py", source) == []
