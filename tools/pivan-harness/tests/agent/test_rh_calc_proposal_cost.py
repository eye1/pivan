"""Unit + integration tests for rh-calc-proposal-cost.py."""
import importlib.util
import json
import subprocess
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-calc-proposal-cost.py"
FIXTURE = HARNESS_ROOT / "tests" / "fixtures" / "rh-calc-proposal-cost-example.json"

# Import module for direct function testing
spec = importlib.util.spec_from_file_location("calc", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

signed_number = mod.signed_number
signed_usd = mod.signed_usd
quantize_cost = mod.quantize_cost
normalize_entry = mod.normalize_entry
calculate = mod.calculate
to_markdown = mod.to_markdown
decimal_from_value = mod.decimal_from_value


# ============================================================================
# Pure helpers
# ============================================================================

class TestSignedNumber(unittest.TestCase):
    def test_positive(self):
        self.assertEqual(signed_number(Decimal("42")), "+42")

    def test_negative(self):
        self.assertEqual(signed_number(Decimal("-15")), "-15")

    def test_zero(self):
        self.assertEqual(signed_number(Decimal("0")), "0")

    def test_large(self):
        self.assertEqual(signed_number(Decimal("1234")), "+1234")


class TestSignedUSD(unittest.TestCase):
    def test_positive(self):
        result = signed_usd(Decimal("0.00168000"))
        self.assertTrue(result.startswith("+$"))
        self.assertIn("0.00168000", result)

    def test_negative(self):
        result = signed_usd(Decimal("-0.00042000"))
        self.assertTrue(result.startswith("-$"))

    def test_zero(self):
        result = signed_usd(Decimal("0"))
        self.assertIn("$0.00000000", result)
        self.assertFalse(result.startswith("+"))
        self.assertFalse(result.startswith("-"))


class TestQuantizeCost(unittest.TestCase):
    def test_rounds_half_up(self):
        # DISPLAY_PLACES = 7 decimal places. 0.00000005 rounds up to 0.0000001
        self.assertEqual(quantize_cost(Decimal("0.00000005")), "0.0000001")

    def test_exact(self):
        self.assertEqual(quantize_cost(Decimal("0.0016800")), "0.0016800")

    def test_custom_places(self):
        # 3 decimal places: 0.00168 → 0.002
        self.assertEqual(quantize_cost(Decimal("0.00168"), Decimal("0.001")), "0.002")

    def test_rounds_down(self):
        self.assertEqual(quantize_cost(Decimal("0.00000004")), "0.0000000")


# ============================================================================
# decimal_from_value
# ============================================================================

class TestDecimalFromValue(unittest.TestCase):
    def test_int(self):
        self.assertEqual(decimal_from_value(42, "from", 2), Decimal("42"))

    def test_str_number(self):
        self.assertEqual(decimal_from_value("42", "from", 2), Decimal("42"))

    def test_float_integer(self):
        self.assertEqual(decimal_from_value(42.0, "to", 0), Decimal("42"))

    def test_bool_fails(self):
        with self.assertRaises(SystemExit):
            decimal_from_value(True, "from", 0)

    def test_none_fails(self):
        with self.assertRaises(SystemExit):
            decimal_from_value(None, "from", 0)

    def test_non_integer_float_fails(self):
        with self.assertRaises(SystemExit):
            decimal_from_value(1.5, "to", 0)


# ============================================================================
# normalize_entry
# ============================================================================

class TestNormalizeEntry(unittest.TestCase):
    def test_missing_change_defaults(self):
        result = normalize_entry({"tier": "T3", "from": 10, "to": 5}, 0)
        self.assertEqual(result["change"], "Unspecified change")

    def test_missing_file_defaults(self):
        result = normalize_entry({"tier": "T3", "from": 10, "to": 5}, 0)
        self.assertEqual(result["file"], "(unspecified file)")

    def test_negative_token_delta(self):
        """Token reduction → negative delta."""
        result = normalize_entry({"tier": "T1", "from": 200, "to": 100, "change": "trim"}, 0)
        self.assertEqual(result["tokenDelta"], -100)
        self.assertEqual(result["tokenDeltaDisplay"], "-100")
        self.assertTrue(result["sessionCostDeltaDisplay"].startswith("-$"))

    def test_zero_token_delta(self):
        result = normalize_entry({"tier": "T2", "from": 50, "to": 50, "change": "refactor"}, 0)
        self.assertEqual(result["tokenDelta"], 0)
        self.assertEqual(result["tokenDeltaDisplay"], "0")


# ============================================================================
# calculate
# ============================================================================

class TestCalculate(unittest.TestCase):
    def test_empty_entries_fails(self):
        with self.assertRaises(SystemExit):
            calculate({"entries": []})

    def test_multiple_entries_sums_correctly(self):
        payload = {
            "entries": [
                {"tier": "T1", "from": 100, "to": 130, "change": "add rule"},
                {"tier": "T3", "from": 200, "to": 180, "change": "trim"},
            ]
        }
        result = calculate(payload)
        self.assertEqual(result["totals"]["tokenDelta"], 10)  # +30 + -20 = 10
        self.assertEqual(len(result["entries"]), 2)

    def test_single_entry_totals_match(self):
        payload = {"entries": [{"tier": "T2", "from": 100, "to": 135, "change": "test"}]}
        result = calculate(payload)
        self.assertEqual(result["totals"]["tokenDelta"], 35)
        self.assertEqual(result["entries"][0]["tokenDelta"], 35)


# ============================================================================
# to_markdown
# ============================================================================

class TestToMarkdown(unittest.TestCase):
    def test_multiple_entries(self):
        result = calculate({
            "entries": [
                {"tier": "T2", "from": 100, "to": 120, "change": "add", "file": "f1"},
                {"tier": "T3", "from": 50, "to": 30, "change": "remove", "file": "f2"},
            ]
        })
        md = to_markdown(result)
        self.assertIn("| add | `f1` | T2 | +20 tokens |", md)
        self.assertIn("| remove | `f2` | T3 | -20 tokens |", md)
        self.assertIn("**Cost estimate:**", md)


# ============================================================================
# Integration / subprocess tests
# ============================================================================

class TestIntegration(unittest.TestCase):
    def run_script(self, *args, input_text=None):
        return subprocess.run(
            ["python3", str(SCRIPT), *args],
            input=input_text,
            text=True,
            capture_output=True,
            check=False,
        )

    # --- Happy path ---

    def test_json_output_from_fixture(self):
        completed = self.run_script(str(FIXTURE))
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["totals"]["tokenDelta"], 70)
        self.assertEqual(payload["totals"]["sessionCostDelta"], "0.00168000")
        self.assertEqual(payload["totals"]["sessionCostDeltaDisplay"], "+$0.00168000/session")

    def test_markdown_output(self):
        completed = self.run_script(str(FIXTURE), "--format", "markdown")
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIn("**Cost estimate:**", completed.stdout)
        self.assertIn("+35 tokens", completed.stdout)
        self.assertIn("Session cost delta: computed by `pivan-harness calc-proposal-cost ...` = +$0.00168000/session", completed.stdout)

    def test_stdin_input(self):
        completed = self.run_script("--stdin", input_text=FIXTURE.read_text())
        self.assertEqual(completed.returncode, 0, completed.stderr)
        payload = json.loads(completed.stdout)
        self.assertEqual(payload["entries"][0]["tokenDelta"], 35)

    # --- Error paths ---

    def test_invalid_tier_fails(self):
        bad_payload = {"entries": [{"change": "bad", "file": "x", "tier": "T9", "from": 1, "to": 2}]}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            json.dump(bad_payload, h)
            path = h.name
        completed = self.run_script(path)
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("tier must be one of", completed.stderr)

    def test_non_integer_tokens_fail(self):
        bad_payload = {"entries": [{"change": "bad", "file": "x", "tier": "T2", "from": 1.5, "to": 2}]}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            json.dump(bad_payload, h)
            path = h.name
        completed = self.run_script(path)
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("must be an integer token count", completed.stderr)

    def test_no_input_no_stdin_fails(self):
        completed = self.run_script()
        self.assertNotEqual(completed.returncode, 0)

    def test_invalid_json_fails(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            h.write("not json {{{")
            path = h.name
        completed = self.run_script(path)
        self.assertNotEqual(completed.returncode, 0)
        self.assertIn("invalid JSON", completed.stderr)

    def test_empty_entries_fails(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            json.dump({"entries": []}, h)
            path = h.name
        completed = self.run_script(path)
        self.assertNotEqual(completed.returncode, 0)

    def test_missing_entries_field_fails(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            json.dump({"something": "else"}, h)
            path = h.name
        completed = self.run_script(path)
        self.assertNotEqual(completed.returncode, 0)

    def test_negative_delta_works(self):
        """Token reduction should succeed with negative signed display."""
        payload = {"entries": [{"tier": "T1", "from": 200, "to": 100, "change": "trim prose"}]}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as h:
            json.dump(payload, h)
            path = h.name
        completed = self.run_script(path)
        self.assertEqual(completed.returncode, 0)
        result = json.loads(completed.stdout)
        self.assertEqual(result["totals"]["tokenDelta"], -100)
        self.assertTrue(result["totals"]["sessionCostDeltaDisplay"].startswith("-$"))


if __name__ == "__main__":
    unittest.main()
