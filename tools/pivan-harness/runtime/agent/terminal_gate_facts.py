"""Fixed-module loader shared by lifecycle helpers.

The optional terminal-evidence report protocol that this module once validated was
retired in T1743; only the packaged-module loader remains.
"""
from functools import lru_cache
import importlib.util
from pathlib import Path
import sys


@lru_cache(maxsize=None)
def owner(name):
    # Only fixed packaged modules are callers, never declaration paths.
    spec = importlib.util.spec_from_file_location("gate_facts_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module
