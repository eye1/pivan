import importlib.util
import os
import sys
from pathlib import Path

import checklist_rules


def selected_checklist_rules():
    own_root = Path(__file__).resolve().parents[1]
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", own_root))
    if runtime_root.resolve() == own_root:
        return checklist_rules
    path = runtime_root / "agent" / "checklist_rules.py"
    spec = importlib.util.spec_from_file_location("selected_checklist_rules", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def workspace_root() -> Path:
    return Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
