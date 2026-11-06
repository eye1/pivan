"""Frozen legacy cohort representation/provenance, not active task alarms.

Runtime current-health/restart/order cases live at branch-health owners. Keep
original fixture bytes and the independent metadata/sentinel invariants readable.
"""
import subprocess
import sys

from fixtures import async_ci_native, current_ci_cohort as cohort


def test_current_fixture_is_valid_for_ordinary_app_startup(tmp_path):
    cohort.setup(tmp_path)
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--cli", "validate-harness"]
    result = subprocess.run(command, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                            capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr


def test_unrelated_intake_enrollment_is_not_a_fifth_oracle():
    data = cohort.load()
    unrelated = data["unrelatedRequest"]
    assert unrelated["requestId"] == "E0005-T1239-eye1-pivan-feature-d7e85460d77d65b5"
    assert all(unrelated not in c["remoteCi"]["activeRequests"] for c in data["contracts"].values())
