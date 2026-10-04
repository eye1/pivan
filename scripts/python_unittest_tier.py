"""Explicit child-unittest selection for the portable pytest owner.

Bare unittest still runs all tests. Qualification is scheduling, never a skip or
retry; the exhaustive tier always loads the complete retained module suite.
"""
from __future__ import annotations

import argparse
import json
import sys
import unittest

TIERS = ("routine", "exhaustive")
QUALIFICATION_ATTRIBUTE = "pivan_python_qualification"


def qualification(test):
    """Keep an expensive child method in exhaustive qualification."""
    setattr(test, QUALIFICATION_ATTRIBUTE, True)
    return test


def cases(suite):
    for child in suite:
        if isinstance(child, unittest.TestSuite):
            yield from cases(child)
        else:
            yield child


def is_qualification(case):
    return bool(getattr(getattr(case, case._testMethodName), QUALIFICATION_ATTRIBUTE, False))


def select(suite, tier):
    if tier not in TIERS:
        raise ValueError(f"Unknown Python tier: {tier}")
    inventory = list(cases(suite))
    selected = [case for case in inventory if tier == "exhaustive" or not is_qualification(case)]
    return unittest.TestSuite(selected), {
        "tier": tier, "total": len(inventory), "selected": len(selected),
        "qualification": sum(is_qualification(case) for case in inventory),
        "ids": [case.id() for case in selected],
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tier", choices=TIERS, required=True)
    parser.add_argument("--module", required=True)
    parser.add_argument("--list-json", action="store_true")
    args = parser.parse_args(argv)
    suite, inventory = select(unittest.defaultTestLoader.loadTestsFromName(args.module), args.tier)
    if args.list_json:
        print(json.dumps(inventory, sort_keys=True))
        return 0
    print("Python child selection: " + json.dumps({key: value for key, value in inventory.items() if key != "ids"}), flush=True)
    if not inventory["selected"]:
        print("Empty Python child selection; no coverage executed", file=sys.stderr)
        return 5
    result = unittest.TextTestRunner(verbosity=1).run(suite)
    print("Python child outcome: " + json.dumps({
        "tier": args.tier, "total": inventory["total"], "selected": inventory["selected"],
        "ran": result.testsRun, "skipped": len(result.skipped),
        "failure_events": len(result.failures), "error_events": len(result.errors),
    }), flush=True)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    raise SystemExit(main())
