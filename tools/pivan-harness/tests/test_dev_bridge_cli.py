"""Portable enrollment of the bridge wrapper's help, payload and failure contracts."""
# Keep the unittest classes intact so the standalone script entry points run the same cases.
from scripts.tests.test_dev_bridge_help_cli import BridgeDispatch as TestBridgeDispatch  # noqa: F401
from scripts.tests.test_dev_bridge_help_cli import BridgeHelp as TestBridgeHelp  # noqa: F401
from scripts.tests.test_rendering_status_cli import RenderingStatusCli as TestRenderingStatusCli  # noqa: F401
