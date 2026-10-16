"""Fresh offline smoke against the compiled binary, never a historical capture."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


def graph(size=8):
    return {'version': 3, 'type': 'Inspector',
            'nodes': [0, 0, 0, 0, 1, 2, 1, 0, 2, size, 1, 0],
            'edges': [0, 1, 0, 0, 1, 2, 1, 0],
            'nodeClassNames': ['<root>', 'PRIVATE-CANARY'],
            'edgeTypes': ['Internal', 'Property'], 'edgeNames': ['PRIVATE-CANARY']}


def export(graphs):
    return {'version': 1, 'recording': {'records': [
        {'type': 'timeline-record-type-heap-allocations', 'snapshotStringData': json.dumps(item)}
        for item in graphs]}}


class HeapCliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        binary = os.environ.get('PIVAN_HEAP_ANALYZER_BIN')
        if not binary or not Path(binary).is_file():
            raise RuntimeError('Build the heap binary and set PIVAN_HEAP_ANALYZER_BIN, or run check.sh')
        cls.binary = binary

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.input = self.root / 'capture.json'

    def invoke(self, value, *args, ok=True):
        data = json.dumps(value).encode()
        self.input.write_bytes(data)
        result = subprocess.run([self.binary, str(self.input), *args], capture_output=True, text=True, timeout=15)
        self.assertEqual(self.input.read_bytes(), data)
        self.assertNotIn('PRIVATE-CANARY', result.stdout + result.stderr)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual(report['inputSha256'], hashlib.sha256(data).hexdigest())
            self.assertEqual(report['inputBytes'], len(data))
            return report
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertEqual(result.stdout, '')
        return result.stderr

    def test_raw_graph_union_and_private_labels(self):
        result = self.invoke(graph(), '--format', 'graph', '--select', '1,2')
        self.assertEqual(result['selectedDominatedUnion']['estimateBytes'], 10)
        self.assertEqual(result['selectedDominatedUnion']['nodes'], 2)
        self.assertEqual(result['selectedNodes'][0]['class'], 'Other')
        self.assertIsNone(result['snapshotOrdinal'])
        self.assertEqual(result['edgeStrength'], 'not-encoded-by-Inspector-v3')

    def test_hash_and_redaction_across_input_chunks(self):
        value = graph()
        value['edgeNames'][0] = 'PRIVATE-CANARY' * 10000
        result = self.invoke(value, '--format', 'graph', '--select', '2')
        self.assertEqual(result['rootReachableEstimateBytes'], 10)

    def test_documented_heap_example(self):
        value = json.loads((Path(__file__).parents[1] / 'examples/heap.json').read_text())
        result = self.invoke(value, '--format', 'graph', '--select', '1,2')
        self.assertEqual(result['selectedDominatedUnion']['estimateBytes'], 88)
        self.assertEqual(result['rootPartitionEstimateBytes'], 88)

    def test_export_default_and_explicit_snapshot(self):
        result = self.invoke(export([graph(8), graph(16)]))
        self.assertEqual(result['rootReachableEstimateBytes'], 10)
        result = self.invoke(export([graph(8), graph(16)]), '--snapshot', '2')
        self.assertEqual(result['rootReachableEstimateBytes'], 18)
        self.assertEqual(result['snapshotOrdinal'], 2)

    def test_schema_errors(self):
        cases = []
        bad = graph(); bad['version'] = 4; cases.append(bad)
        bad = graph(); bad['edges'][1] = 99; cases.append(bad)
        bad = graph(); bad['nodes'][8] = 1; cases.append(bad)
        bad = graph(); bad['nodes'].append(4); cases.append(bad)
        bad = graph(); bad['edgeTypes'][0] = 'Weak'; cases.append(bad)
        bad = graph(); bad['nodes'][3] = 8; cases.append(bad)
        bad = graph(); bad['extra'] = True; cases.append(bad)
        for bad in cases:
            with self.subTest(bad=bad):
                self.invoke(bad, '--format', 'graph', ok=False)

    def test_invalid_selection_and_options(self):
        for args in [('--select', '1,1'), ('--select', '0'), ('--select', '99'),
                     ('--select', ',1'), ('--snapshot', '1'),
                     ('--format', 'graph'), ('--unknown', 'x')]:
            with self.subTest(args=args):
                self.invoke(graph(), '--format', 'graph', *args, ok=False)
        self.invoke(export([graph()]), '--snapshot', '0', ok=False)
        self.invoke(export([graph()]), '--snapshot', '2', ok=False)

    def test_invalid_export_and_json(self):
        self.invoke({'version': 2, 'recording': {'records': []}}, ok=False)
        invalid = export([graph()]); invalid['recording']['records'][0]['type'] = 'other'
        self.invoke(invalid, ok=False)
        self.input.write_text('{PRIVATE-CANARY')
        result = subprocess.run([self.binary, str(self.input)], capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, '')
        self.assertNotIn('PRIVATE-CANARY', result.stderr)

    def test_path_types_and_input_budget(self):
        self.input.write_text('{}')
        alias = self.root / 'alias'; alias.symlink_to(self.input)
        fifo = self.root / 'fifo'; os.mkfifo(fifo)
        large = self.root / 'sparse'
        with large.open('wb') as output:
            output.truncate(128 * 1024**2 + 1)
        for path in (alias, fifo, large, self.root):
            with self.subTest(path=path):
                result = subprocess.run([self.binary, str(path)], capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, '')

    def test_help(self):
        result = subprocess.run([self.binary, '--help'], capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0)
        self.assertIn('Offline only', result.stdout)


if __name__ == '__main__':
    unittest.main()
