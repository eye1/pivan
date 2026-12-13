from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath

import pytest

import task_retention_branch_rules as rules


EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
TASK = PurePosixPath("epics/E0001-first/T1459-first")
COLLISION = PurePosixPath("epics/E0002-second/T1459-second")
SAME_PAIR = PurePosixPath("epics/E0001-first/T1459-other")
CONTEXTS = {"repo": {"provider": "Owner/Repo"}, "alias": {"provider": "owner/repo"},
            "other": {"provider": "Owner/Other"}}
REF = "refs/heads/"


def association(task=TASK, name="repo", feature=None, base="main", **extra):
    return task, {"name": name, "featureBranch": feature, "baseBranch": base, **extra}


@pytest.mark.parametrize(("url", "expected"), [
    pytest.param("https://github.com/a/b.git", "a/b", id="https"),
    pytest.param("git@github.com:a/b.git", "a/b", id="scp"),
    pytest.param("ssh://git@github.com/a/b.git", "a/b", id="ssh"),
    pytest.param("https://GITHUB.COM/A-b/c_d", "A-b/c_d", id="case-and-literal-path"),
])
def test_provider_repository(url, expected):
    assert rules.provider_repository(url) == expected


@pytest.mark.parametrize("url", [
    "https://token@github.com/a/b", "https://evil.invalid/a/b", "/tmp/bare.git",
    "https://github.com/a/b?token=x", "ssh://other@github.com/a/b",
    "ssh://github.com/a/b", "ssh://git:secret@github.com/a/b", "https://github.com/a/b#fragment",
    "http://github.com/a/b", "ssh://git@github.com:22/a/b", "https://github.com:bad/a/b",
])
def test_provider_repository_refuses_unsupported_identity(url):
    with pytest.raises(ValueError) as refused:
        rules.provider_repository(url)
    assert str(refused.value) == "origin provider identity unavailable or unsupported"


@pytest.mark.parametrize("url", ["git@github.com:a", "https://github.com/a/b/c", "https://github.com/a/b%2Egit",
                                 "https://github.com/a/b/", "https://github.com//"])
def test_provider_repository_refuses_invalid_path(url):
    with pytest.raises(ValueError) as refused:
        rules.provider_repository(url)
    assert str(refused.value) == "invalid origin repository identity"


@pytest.mark.parametrize(("name", "expected"), [
    ("t1459-feature", {"T1459"}), ("feature/T1459/old", {"T1459"}), ("éT1459", {"T1459"}),
    ("unrelatedt1459", set()), ("t14590", set()), ("t1459word", set()),
    ("t1459-t1460", {"T1459", "T1460"}), ("x" * 1018 + "-t1459word", set()),
])
def test_delimited_task_name(name, expected):
    assert rules.task_tokens(name) == expected


def test_group_associations_combines_aliases_but_not_other_providers():
    first = association(feature="Literal", base="origin/Main")
    alias = association(name="alias", feature="t1459", base=None)
    colliding = association(COLLISION, "alias", "Literal", "trunk")
    independent = association(COLLISION, "other", "Literal", "default")
    groups, unresolved = rules.group_associations([
        first, alias, colliding, independent,
        association(name="unavailable", feature="known-feature", base="origin/known-base"),
        association(name=None, feature="known-feature", base=None),
        association(name="missing", feature=123, base="origin/"),
    ], CONTEXTS)
    assert groups == {
        "owner/repo": {"features": {"Literal": {TASK, COLLISION}, "t1459": {TASK}},
                       "tasks": {TASK: [first[1], alias[1]], COLLISION: [colliding[1]]},
                       "hints": {"T1459": {TASK, COLLISION}},
                       "pairs": {("E0001", "T1459"): {TASK}, ("E0002", "T1459"): {COLLISION}},
                       "bases": {"Main", "trunk"}},
        "owner/other": {"features": {"Literal": {COLLISION}}, "tasks": {COLLISION: [independent[1]]},
                        "hints": {"T1459": {COLLISION}}, "pairs": {("E0002", "T1459"): {COLLISION}},
                        "bases": {"default"}},
    }
    assert unresolved == {"known-feature": {"unavailable", None}, "known-base": {"unavailable"}}


@pytest.mark.parametrize("total", [0, 2, 64, 65])
def test_repository_names_include_pending_and_bound_unique_names(total):
    names = [f"repo-{i:02}" for i in range(total)]
    associations = [association(name=name) for name in reversed(names[:-1])]
    associations += associations + [association(name=""), association(name=None), association(name=123)]
    pending = set(names[-2:])
    if total == 65:
        with pytest.raises(ValueError, match="^configured branch repository bound exhausted$"):
            rules.repository_names(associations, pending)
    else:
        assert rules.repository_names(associations, pending) == names


def test_select_candidates_uses_only_live_exact_or_delimited_heads_in_inventory_order():
    groups, _ = rules.group_associations([
        association(name="alias", feature="custom"), association(feature="t1459-renamed"),
        association(feature="not-live"),
        association(name="missing", feature="unresolved"),
    ], CONTEXTS)
    inventories = {
        "other": {REF + "t1459-old": "a" * 40, REF + "custom": "b" * 40},
        "repo": {REF + branch: "a" * 40 for branch in [
            "t1459-old", "not1459", "custom", "Custom", "unresolved", "xt1459", "t1459-renamed",
        ]},
    }
    assert rules.select_candidates(inventories, CONTEXTS, groups) == [
        ("other", REF + "t1459-old"), ("repo", REF + "custom"), ("repo", REF + "t1459-old"),
        ("repo", REF + "t1459-renamed"),
    ]


@pytest.mark.parametrize(("branch", "records", "owner"), [
    pytest.param("Custom", [association(feature="Custom"), association(COLLISION)], TASK, id="exact-without-token"),
    pytest.param("old/e0002-t1459/t5555", [association(feature="old/e0002-t1459/t5555"), association(COLLISION)],
                 TASK, id="exact-over-incidental-tokens"),
    pytest.param("custom", [association(name="alias", feature="custom", custom="preserved"),
                 association(name="repo", feature="custom", base="origin/main"), association(base=None)],
                 TASK, id="exact-same-owner-aliases-ignore-unrelated-malformed-row"),
    pytest.param("repair/T1459/old", [association(feature="renamed")], TASK, id="legacy-short"),
    pytest.param("repair/t1459/T1459", [association()], TASK, id="one-distinct-short-id"),
    pytest.param("repair/e0002-T1459/old", [association(), association(COLLISION, "alias")],
                 COLLISION, id="qualified-resolves-short-collision"),
])
def test_candidate_repository_accepts(branch, records, owner):
    groups, unresolved = rules.group_associations(records, CONTEXTS)
    assert rules.candidate_repository("repo", REF + branch, "default", groups["owner/repo"], unresolved) == (
        owner, {**next(repo for task, repo in records if task == owner), "name": "repo", "featureBranch": branch},
    )


INCOMPLETE = "incomplete essential repository/competing identity; preserve"
SHARED = "default/base/shared branch excluded"
TOKENS = "conflicting/missing task-name tokens; preserve"
EPICS = "malformed/conflicting epic-qualified association; preserve"
AMBIGUOUS = "ambiguous repository-backed task-name association; preserve"
MISSING = "missing current repository/task association; preserve"
MALFORMED = "malformed essential current repository association; preserve"


@pytest.mark.parametrize(("branch", "records", "reason"), [
    pytest.param("custom", [association(feature="custom"), association(name="missing", feature="custom")],
                 INCOMPLETE, id="unresolved-feature"),
    pytest.param("default", [association(feature="default"), association(name="missing", base="origin/default")],
                 INCOMPLETE, id="unresolved-base-before-default"),
    pytest.param("default", [association(feature="default")], SHARED, id="current-default"),
    pytest.param("DEV/t1459", [association(feature="DEV/t1459")], SHARED, id="shared-prefix"),
    pytest.param("custom", [association(feature="custom"), association(COLLISION, "alias", base="origin/custom")],
                 "origin branch is a current shared base", id="same-origin-current-base"),
    pytest.param("custom", [association(feature="custom"), association(COLLISION, "alias", "custom")],
                 "ambiguous/shared current branch association (explicit full owners); preserve", id="multiple-exact-owners"),
    pytest.param("Custom", [association(feature="custom")], TOKENS, id="exact-feature-is-literal"),
    pytest.param("t1459-t1460", [association()], TOKENS, id="conflicting-short-ids"),
    pytest.param("e0001-t1459/e0002-t1459", [association()], TOKENS, id="multiple-distinct-pairs"),
    pytest.param("t1459-xt1460", [association()], TOKENS, id="embedded-extra-token"),
    pytest.param("t1459-t14590", [association()], TOKENS, id="overlong-extra-token"),
    pytest.param("t1459-t12", [association()], TOKENS, id="partial-extra-token"),
    pytest.param("e0001-feature-t1459", [association()], EPICS, id="nonadjacent-pair"),
    pytest.param("xe0001-t1459", [association()], EPICS, id="embedded-epic"),
    pytest.param("e00010-t1459", [association()], EPICS, id="overlong-epic"),
    pytest.param("e0001-t1459-e0002", [association()], EPICS, id="extra-epic-token"),
    pytest.param("t1459", [association(), association(COLLISION)], AMBIGUOUS, id="short-collision"),
    pytest.param("e0001-t1459", [association(), association(SAME_PAIR)], AMBIGUOUS, id="pair-collision"),
    pytest.param("t1460", [association()], MISSING, id="unbound-short-id"),
    pytest.param("e0002-t1459", [association(), association(COLLISION, "other")], MISSING, id="unbound-pair"),
    pytest.param("custom", [association(feature="custom", base=None)], MALFORMED, id="exact-missing-base"),
    pytest.param("t1459", [association(base=123)], MALFORMED, id="wrong-base-type"),
    pytest.param("t1459", [association(base="origin/")], MALFORMED, id="empty-normalized-base"),
    pytest.param("t1459", [association(feature=123)], MALFORMED, id="wrong-feature-type"),
    pytest.param("t1459", [association(), association(name="alias", base="branch")],
                 MALFORMED, id="conflicting-owner-bases"),
])
def test_candidate_repository_refuses(branch, records, reason):
    groups, unresolved = rules.group_associations(records, CONTEXTS)
    with pytest.raises(ValueError) as refused:
        rules.candidate_repository("repo", REF + branch, "default", groups["owner/repo"], unresolved)
    assert str(refused.value) == reason


@pytest.mark.parametrize(("values", "hours", "expected"), [
    ([], 1, []), ([0], 1, [0]), ([0, 1, 2, 3], 0, [0, 1, 2, 3]),
    ([0, 1, 2, 3], 1, [3, 0, 1, 2]), (list(range(5)), 1, [4, 0, 1, 2, 3]),
    (list(range(6)), 1, [1, 2, 3, 4, 5, 0]),
])
def test_hourly_rotation_uses_largest_coprime_stride(values, hours, expected):
    assert rules.hourly_rotation(values, EPOCH + timedelta(hours=hours)) == expected


@pytest.mark.parametrize(("count", "skipped", "hours", "start", "exhausted"), [
    (0, 0, 0, 0, False), (64, 0, 0, 0, False), (65, 1, 0, 0, False),
    (65, 0, 0, 0, True), (65, 0, 1, 64, True), (66, 1, 1, 64, True),
])
def test_window_filters_pending_sorts_rotates_and_caps(count, skipped, hours, start, exhausted):
    ordered = [("repo", f"{REF}name-{i:03}") for i in range(count)]
    live = ordered[:count - skipped]
    assert rules.candidate_window(ordered[::-1], set(ordered[count - skipped:]), EPOCH + timedelta(hours=hours)) == (
        (live[start:] + live[:start])[:64], exhausted,
    )


KEY = "a" * 64
ENTRY = {"task": str(TASK), "repository": "repo", "ref": REF + "custom", "at": "when",
         "head": "b" * 40, "state": "started"}


@pytest.mark.parametrize("records", [{}, {KEY: ENTRY}, {KEY: {**ENTRY, "state": "uncertain", "head": "a" * 64}}])
def test_journal_accepts_empty_started_and_uncertain(records):
    assert rules.validate_effects(records) is None


@pytest.mark.parametrize("records", [None, []])
def test_journal_refuses_non_object(records):
    with pytest.raises(ValueError, match="^invalid/bounded origin branch effect journal$"):
        rules.validate_effects(records)


def test_journal_record_limit():
    records = {f"{index:064x}": ENTRY for index in range(100000)}
    assert rules.validate_effects(records) is None
    records[KEY] = ENTRY
    with pytest.raises(ValueError, match="^invalid/bounded origin branch effect journal$"):
        rules.validate_effects(records)


@pytest.mark.parametrize(("key", "entry"), [
    (123, ENTRY), ("A" * 64, ENTRY), ("a" * 63, ENTRY), (KEY, []),
    (KEY, {"state": "succeeded"}), (KEY, {**ENTRY, "state": None}),
    (KEY, {**ENTRY, "head": "a" * 63}), (KEY, {**ENTRY, "head": "B" * 40}),
    (KEY, {**ENTRY, "task": None}), (KEY, {**ENTRY, "repository": ""}),
    (KEY, {**ENTRY, "ref": 1}), (KEY, {field: value for field, value in ENTRY.items() if field != "at"}),
])
def test_journal_refuses_corrupt_records(key, entry):
    with pytest.raises(ValueError) as refused:
        rules.validate_effects({key: entry})
    assert str(refused.value) == "corrupt origin branch effect journal; reconcile without resetting"


@pytest.mark.parametrize(("changes", "expected"), [
    ({}, True), ({"task": str(COLLISION)}, False), ({"repository": "alias"}, False),
    ({"ref": REF + "Custom"}, False), ({"resource": "worktree"}, False),
    ({"head": "c" * 40, "state": "retained", "remote": "other"}, True),
])
def test_reconciliation_matches_only_exact_origin_resource_identity(changes, expected):
    row = {**ENTRY, "resource": "origin-branch", **changes}
    assert rules.needs_reconciliation({}, row) is False
    assert rules.needs_reconciliation({"originBranchEffects": {KEY: ENTRY}}, row) is expected


@pytest.mark.parametrize("fields", [(), ("repository", "remote", "ref", "head", "closedAt", "eligibleAt", "generation",
                                           "state", "reason"), ("state", "reason")])
def test_public_projection_keeps_present_public_fields_in_contract_order(fields):
    values = {field: index for index, field in enumerate(fields)}
    assert list(rules.public({**dict(reversed(list(values.items()))), "origin": "private", "repo": {}}).items()) == list(values.items())
