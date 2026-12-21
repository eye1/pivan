import pytest

import workspace_publish_rules as rules
from workspace_publish_rules import Refusal


COMMIT = "a" * 40
PARENT = "b" * 40
MARKED = "Message\n\n" + rules.MARKER + "a" * 32


@pytest.mark.parametrize("value, parts", [
    ("leaf.md", ("leaf.md",)),
    ("folder with spaces/[literal]é", ("folder with spaces", "[literal]é")),
    (":(glob)*", (":(glob)*",)),
    ("-leading", ("-leading",)),
    (".gitkeep", (".gitkeep",)),
    (".", ()),
    ("", None), ("/root", None), ("./x", None), ("a//b", None),
    ("a/", None), ("a/../b", None), (".git/index", None), ("x/.git/y", None),
    ("a\x00b", None), ("a\nb", None), ("a\rb", None),
])
def test_literal_path(value, parts):
    if parts is None:
        with pytest.raises(Refusal):
            rules.literal_parts(value)
    else:
        assert rules.literal_parts(value) == parts


def test_selection_keeps_first_occurrence_and_requires_at_least_one_path():
    assert rules.unique_selection(["b", "a", "b", "c", "a"]) == ["b", "a", "c"]
    with pytest.raises(Refusal):
        rules.unique_selection([])


@pytest.mark.parametrize("key", [
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_SHALLOW_FILE", "GIT_REPLACE_REF_BASE",
    "GIT_NO_REPLACE_OBJECTS", "GIT_GRAFT_FILE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
    "GIT_CONFIG", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_SOMETHING_NEW",
])
def test_redirecting_environment_keys(key):
    rules.require_safe_environment({"GIT_OPTIONAL_LOCKS": "0", "GIT_LITERAL_PATHSPECS": "1", key: ""})
    with pytest.raises(Refusal):
        rules.require_safe_environment({key: "1"})


@pytest.mark.parametrize("raw, selected, candidates", [
    ("R  new\x00old\x00 M another\x00", ["old", "new"], None),
    (" C new\x00old\x00", ["other"], None),
    (" D old\x00?? new\x00?? another\x00", ["old"], {"new", "another"}),
    ("D  old\x00?? new\x00", ["new"], {"new"}),
    (" D old\x00?? new\x00", ["old", "new"], None),
    (" D old\x00?? new\x00", ["other"], None),
    ("?? new\x00", ["new"], None),
])
def test_porcelain_rename_probe_candidates(raw, selected, candidates):
    assert rules.rename_probe_candidates(raw.split("\x00"), selected) == candidates


@pytest.mark.parametrize("kind", ["R ", " C"])
@pytest.mark.parametrize("selected", [["old"], ["new"]])
def test_porcelain_requires_both_rename_or_copy_endpoints(kind, selected):
    with pytest.raises(Refusal):
        rules.rename_probe_candidates([kind + " new", "old", ""], selected)


@pytest.mark.parametrize("status, selected, refused", [
    ("R100", ["old"], True), ("C060", ["new"], True),
    ("R100", ["new", "old"], False), ("C060", ["other"], False),
])
def test_name_status_requires_complete_selected_renames(status, selected, refused):
    raw = "M\x00another\x00" + status + "\x00old\x00new\x00A\x00addition\x00"
    if refused:
        with pytest.raises(Refusal):
            rules.require_rename_endpoints(raw.split("\x00"), selected)
    else:
        rules.require_rename_endpoints(raw.split("\x00"), selected)


@pytest.mark.parametrize("fn,value,allowed", [
    (rules.require_recovery_sha, COMMIT, True), (rules.require_recovery_sha, "b" * 64, True),
    (rules.require_recovery_sha, COMMIT[:12], False), (rules.require_recovery_sha, COMMIT.upper(), False),
    (rules.recovery_parent, [COMMIT, PARENT], True), (rules.recovery_parent, [COMMIT], False),
    (rules.recovery_parent, [COMMIT, PARENT, PARENT], False), (rules.require_publication_marker, MARKED, True),
    (rules.require_publication_marker, MARKED + "\nOther", True), (rules.require_publication_marker, "unmarked", False),
    (rules.require_publication_marker, "prefix " + MARKED.splitlines()[-1], False),
    (rules.require_publication_marker, MARKED + "x", False),
])
def test_recovery_commit_gates(fn, value, allowed):
    if allowed:
        assert fn(value) == (PARENT if fn is rules.recovery_parent else None)
    else:
        with pytest.raises(Refusal):
            fn(value)


@pytest.mark.parametrize("selection, allowed", [(None, True), (["b", "a"], True), (["a"], False), (["a", "b", "c"], False)])
def test_recovery_selection(selection, allowed):
    paths = ["a", "b", ""]
    if allowed:
        rules.require_original_selection(paths, selection)
    else:
        with pytest.raises(Refusal):
            rules.require_original_selection(paths, selection)


@pytest.mark.parametrize("fn", [rules.require_resume_head, rules.require_resume_parent, rules.require_published_ancestry])
def test_exact_ancestry_rules(fn):
    fn(COMMIT, COMMIT)
    with pytest.raises(Refusal):
        fn(COMMIT, PARENT)


@pytest.mark.parametrize("fn,args,action", [
    (rules.require_safe_environment, ({"GIT_INDEX_FILE": "1"},), "Unset GIT_INDEX_FILE"),
    (rules.unique_selection, ([],), "explicit nonempty file selection"),
    (rules.literal_parts, ("/root",), "literal workspace-relative file paths"),
    (rules.require_rename_endpoints, (["R100", "old", "new", ""], ["old"]), "both exact endpoints"),
    (rules.require_recovery_sha, (COMMIT[:12],), "full original commit SHA"),
    (rules.require_publication_marker, ("unmarked",), "reconcile via the normal workflow"),
    (rules.require_original_selection, (["a", "b", ""], ["a"]), "original commit's exact changed paths"),
    (rules.require_resume_parent, (COMMIT, PARENT), "do not republish ancestry"),
])
def test_operator_wording(fn, args, action):
    with pytest.raises(Refusal) as refusal:
        fn(*args)
    assert action in str(refusal.value)


@pytest.mark.parametrize("pushed, uncertain, commit, expected", [
    (True, False, COMMIT, "unknown"), (True, False, None, "unknown"),
    (False, True, COMMIT, "unknown"), (False, True, None, "unknown"),
    (False, False, COMMIT, "local"), (False, False, None, "refused"),
])
def test_exception_state(pushed, uncertain, commit, expected):
    assert rules.exception_state(pushed, uncertain, commit) == expected


def test_exception_detail_retains_push_diagnostics_and_bounds_output():
    assert rules.exception_detail("client refused", OSError("readback refused")) == "client refused\nreadback refused"
    assert rules.exception_detail(None, ValueError("a" * 2410)) == "a" * 2400


def test_noop_provenance_and_detail():
    items = [rules.noop_provenance_item("known", COMMIT.encode() + b"\x00subject"),
             rules.noop_provenance_item("missing", b""), rules.noop_provenance_item("invalid", b"short\x00subject")]
    assert items == [
        {"path": "known", "commit": COMMIT, "subject": "subject", "remoteConfirmed": True},
        {"path": "missing", "commit": None, "subject": None, "remoteConfirmed": None},
        {"path": "invalid", "commit": None, "subject": None, "remoteConfirmed": None},
    ]
    assert rules.noop_detail(items) == (
        f"Selected working files equal HEAD; no commit or push created. 'known': {COMMIT} — subject (confirmed on origin/main); "
        "'missing': history unavailable; 'invalid': history unavailable"
    )
