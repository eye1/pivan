#!/usr/bin/env python3
"""
Deterministically calculate E0001 proposal cost from structured token counts.

Usage:
    python3 scripts/agent/rh-calc-proposal-cost.py <input.json>
    python3 scripts/agent/rh-calc-proposal-cost.py <input.json> --format markdown
    python3 scripts/agent/rh-calc-proposal-cost.py --stdin --format markdown

Input JSON shape:
{
  "entries": [
    {
      "change": "Add script-usage rule to proposal gate",
      "file": ".agents/skills/rh-task/SKILL.md",
      "tier": "T2",
      "from": 1200,
      "to": 1235
    }
  ]
}
"""

from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal, ROUND_HALF_UP, getcontext
from pathlib import Path
from typing import Any

getcontext().prec = 28

CACHE_READ_RATE = Decimal("0.0000003")
TIER_TURNS = {
    "T1": 100,
    "T2": 80,
    "T3": 20,
}
DISPLAY_PLACES = Decimal("0.0000001")
SESSION_PLACES = Decimal("0.00000001")


def fail(message: str) -> None:
    print(json.dumps({"error": message}, indent=2), file=sys.stderr)
    raise SystemExit(1)


def decimal_from_value(value: Any, field_name: str, index: int) -> Decimal:
    if isinstance(value, bool) or value is None:
        fail(f"entries[{index}].{field_name} must be a number")
    if isinstance(value, (int, str)):
        raw = str(value)
    elif isinstance(value, float):
        if not value.is_integer():
            fail(f"entries[{index}].{field_name} must be an integer token count")
        raw = str(int(value))
    else:
        fail(f"entries[{index}].{field_name} must be a number")

    try:
        parsed = Decimal(raw)
    except Exception as exc:  # pragma: no cover - defensive
        fail(f"entries[{index}].{field_name} is invalid: {exc}")

    if parsed != parsed.to_integral_value():
        fail(f"entries[{index}].{field_name} must be an integer token count")
    return parsed


def read_input(path: str | None, use_stdin: bool) -> dict[str, Any]:
    if use_stdin:
        raw = sys.stdin.read()
        source = "stdin"
    else:
        if not path:
            fail("provide <input.json> or use --stdin")
        source = path
        raw = Path(path).read_text()

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        fail(f"invalid JSON from {source}: {exc}")

    if not isinstance(payload, dict):
        fail("top-level JSON must be an object")
    return payload


def quantize_cost(value: Decimal, places: Decimal = DISPLAY_PLACES) -> str:
    return format(value.quantize(places, rounding=ROUND_HALF_UP), "f")


def signed_number(value: Decimal) -> str:
    integral = str(abs(int(value)))
    if value > 0:
        return f"+{integral}"
    if value < 0:
        return f"-{integral}"
    return integral


def signed_usd(value: Decimal, places: Decimal = SESSION_PLACES) -> str:
    sign = "+" if value > 0 else "-" if value < 0 else ""
    return f"{sign}${quantize_cost(abs(value), places)}/session"


def normalize_entry(entry: Any, index: int) -> dict[str, Any]:
    if not isinstance(entry, dict):
        fail(f"entries[{index}] must be an object")

    tier = entry.get("tier")
    if tier not in TIER_TURNS:
        fail(f"entries[{index}].tier must be one of: {', '.join(TIER_TURNS)}")

    from_tokens = decimal_from_value(entry.get("from"), "from", index)
    to_tokens = decimal_from_value(entry.get("to"), "to", index)
    token_delta = to_tokens - from_tokens
    turns_in_scope = Decimal(TIER_TURNS[tier])
    session_cost_delta = token_delta * CACHE_READ_RATE * turns_in_scope

    return {
        "change": str(entry.get("change") or "Unspecified change"),
        "file": str(entry.get("file") or "(unspecified file)"),
        "tier": tier,
        "fromTokens": int(from_tokens),
        "toTokens": int(to_tokens),
        "tokenDelta": int(token_delta),
        "turnsInScope": TIER_TURNS[tier],
        "ratePerToken": quantize_cost(CACHE_READ_RATE),
        "sessionCostDelta": quantize_cost(session_cost_delta, SESSION_PLACES),
        "tokenDeltaDisplay": signed_number(token_delta),
        "sessionCostDeltaDisplay": signed_usd(session_cost_delta),
    }


def calculate(payload: dict[str, Any]) -> dict[str, Any]:
    entries = payload.get("entries")
    if not isinstance(entries, list) or not entries:
        fail("entries must be a non-empty array")

    normalized = [normalize_entry(entry, index) for index, entry in enumerate(entries)]

    total_token_delta = sum(item["tokenDelta"] for item in normalized)
    total_session_cost = sum(Decimal(item["sessionCostDelta"]) for item in normalized)

    return {
        "model": "Claude Sonnet cache-read cost model",
        "cacheReadRate": quantize_cost(CACHE_READ_RATE),
        "tierTurns": TIER_TURNS,
        "entries": normalized,
        "totals": {
            "tokenDelta": total_token_delta,
            "sessionCostDelta": quantize_cost(total_session_cost, SESSION_PLACES),
            "tokenDeltaDisplay": signed_number(Decimal(total_token_delta)),
            "sessionCostDeltaDisplay": signed_usd(total_session_cost),
        },
    }


def to_markdown(result: dict[str, Any]) -> str:
    lines = [
        "**Cost estimate:**",
        "",
        "| Change | File | Tier | Token delta |",
        "|---|---|---|---|",
    ]
    for entry in result["entries"]:
        lines.append(f"| {entry['change']} | `{entry['file']}` | {entry['tier']} | {entry['tokenDeltaDisplay']} tokens |")

    lines.extend([
        "",
        f"Session cost delta: computed by `python3 scripts/agent/rh-calc-proposal-cost.py ...` = {result['totals']['sessionCostDeltaDisplay']}",
        "Clarity impact: <fill manually>",
        "Operator time delta: <fill manually>",
        "Decision: <fill manually>",
    ])
    return "\n".join(lines) + "\n"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Calculate deterministic E0001 proposal cost from structured token counts")
    parser.add_argument("input", nargs="?", help="Path to input JSON file")
    parser.add_argument("--stdin", action="store_true", help="Read input JSON from stdin")
    parser.add_argument("--format", choices=["json", "markdown"], default="json", help="Output format")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    payload = read_input(args.input, args.stdin)
    result = calculate(payload)

    if args.format == "markdown":
        sys.stdout.write(to_markdown(result))
    else:
        json.dump(result, sys.stdout, indent=2)
        sys.stdout.write("\n")


if __name__ == "__main__":
    main()
