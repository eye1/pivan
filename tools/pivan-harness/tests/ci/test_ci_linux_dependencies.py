"""Enroll portable installer fixtures in normal harness pytest (including local CI)."""
from scripts.tests.test_prepare_ci_linux_deps import DependencySetupTests, SourceCopyTests  # noqa: F401
from scripts.tests.test_rust_ci_setup import CoordinatorProcessTests, ResultObservationTests  # noqa: F401
