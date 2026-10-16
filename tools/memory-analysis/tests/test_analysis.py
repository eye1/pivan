import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import memory_analysis as m

MALLOC = b'1 call for 32 bytes: 0x123 PRIVATE-CANARY JSC::ArrayBuffer::tryCreate | 0x456 (libsystem_malloc.dylib) malloc\n'
VM = b'2 calls for 64 bytes: 0x123 TFileDataReference::Map | 0x456 (libsystem_kernel.dylib) mmap\n'
GC_JSON = b'4 calls for 128 bytes: WebCore::fulfillPromiseWithJSON JSC::JSONParse JSC::LocalAllocator::allocateSlowCase | 0x456 (libsystem_malloc.dylib) malloc\n'
VMMAP = 'PRIVATE-CANARY\nREGION TYPE VIRTUAL RESIDENT DIRTY SWAPPED REGIONS\nWebKit Malloc 10M 8M 6M 0K 12\nWebKit Malloc (reserved) 2M 0K 0K 0K 1\nTOTAL 12M 8M 6M 0K 13\n'
FOOTPRINT = 'Dirty Clean Reclaimable Regions Category\n1.2 MB 3 KB 0 B 2 WebKit Malloc\n0 B 1 MB 0 B 1 PRIVATE-CANARY\n2 MB 1 KB 0 B 3 Graphics PRIVATE-CANARY\n'


def event(at='2026-01-01T00:00:00Z', kind='workspace/refresh/pending', session='private-session'):
    return (json.dumps({'ts': at, 'type': kind, 'appSessionId': session,
                        'payload': {'secret': 'PRIVATE-CANARY'}}) + '\n').encode()


class AllocationTests(unittest.TestCase):
    def test_kinds_and_privacy(self):
        result = m.allocations(VM + MALLOC)
        self.assertEqual(result['kinds']['malloc-family-reported-bytes']['reportedBytes'], 32)
        self.assertEqual(result['kinds']['vm-map-or-allocation-size-not-physical']['reportedBytes'], 64)
        self.assertNotIn('PRIVATE-CANARY', json.dumps(result))
        self.assertNotIn('0x123', json.dumps(result))
        self.assertEqual(result['captureCompleteness'], 'unknown')

    def test_partial_record_not_counted_or_complete(self):
        fragment = b'9 calls for 16 bytes: unfinished'
        result = m.allocations(b'Header\n' + VM + MALLOC + fragment)
        self.assertEqual(result['completeRecords'], 2)
        self.assertEqual(result['trailingFragmentBytesDiscarded'], len(fragment))
        self.assertEqual(result['captureCompleteness'], 'partial')

    def test_gc_is_a_subset_not_an_additive_origin(self):
        result = m.allocations(GC_JSON + MALLOC)
        self.assertEqual(result['mallocOrigins']['fetch-response-JSON-parse']['reportedBytes'], 128)
        self.assertEqual(result['gcBackingSubsetOfMalloc']['reportedBytes'], 128)
        self.assertEqual(result['kinds']['malloc-family-reported-bytes']['reportedBytes'], 160)

    def test_rejects_invalid_rows_order_and_duplicates(self):
        for data in (MALLOC + VM, MALLOC + MALLOC, MALLOC + b'unexpected body\n',
                     b'1 call for unknown bytes: no\n', b'0 calls for 1 bytes: no\n', b'header only\n'):
            with self.subTest(data=data), self.assertRaises(m.AnalysisError):
                m.allocations(data)

    def test_line_input_header_and_record_limits(self):
        with patch.object(m, 'MAX_LINE', 10), self.assertRaisesRegex(m.AnalysisError, 'line-budget'):
            m.allocations(MALLOC)
        with patch.object(m, 'MAX_INPUT', 10), self.assertRaisesRegex(m.AnalysisError, 'input-budget'):
            m.allocations(MALLOC)
        with self.assertRaisesRegex(m.AnalysisError, 'header-budget'):
            m.allocations(b'x' * 8192 + b'\n' + MALLOC)

    def test_negative_group_is_not_silently_treated_as_header(self):
        with self.assertRaisesRegex(m.AnalysisError, 'unsupported-allocation'):
            m.allocations(b'-1 call for 64 bytes: bad\n' + MALLOC)

    def test_crlf_and_utf8_failure(self):
        self.assertEqual(m.allocations(MALLOC.replace(b'\n', b'\r\n'))['completeRecords'], 1)
        with self.assertRaisesRegex(m.AnalysisError, 'utf8'):
            m.allocations(MALLOC.replace(b'PRIVATE-CANARY', b'\xff'))

    def test_comparison_missing_groups_are_unknown(self):
        after = MALLOC.replace(b'32 bytes', b'48 bytes')
        result = m.compare(VM + MALLOC, after)
        self.assertEqual(result['commonStackGroups'], 1)
        self.assertEqual(result['beforeOnlyGroupsAfterUnknown'], 1)
        self.assertEqual(result['largestCommonMallocChanges'][0]['deltaReportedBytes'], 16)
        self.assertFalse(result['compatibilityVerified'])
        self.assertEqual(result['commonMallocBeforeReportedBytes'], 32)

    def test_negative_delta_and_no_common_groups(self):
        result = m.compare(MALLOC, MALLOC.replace(b'32 bytes', b'8 bytes'))
        self.assertEqual(result['largestCommonMallocChanges'][0]['deltaReportedBytes'], -24)
        result = m.compare(VM, MALLOC)
        self.assertEqual(result['commonStackGroups'], 0)
        self.assertEqual(result['afterOnlyGroupsBeforeUnknown'], 1)
        self.assertEqual(result['largestCommonMallocChanges'], [])


class SummaryTests(unittest.TestCase):
    def test_vmmap_preserves_columns_not_totals_or_addresses(self):
        result = m.vmmap(VMMAP)
        self.assertEqual(result['selectedNumericRows'][0]['numericColumns'], '10M 8M 6M 0K 12')
        self.assertEqual(len(result['selectedNumericRows']), 3)
        self.assertNotIn('PRIVATE-CANARY', json.dumps(result))

    def test_footprint_preserves_rounded_units_and_omits_unknown(self):
        result = m.footprint(FOOTPRINT)
        self.assertEqual(len(result['selectedRows']), 2)
        self.assertEqual(result['selectedRows'][0]['dirty'], {'value': '1.2', 'unit': 'MB'})
        self.assertNotIn('PRIVATE-CANARY', json.dumps(result))

    def test_text_limits(self):
        with patch.object(m, 'MAX_LINE', 10), self.assertRaisesRegex(m.AnalysisError, 'line-budget'):
            m.vmmap(VMMAP)
        with self.assertRaisesRegex(m.AnalysisError, 'text-record-budget'):
            m.footprint('\n' * 100001)

    def test_unsupported_summaries_fail(self):
        for method, data in ((m.vmmap, 'WebKit Malloc 1M 1M'), (m.vmmap, 'VIRTUAL RESIDENT'),
                             (m.footprint, FOOTPRINT.replace('Dirty Clean', 'Clean Dirty')),
                             (m.footprint, 'Dirty Clean Reclaimable Regions Category\n')):
            with self.subTest(method=method), self.assertRaises(m.AnalysisError):
                method(data)


class ActionTests(unittest.TestCase):
    def test_timestamp_window_payload_omission_and_partial_line(self):
        data = event() + event('2026-01-01T01:00:00+00:00', 'workspace/refresh/fulfilled') + b'{"ts":'
        result = m.actions(data, since='2026-01-01T01:00:00Z', until='2026-01-01T02:00:00+01:00')
        self.assertEqual(result['selectedEntries'], 1)
        self.assertEqual(result['actionCounts'], {'workspace/refresh/fulfilled': 1})
        self.assertEqual(result['knownAppSessionCount'], 1)
        self.assertGreater(result['trailingFragmentBytesDiscarded'], 0)
        self.assertNotIn('PRIVATE-CANARY', json.dumps(result))
        self.assertNotIn('private-session', json.dumps(result))

    def test_invalid_json_and_timestamp_are_not_silently_skipped(self):
        for data in (b'bad PRIVATE-CANARY\n', b'[]\n', event('2026-01-01'), event(kind=3)):
            with self.subTest(data=data), self.assertRaises(m.AnalysisError):
                m.actions(data)
        with self.assertRaisesRegex(m.AnalysisError, 'inverted'):
            m.actions(event(), since='2026-01-02T00:00:00Z', until='2026-01-01T00:00:00Z')

    def test_duplicate_fields_and_non_json_numbers_rejected(self):
        for data in (b'{"ts":"2026-01-01T00:00:00Z","type":"a","type":"b"}\n',
                     b'{"ts":"2026-01-01T00:00:00Z","type":"a","payload":NaN}\n'):
            with self.assertRaisesRegex(m.AnalysisError, 'invalid-action-json'):
                m.actions(data)

    def test_unknown_session_not_mistaken_for_identity(self):
        result = m.actions(event(session=None))
        self.assertEqual(result['knownAppSessionCount'], 0)
        self.assertEqual(result['entriesWithoutSessionIdentity'], 1)


class InputAndCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.input = self.root / 'saved.txt'
        self.input.write_bytes(MALLOC)

    def test_hash_exact_limit_and_regular_input(self):
        data, meta = m.read_input(self.input, limit=len(MALLOC))
        self.assertEqual(data, MALLOC)
        self.assertEqual(meta['sha256'], hashlib.sha256(MALLOC).hexdigest())
        with self.assertRaisesRegex(m.AnalysisError, 'budget'):
            m.read_input(self.input, limit=len(MALLOC) - 1)
        with self.assertRaises(m.AnalysisError):
            m.read_input(self.root)

    def test_symlink_and_fifo_are_not_read(self):
        alias = self.root / 'alias'
        alias.symlink_to(self.input)
        with self.assertRaises(OSError):
            m.read_input(alias)
        fifo = self.root / 'fifo'
        os.mkfifo(fifo)
        with self.assertRaisesRegex(m.AnalysisError, 'input-type'):
            m.read_input(fifo)

    def test_descriptor_closed_on_rejected_directory(self):
        with patch.object(m.os, 'close', wraps=os.close) as close:
            with self.assertRaisesRegex(m.AnalysisError, 'input-type'):
                m.read_input(self.root)
            close.assert_called_once()

    def test_replaced_path_detected(self):
        other = self.root / 'other'
        other.write_bytes(MALLOC)
        metadata = other.stat()
        with patch.object(m.os, 'stat', return_value=metadata), self.assertRaisesRegex(m.AnalysisError, 'input-changed'):
            m.read_input(self.input)

    def test_all_cli_commands_and_unchanged_input(self):
        script = Path(m.__file__)
        cases = [('allocations', MALLOC, []), ('compare', MALLOC, [str(self.input)]),
                 ('vmmap', VMMAP.encode(), []), ('footprint', FOOTPRINT.encode(), []),
                 ('actions', event(), ['--until', '2026-01-01T00:00:00Z'])]
        for command, data, extra in cases:
            with self.subTest(command=command):
                self.input.write_bytes(data)
                result = subprocess.run([sys.executable, str(script), command, str(self.input), *extra],
                                        capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout)['analysis'], command)
                self.assertEqual(self.input.read_bytes(), data)
                self.assertNotIn('PRIVATE-CANARY', result.stdout)

    def test_documented_examples(self):
        root = Path(m.__file__).parent
        for command, filename in [('allocations', 'malloc-before.txt'), ('vmmap', 'vmmap.txt'),
                                  ('footprint', 'footprint.txt'), ('actions', 'actions.jsonl')]:
            with self.subTest(command=command):
                result = subprocess.run([sys.executable, str(root / 'memory_analysis.py'), command,
                                         str(root / 'examples' / filename)], capture_output=True, text=True, timeout=10)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout)['analysis'], command)
        before = (root / 'examples/malloc-before.txt').read_bytes()
        after = (root / 'examples/malloc-after.txt').read_bytes()
        result = m.compare(before, after)
        self.assertEqual(result['commonMallocBeforeReportedBytes'], 96)
        self.assertEqual(result['commonMallocAfterReportedBytes'], 144)
        self.assertEqual(result['beforeOnlyGroupsAfterUnknown'], 1)

    def test_failure_has_no_success_output_or_capture_contents(self):
        self.input.write_bytes(b'PRIVATE-CANARY invalid\n')
        result = subprocess.run([sys.executable, str(Path(m.__file__)), 'actions', str(self.input)],
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, '')
        self.assertNotIn('PRIVATE-CANARY', result.stderr)

    def test_output_budget_is_checked_before_stdout(self):
        output = io.StringIO()
        with patch.object(m, 'MAX_OUTPUT', 1), contextlib.redirect_stdout(output), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(m.main(['allocations', str(self.input)]), 2)
        self.assertEqual(output.getvalue(), '')


if __name__ == '__main__':
    unittest.main()
