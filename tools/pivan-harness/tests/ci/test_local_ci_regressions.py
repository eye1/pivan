"""Expose independent script cases to portable pytest's existing worksteal pool.

Import the original unittest classes rather than wrapping a whole module in one
child. Their per-method setUp/addCleanup, subtests, subprocesses and skip gates
remain owned by scripts/tests; standalone unittest commands still work.
"""

from scripts.tests.test_ci_path_classifier import TestCiPathClassifier
from scripts.tests.test_release_metadata import TestReleaseMetadata, TestReleaseGitDispatch
from scripts.tests.test_installer_python import TestInstallerPython
from scripts.tests.test_local_ci_environment import TestLocalCiEnvironment
from scripts.tests.test_local_ci_focused import (
    TestFocusedCommand,
    TestPortableDiagnostics,
    TestStageTimings,
)
from scripts.tests.test_rust_test_timing import RustTimingTests
from scripts.tests.test_local_ci_scratch import TestLocalCiScratch
from scripts.tests.test_local_ci_toolchain import TestLocalCiToolchain
from scripts.tests.test_local_full_ci_applicability import (
    TestLocalCiBytecodeIntegration,
    TestLocalFullCiApplicability,
)
