from functools import lru_cache
import importlib.util
from pathlib import Path
import sys


@lru_cache(maxsize=None)
def owner(name):
    spec = importlib.util.spec_from_file_location("gate_facts_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module
