"""Real selector failures and exact pytest/unittest enrollment, no fixture Git."""
import json
import os
from pathlib import Path
import subprocess
import sys
import shutil
import unittest

import pytest
from scripts.python_unittest_tier import qualification, select

ROOT = Path(__file__).resolve().parents[4]


def environment(tmp_path):
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(('PIVAN_', 'PYTEST_')) and key not in ('BASH_ENV', 'ENV', 'PYTHONPATH')}
    env['PYTHONPATH'] = os.pathsep.join((str(ROOT), str(tmp_path)))
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    return env


def pytest_child(tmp_path, source, *args):
    (tmp_path / 'test_selection.py').write_text(source)
    return subprocess.run([sys.executable, '-B', '-m', 'pytest', '-p', 'scripts.python_pytest_tier',
                           '-q', '-p', 'no:cacheprovider', *args], cwd=tmp_path,
                          env=environment(tmp_path), text=True, capture_output=True, timeout=20)


def test_real_pytest_defaults_union_and_new_unmarked_enrollment(tmp_path):
    source = '''import pytest
def test_new_unmarked(): pass
@pytest.mark.qualification
def test_expensive(): pass
'''
    for args, expected in (((), 2), (('--pivan-python-tier=routine',), 1),
                           (('--pivan-python-tier=exhaustive',), 2)):
        result = pytest_child(tmp_path, source, '--collect-only', *args)
        assert result.returncode == 0, result.stdout + result.stderr
        nodes = [line for line in result.stdout.splitlines() if line.startswith('test_selection.py::')]
        assert len(nodes) == expected and len(set(nodes)) == expected, result.stdout
        assert 'test_new_unmarked' in result.stdout
        assert ('test_expensive' in result.stdout) == (expected == 2)


@pytest.mark.parametrize('tier,qualification_case', [('routine', False), ('exhaustive', False), ('exhaustive', True)])
def test_selected_failure_is_nonzero(tmp_path, tier, qualification_case):
    source = 'import pytest\ndef test_new(): pass\n' + ('@pytest.mark.qualification\n' if qualification_case else '') + 'def test_failure(): assert False, "selected failure"\n'
    result = pytest_child(tmp_path, source, '--pivan-python-tier=' + tier)
    assert result.returncode == 1, result.stdout + result.stderr
    assert 'selected failure' in result.stdout


@pytest.mark.parametrize('source,args', [
    ('def test_ok(): pass\n', ('--pivan-python-tier=nightly',)),
    ('import pytest\n@pytest.mark.qualificaton\ndef test_typo(): pass\n', ()),
    ('import pytest\n@pytest.mark.qualification\ndef test_only(): pass\n', ('--pivan-python-tier=routine',)),
])
def test_unknown_vocabulary_marker_or_empty_selection_never_pass(tmp_path, source, args):
    result = pytest_child(tmp_path, source, *args)
    assert result.returncode != 0, result.stdout + result.stderr


@pytest.mark.parametrize('workers', [None, '1', '2', '4', '6', '0', '7'])
def test_test_all_constructs_canonical_tier_and_bounded_workers(tmp_path, workers):
    shutil.copy2(ROOT / 'test-all.sh', tmp_path / 'test-all.sh')
    (tmp_path / 'scripts').mkdir()
    probe = tmp_path / 'scripts/local-full-ci.sh'
    probe.write_text('#!/bin/bash\nprintf "%s\\n" "$@" > argv.log\nexit 37\n')
    env = environment(tmp_path)
    if workers is not None:
        env['PIVAN_HARNESS_WORKERS'] = workers
    result = subprocess.run(['/bin/bash', 'test-all.sh'], cwd=tmp_path, env=env,
                            text=True, capture_output=True, timeout=20)
    if workers in ('0', '7'):
        assert result.returncode == 2 and not (tmp_path / 'argv.log').exists()
        return
    assert result.returncode == 37, result.stdout + result.stderr
    argv = (tmp_path / 'argv.log').read_text().splitlines()
    assert argv[:7] == ['--focused', '--', 'python3', '-m', 'pytest', 'tools/pivan-harness/tests', '-q']
    assert '--pivan-python-tier=exhaustive' in argv
    if workers == '1':
        assert '-n' not in argv
    else:
        assert argv[argv.index('-n') + 1] == (workers or '6')
        assert '--dist=load' in argv and '--max-worker-restart=0' in argv


class ChildCases(unittest.TestCase):
    __test__ = False  # Loaded deliberately by the child-unittest union regression.

    def test_new_routine(self):
        pass

    @qualification
    def test_retained_qualification(self):
        pass


def test_native_creation_fixture_import_without_repository_pythonpath(tmp_path):
    # Match Rust's import boundary; an isolated interpreter excludes caller cwd
    # and PYTHONPATH, so pytest cannot accidentally supply the scripts package.
    result = subprocess.run(
        [sys.executable, '-I', '-B', '-c',
         'import sys; sys.path.insert(0, sys.argv[1]); '
         'from test_rh_create_task_stub import init_repo_with_remote, qualification; '
         'assert callable(init_repo_with_remote); '
         'assert qualification(lambda: None).pivan_python_qualification',
         str(ROOT / 'tools/pivan-harness/tests/agent')],
        cwd=tmp_path, text=True, capture_output=True, timeout=20)
    assert result.returncode == 0, result.stdout + result.stderr


def test_inner_case_union_and_strict_vocabulary():
    routine, a = select(unittest.defaultTestLoader.loadTestsFromTestCase(ChildCases), 'routine')
    exhaustive, b = select(unittest.defaultTestLoader.loadTestsFromTestCase(ChildCases), 'exhaustive')
    assert routine.countTestCases() == 1 and exhaustive.countTestCases() == 2
    assert set(a['ids']) < set(b['ids']) and a['qualification'] == b['qualification'] == 1
    with pytest.raises(ValueError, match='Unknown Python tier'):
        select(unittest.TestSuite(), 'nightly')


@pytest.mark.parametrize('tier,failing,expected', [('routine', False, 0), ('exhaustive', False, 0),
                                                  ('routine', True, 1), ('exhaustive', True, 1)])
def test_actual_unittest_child_selection_and_failures(tmp_path, tier, failing, expected):
    (tmp_path / 'test_child.py').write_text('''import unittest
from scripts.python_unittest_tier import qualification
class Cases(unittest.TestCase):
    def test_new(self): assert ''' + str(not failing) + '''
    @qualification
    def test_expensive(self): pass
''')
    result = subprocess.run([sys.executable, '-B', '-m', 'scripts.python_unittest_tier',
                             '--tier', tier, '--module', 'test_child'], cwd=tmp_path,
                            env=environment(tmp_path), text=True, capture_output=True, timeout=20)
    assert result.returncode == expected, result.stdout + result.stderr
    outcome = json.loads(next(line.removeprefix('Python child outcome: ') for line in result.stdout.splitlines()
                              if line.startswith('Python child outcome: ')))
    assert outcome['ran'] == outcome['selected'] == (1 if tier == 'routine' else 2)
    assert outcome['failure_events'] == int(failing)
