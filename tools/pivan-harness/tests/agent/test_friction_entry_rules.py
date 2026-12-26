import json
from pathlib import Path

import pytest

from friction_entry_rules import entry_blocks


CASES = json.loads((Path(__file__).resolve().parents[4] / "test-fixtures/friction-entries.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_entry_block_count_matches_card_and_cockpit(case):
    assert len(list(entry_blocks(case["content"]))) == case["count"]


@pytest.mark.parametrize(("content", "count"), [
    pytest.param("### 2026-12-09 10:00 — Broken\r", 0, id="bare-cr-is-not-an-ending"),
    pytest.param("# Intro\r### 2026-12-09 10:00 — Hidden", 0, id="bare-cr-does-not-split-lines"),
    pytest.param("### 2026-12-09 10:00 — \x1cTitle", 1, id="python-only-whitespace"),
])
def test_entry_blocks_use_rust_line_and_whitespace_rules(content, count):
    assert len(list(entry_blocks(content))) == count
