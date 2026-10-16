"""Offline boundary tests: fake rclone never uses a provider or real credentials."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent/rh-artifact-backup.py"
spec = importlib.util.spec_from_file_location("artifact_backup", AGENT)
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)

FAKE = r'''
import hashlib, json, os, pathlib, sys
args = sys.argv[1:]
state = pathlib.Path(os.environ['FAKE_STATE'])
data = json.loads(state.read_text())
with open(os.environ['FAKE_LOG'], 'a') as out:
 out.write(json.dumps(args)+'\n')
assert '--config' in args and '--ask-password=false' in args
assert args[args.index('--retries')+1] == '1'
assert args[args.index('--low-level-retries')+1] == '1'
assert not any(k.startswith('RCLONE_') for k in os.environ)
if args[0] == 'version':
 print('rclone v1.75.2')
elif args[0] == 'listremotes':
 print(json.dumps([dict(name='dedicated',type=data.get('backend','drive'),source='file')]))
elif args[0] == 'lsjson':
 assert '--hash-type' in args and args[args.index('--hash-type')+1] == 'MD5'
 if data.get('auth_fail'):
  print('secret-token-DO-NOT-PRINT',file=sys.stderr); sys.exit(8)
 parent=args[1].split(':',1)[1].strip('/')
 rows={}
 for path, content in data['files'].items():
  prefix=parent+'/' if parent else ''
  if not path.startswith(prefix): continue
  suffix=path[len(prefix):]
  name=suffix.split('/')[0]
  isdir='/' in suffix
  row=dict(Name=name,Path=name,IsDir=isdir,Size=-1 if isdir else len(bytes.fromhex(content)),ID='fixture-'+name)
  if not isdir and not data.get('missing_hash'):
   row['Hashes']={'md5':hashlib.md5(bytes.fromhex(content)).hexdigest()}
  rows[name]=row
 values=list(rows.values())
 if data.get('duplicate') and values: values.append(values[0])
 print(json.dumps(values))
elif args[0] == 'copyto':
 assert '--immutable' in args and '--checksum' in args and '--no-traverse' in args
 assert not any(a in args for a in ('sync','move','purge','delete','--ignore-existing','--ignore-checksum','--size-only'))
 data['copies']=data.get('copies',0)+1
 if data.get('fail_copy')==data['copies']:
  state.write_text(json.dumps(data));sys.exit(9)
 target=args[2].split(':',1)[1]
 content=pathlib.Path(args[1]).read_bytes().hex()
 if target in data['files'] and data['files'][target]!=content: sys.exit(9)
 data['files'][target]=content
 if data.get('change_local'):
  pathlib.Path(data['change_local']).write_bytes(b'changed')
 state.write_text(json.dumps(data))
else: raise AssertionError(args)
'''


@pytest.fixture
def case(tmp_path, monkeypatch):
    ws = tmp_path / 'workspace with spaces'
    ws.mkdir()
    subprocess.run(['git', 'init', str(ws)], capture_output=True, check=True)
    (ws / '.gitignore').write_text('/artifacts/\n/.pivan/artifact-backup/\n')
    private = ws / '.pivan/artifact-backup'
    private.mkdir(parents=True, mode=0o700)
    config = private / 'rclone.conf'
    config.write_text('# fake, contains no credentials\n')
    config.chmod(0o600)
    artifact = ws / 'artifacts/E0005/T1355/Name with punctuation - output.pdf'
    artifact.parent.mkdir(parents=True)
    artifact.write_bytes(b'%PDF-1.4 retained bytes')
    entry = dict(sourcePath='old/output.pdf', artifactPath=artifact.relative_to(ws).as_posix(), sizeBytes=artifact.stat().st_size, sha256=hashlib.sha256(artifact.read_bytes()).hexdigest())
    catalog = ws / 'catalog.json'
    catalog.write_text(json.dumps(dict(schemaVersion=1, artifacts=[entry])))
    binary = tmp_path / 'bin'
    binary.mkdir()
    fake = binary / 'rclone'
    fake.write_text('#!' + sys.executable + '\n' + FAKE)
    fake.chmod(0o700)
    state, log = tmp_path / 'remote.json', tmp_path / 'calls.jsonl'
    state.write_text(json.dumps(dict(files={})))
    monkeypatch.setenv('PATH', str(binary) + os.pathsep + os.environ['PATH'])
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(ws))
    monkeypatch.setenv('FAKE_STATE', str(state))
    monkeypatch.setenv('FAKE_LOG', str(log))
    monkeypatch.setenv('RCLONE_DRIVE_TOKEN', 'must-not-be-inherited')
    argv = ['--catalog', str(catalog), '--config', str(config), '--destination', 'dedicated:private folder']
    return dict(ws=ws, config=config, artifact=artifact, entry=entry, catalog=catalog, state=state, log=log, argv=argv)


def update(case, **values):
    state = json.loads(case['state'].read_text())
    state.update(values)
    case['state'].write_text(json.dumps(state))


def calls(case):
    return [json.loads(line) for line in case['log'].read_text().splitlines()] if case['log'].exists() else []


def remote_path(case):
    return 'private folder/' + case['entry']['artifactPath'].removeprefix('artifacts/')


def test_preview_upload_independent_verification_and_identical_rerun(case, capsys):
    assert backup.main(case['argv']) == 0
    assert not any(a[0] == 'copyto' for a in calls(case))
    assert json.loads(case['state'].read_text())['files'] == {}
    assert backup.main([*case['argv'], '--apply']) == 0
    assert 'uploaded-verified' in capsys.readouterr().out
    assert json.loads(case['state'].read_text())['files'][remote_path(case)] == case['artifact'].read_bytes().hex()
    assert backup.main([*case['argv'], '--apply']) == 0
    assert 'verified-identical' in capsys.readouterr().out
    assert len([a for a in calls(case) if a[0] == 'copyto']) == 1


@pytest.mark.parametrize('issue', ['conflict', 'missing_hash', 'duplicate', 'auth_fail', 'backend'])
def test_remote_refusals_never_upload_or_leak_provider_output(case, issue, capsys):
    update(case, files={remote_path(case): case['artifact'].read_bytes().hex()})
    if issue == 'conflict':
        update(case, files={remote_path(case): (b'x' * case['entry']['sizeBytes']).hex()})
    elif issue == 'backend':
        update(case, backend='s3')
    else:
        update(case, **{issue: True})
    assert backup.main([*case['argv'], '--apply']) == 1
    assert not any(a[0] == 'copyto' for a in calls(case))
    output = capsys.readouterr()
    assert 'secret-token-DO-NOT-PRINT' not in output.out + output.err


@pytest.mark.parametrize('level', ['artifacts', 'epic', 'task', 'file'])
def test_local_symlink_components_are_refused(case, level):
    part = {'artifacts': case['ws'] / 'artifacts', 'epic': case['artifact'].parents[1], 'task': case['artifact'].parent, 'file': case['artifact']}[level]
    original = part.with_name(part.name + '-original')
    part.rename(original)
    part.symlink_to(original, target_is_directory=original.is_dir())
    assert backup.main([*case['argv'], '--apply']) == 1
    assert not any(a[0] == 'lsjson' or a[0] == 'copyto' for a in calls(case))


@pytest.mark.parametrize('mutation', ['missing', 'changed', 'fifo', 'directory'])
def test_bad_local_inputs_refuse_before_network(case, mutation):
    case['artifact'].unlink()
    if mutation == 'changed': case['artifact'].write_bytes(b'wrong')
    elif mutation == 'fifo': os.mkfifo(case['artifact'])
    elif mutation == 'directory': case['artifact'].mkdir()
    assert backup.main([*case['argv'], '--apply']) == 1
    assert not any(a[0] in ('lsjson', 'copyto') for a in calls(case))


@pytest.mark.parametrize('field,value', [('schemaVersion', 2), ('artifactPath', '/outside.pdf'), ('artifactPath', 'artifacts/E0005/T1355/../secret.pdf'), ('artifactPath', 'artifacts/E0005/T1355/rclone.conf'), ('sizeBytes', -1), ('sizeBytes', True), ('sha256', 'wrong'), ('extra', 'unsupported')])
def test_catalog_rejections(case, field, value):
    entry = dict(case['entry'])
    data = dict(schemaVersion=1, artifacts=[entry])
    if field == 'schemaVersion': data[field] = value
    else: entry[field] = value
    case['catalog'].write_text(json.dumps(data))
    assert backup.main(case['argv']) == 1
    assert not calls(case)


def test_duplicate_catalog_rejected(case):
    case['catalog'].write_text(json.dumps(dict(schemaVersion=1, artifacts=[case['entry'], case['entry']])))
    assert backup.main(case['argv']) == 1


@pytest.mark.parametrize('issue', ['permissions', 'symlink', 'tracked', 'not-ignored'])
def test_private_config_safety(case, issue):
    if issue == 'permissions': case['config'].chmod(0o644)
    elif issue == 'symlink':
        other = case['config'].with_suffix('.other')
        case['config'].rename(other)
        case['config'].symlink_to(other)
    elif issue == 'tracked':
        subprocess.run(['git', '-C', str(case['ws']), 'add', '-f', str(case['config'])], check=True)
    else: (case['ws'] / '.gitignore').write_text('/artifacts/\n')
    assert backup.main(case['argv']) == 1
    assert not calls(case)


def test_missing_executable_and_timeout_are_nonzero(case, monkeypatch):
    monkeypatch.setattr(backup.shutil, 'which', lambda _: None)
    assert backup.main(case['argv']) == 1
    with pytest.raises(backup.BackupError, match='timed out'):
        monkeypatch.setattr(backup.shutil, 'which', lambda _: '/fake/rclone')
        def timeout(*a, **kw): raise subprocess.TimeoutExpired('rclone', 300)
        monkeypatch.setattr(backup.subprocess, 'run', timeout)
        backup.Rclone(case['config']).run('lsjson', 'dedicated:')


def test_partial_upload_failure_preserves_success_and_originals(case, capsys):
    second = case['artifact'].with_name('second.pdf')
    second.write_bytes(case['artifact'].read_bytes())
    entry = dict(case['entry'], artifactPath=second.relative_to(case['ws']).as_posix())
    case['catalog'].write_text(json.dumps(dict(schemaVersion=1, artifacts=[case['entry'], entry])))
    update(case, fail_copy=2)
    assert backup.main([*case['argv'], '--apply']) == 1
    assert len(json.loads(case['state'].read_text())['files']) == 1
    assert case['artifact'].exists() and second.exists()
    text = capsys.readouterr().out
    assert 'uploaded-verified' in text and 'failed' in text


@pytest.mark.parametrize('key', ['md5', 'MD5', 'Md5'])
def test_remote_hash_algorithm_key_casing_preserves_strong_comparison(case, key):
    digest = hashlib.md5(case['artifact'].read_bytes()).hexdigest()
    row = dict(IsDir=False, Size=case['entry']['sizeBytes'], Hashes={key: digest.upper()})
    backup.same_remote(row, case['entry'], digest)
    row['Size'] += 1
    with pytest.raises(backup.BackupError):
        backup.same_remote(row, case['entry'], digest)


@pytest.mark.parametrize('hashes', [None, {}, [], {'sha256': 'a' * 64}, {'md5': None}, {'md5': 'a' * 31}, {'md5': 'g' * 32}, {'md5': 'a' * 32}, {'md5': 'a' * 32, 'MD5': 'b' * 32}])
def test_missing_malformed_conflicting_or_ambiguous_hashes_never_pass(case, hashes):
    digest = hashlib.md5(case['artifact'].read_bytes()).hexdigest()
    row = dict(IsDir=False, Size=case['entry']['sizeBytes'], Hashes=hashes)
    with pytest.raises(backup.BackupError):
        backup.same_remote(row, case['entry'], digest)


def test_change_during_upload_is_not_success(case):
    update(case, change_local=str(case['artifact']))
    assert backup.main([*case['argv'], '--apply']) == 1
    assert len(json.loads(case['state'].read_text())['files']) == 1
