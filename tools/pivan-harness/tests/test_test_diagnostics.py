"""Routine timing visibility must not override explicit pytest diagnostic options."""
from types import SimpleNamespace

import pytest

from conftest import pytest_configure


@pytest.mark.parametrize("selected,expected", [(None, 30), (0, 0), (7, 7)])
def test_default_duration_summary_preserves_explicit_options(selected, expected):
    config = SimpleNamespace(option=SimpleNamespace(durations=selected))
    pytest_configure(config)
    assert config.option.durations == expected
