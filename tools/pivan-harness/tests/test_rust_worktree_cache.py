"""Real offline Cargo/Git fixtures; only the native filesystem seam is emulated.

The macOS integration evidence separately exercises actual clonefile/renamex_np.
"""
import ctypes
import errno
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading

import pytest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('rust_worktree_cache', ROOT / 'scripts/rust_worktree_cache.py')
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class PortableNative:
    """Filesystem seam only; never claimed as physical sharing evidence."""
    def clonefile(self, source, destination, flags):
        assert flags == 0
        shutil.copyfile(os.fsdecode(source), os.fsdecode(destination))
        return 0

    def renamex_np(self, source, destination, flags):
        source, destination = Path(os.fsdecode(source)), Path(os.fsdecode(destination))
        if flags == 4:
            if destination.exists():
                ctypes.set_errno(errno.EEXIST)
                return -1
            source.rename(destination)
        elif flags == 2:
            held = source.with_name('swap-held')
            destination.rename(held)
            source.rename(destination)
            held.rename(source)
        else:
            raise AssertionError(flags)
        return 0


def run(*args, cwd):
    return subprocess.run(args, cwd=cwd, check=True, text=True, capture_output=True).stdout


@pytest.fixture
def project(tmp_path, monkeypatch):
    tmp_path = tmp_path.resolve()
    for key in list(os.environ):
        if key.startswith(('CARGO_', 'RUST', 'PIVAN_', 'GIT_')) or key in ('BASH_ENV', 'ENV'):
            monkeypatch.delenv(key, raising=False)
    home = tmp_path / 'cargo-home'
    home.mkdir()
    monkeypatch.setenv('CARGO_HOME', str(home))
    repo = tmp_path / 'producer with spaces ü'
    backend = repo / 'src-tauri'
    (backend / 'src').mkdir(parents=True)
    (backend / '.cargo').mkdir()
    dep = backend / 'vendor/seed-dep'
    (dep / 'src').mkdir(parents=True)
    (dep / 'Cargo.toml').write_text('[package]\nname="seed-dep"\nversion="1.0.0"\nedition="2021"\n')
    (dep / 'src/lib.rs').write_text('pub fn value() -> u32 { 7 }\n')
    (dep / '.cargo-checksum.json').write_text(json.dumps({
        'package': '0' * 64, 'files': {name: cache.sha(dep / name) for name in ('Cargo.toml', 'src/lib.rs')},
    }))
    (backend / '.cargo/config.toml').write_text(
        '[source.crates-io]\nreplace-with="vendor"\n[source.vendor]\ndirectory="vendor"\n[net]\noffline=true\n')
    (backend / 'Cargo.toml').write_text(
        '[workspace]\n[package]\nname="seed-fixture"\nversion="0.1.0"\nedition="2021"\n'
        '[dependencies]\nseed-dep="=1.0.0"\n')
    (backend / 'src/main.rs').write_text('fn main() { println!("{}", seed_dep::value()); }\n')
    (repo / '.gitignore').write_text('src-tauri/target/\n')
    run('cargo', 'generate-lockfile', '--offline', cwd=backend)
    run('git', 'init', '-q', cwd=repo)
    run('git', 'add', '.', cwd=repo)
    run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture', cwd=repo)
    consumer = tmp_path / 'consumer ü'
    run('git', 'worktree', 'add', '--detach', str(consumer), cwd=repo)
    monkeypatch.setattr(cache, 'native_library', lambda: PortableNative())
    return repo, consumer, tmp_path / 'cache'


def create_seed(project):
    repo, consumer, cache_root = project
    root, metadata, identity = cache.checkout_context(repo)
    directory, owner = cache.cache_owner(cache_root, create=True)
    assert cache.build_seed(root, metadata, identity, directory, owner).startswith('created:')
    return directory, owner, identity


def test_real_cargo_seed_excludes_workspace_and_builds_consumer_source(project):
    repo, consumer, _ = project
    directory, owner, identity = create_seed(project)
    manifest = cache.validate_seed(directory / 'seed', owner, identity)
    assert not (directory / 'seed/target/debug/seed-fixture').exists()
    assert any('seed_dep' in name for name in manifest['files'])
    assert cache.checkout_context(consumer)[2] == identity
    before = cache.inventory(directory / 'seed')
    assert cache.consume(consumer, identity, directory, owner).startswith('reused:')
    source = consumer / 'src-tauri/src/main.rs'
    source.write_text('fn main() { println!("branch {}", seed_dep::value()); }\n')
    run('cargo', 'build', '--locked', '--workspace', cwd=consumer / 'src-tauri')
    binary = consumer / 'src-tauri/target/debug/seed-fixture'
    assert run(str(binary), cwd=consumer).strip() == 'branch 7'
    assert cache.inventory(directory / 'seed') == before
    assert not (repo / 'src-tauri/target').exists()


def test_check_is_nonmutating_and_reports_absent_without_creating(project):
    repo, consumer, cache_root = project
    with pytest.raises(cache.ColdBuild, match='absent'):
        cache.cache_owner(cache_root)
    assert not cache_root.exists()
    directory, owner, identity = create_seed(project)
    before = cache.inventory(directory)
    assert cache.consume(consumer, identity, directory, owner, check=True).startswith('available:')
    assert cache.inventory(directory) == before
    assert not (consumer / 'src-tauri/target').exists()


@pytest.mark.parametrize('kind', ['lock', 'manifest', 'config', 'global-config', 'environment'])
def test_compatibility_changes_are_cold_misses(project, monkeypatch, kind):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    if kind == 'environment':
        monkeypatch.setenv('CARGO_INCREMENTAL', '1')
    elif kind == 'global-config':
        (Path(os.environ['CARGO_HOME']) / 'config.toml').write_text('[net]\noffline=true\n')
    else:
        relative = {'lock': 'Cargo.lock', 'manifest': 'Cargo.toml', 'config': '.cargo/config.toml'}[kind]
        path = consumer / 'src-tauri' / relative
        path.write_text(path.read_text() + '\n# changed\n')
    changed = cache.checkout_context(consumer)[2]
    assert changed != identity
    with pytest.raises(cache.ColdBuild, match='compatibility mismatch'):
        cache.consume(consumer, changed, directory, owner)
    assert not (consumer / 'src-tauri/target').exists()


@pytest.mark.parametrize('name', ['CARGO_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR', 'RUSTFLAGS', 'RUSTC_WRAPPER', 'CARGO_PROFILE_DEV_DEBUG'])
def test_caller_overrides_are_never_rewritten(project, monkeypatch, name):
    repo, _, _ = project
    monkeypatch.setenv(name, 'caller-owned')
    with pytest.raises(cache.ColdBuild, match='caller build overrides'):
        cache.checkout_context(repo)
    assert os.environ[name] == 'caller-owned'
    assert not (repo / 'src-tauri/target').exists()


@pytest.mark.parametrize('kind', ['empty', 'nonempty', 'symlink'])
def test_existing_targets_and_aliases_are_untouched(project, kind):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    target = consumer / 'src-tauri/target'
    if kind == 'symlink':
        target.symlink_to(directory / 'seed/target', target_is_directory=True)
    else:
        target.mkdir()
        if kind == 'nonempty':
            (target / 'caller').write_text('preserve')
    before = cache.inventory(directory)
    with pytest.raises(cache.Refused, match='already exists|symlink'):
        cache.consume(consumer, identity, directory, owner)
    assert cache.inventory(directory) == before
    if kind == 'nonempty':
        assert (target / 'caller').read_text() == 'preserve'


@pytest.mark.parametrize('kind', ['missing', 'incomplete', 'nonobject', 'changed', 'symlink', 'special'])
def test_invalid_seed_never_creates_target(project, kind):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    manifest = directory / 'seed/manifest.json'
    payload = directory / 'seed/target'
    if kind == 'missing':
        manifest.unlink()
    elif kind == 'incomplete':
        value = json.loads(manifest.read_text()); value['state'] = 'building'
        manifest.write_text(json.dumps(value))
    elif kind == 'nonobject':
        manifest.write_text('[]')
    elif kind == 'changed':
        next(p for p in payload.rglob('*') if p.is_file()).write_bytes(b'corrupt')
    elif kind == 'symlink':
        (payload / 'escape').symlink_to(consumer)
    else:
        os.mkfifo(payload / 'pipe')
    with pytest.raises(cache.Refused):
        cache.consume(consumer, identity, directory, owner)
    assert not (consumer / 'src-tauri/target').exists()


@pytest.mark.parametrize('error', [errno.ENOTSUP, errno.EXDEV, errno.ENOSPC])
def test_clone_failure_cleans_only_invocation_stage(project, monkeypatch, error):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    before = cache.inventory(directory)
    class FailingNative(PortableNative):
        def clonefile(self, source, destination, flags):
            ctypes.set_errno(error)
            return -1
    monkeypatch.setattr(cache, 'native_library', lambda: FailingNative())
    with pytest.raises(cache.ColdBuild if error != errno.ENOSPC else OSError):
        cache.consume(consumer, identity, directory, owner)
    assert not (consumer / 'src-tauri/target').exists()
    assert not list((consumer / 'src-tauri').glob('.pivan-rust-seed-*'))
    assert cache.inventory(directory) == before


def test_racing_target_creator_is_not_overwritten(project, monkeypatch):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    class RacingNative(PortableNative):
        def renamex_np(self, source, destination, flags):
            target = Path(os.fsdecode(destination)); target.mkdir()
            (target / 'caller').write_text('race winner')
            return super().renamex_np(source, destination, flags)
    monkeypatch.setattr(cache, 'native_library', lambda: RacingNative())
    with pytest.raises(OSError) as caught:
        cache.consume(consumer, identity, directory, owner)
    assert caught.value.errno == errno.EEXIST
    assert (consumer / 'src-tauri/target/caller').read_text() == 'race winner'
    assert not list((consumer / 'src-tauri').glob('.pivan-rust-seed-*'))


@pytest.mark.qualification
def test_generation_replacement_is_bounded_and_peer_stays_independent(project):
    repo, consumer, _ = project
    directory, owner, identity = create_seed(project)
    cache.consume(consumer, identity, directory, owner)
    before = cache.inventory(consumer / 'src-tauri/target')
    root, metadata, identity = cache.checkout_context(repo)
    cache.build_seed(root, metadata, identity, directory, owner)
    assert sorted(p.name for p in directory.iterdir()) == sorted([cache.OWNER, 'producer.lock', 'readers.lock', 'seed'])
    assert cache.inventory(consumer / 'src-tauri/target') == before
    cache.validate_seed(directory / 'seed', owner, identity)


@pytest.mark.parametrize('kind', ['extra-file', 'missing-owner', 'changed-owner'])
def test_generation_envelope_is_validated_before_consumption_or_retirement(project, kind):
    repo, consumer, _ = project
    directory, owner, identity = create_seed(project)
    seed = directory / 'seed'
    if kind == 'extra-file':
        (seed / 'caller-data').write_text('preserve me')
    elif kind == 'missing-owner':
        (seed / cache.OWNER).unlink()
    else:
        (seed / cache.OWNER).write_text('{"id": "another owner", "schema": 1}')
    before = cache.inventory(seed)
    with pytest.raises(cache.Refused):
        cache.consume(consumer, identity, directory, owner)
    root, metadata, identity = cache.checkout_context(repo)
    with pytest.raises(cache.Refused):
        cache.build_seed(root, metadata, identity, directory, owner)
    assert cache.inventory(seed) == before
    assert not (directory / 'staging').exists()
    assert not (consumer / 'src-tauri/target').exists()


@pytest.mark.qualification
def test_late_caller_data_is_preserved_before_generation_swap(project, monkeypatch):
    repo, _, _ = project
    directory, owner, identity = create_seed(project)
    previous_manifest = (directory / 'seed/manifest.json').read_bytes()
    caller = directory / 'seed/caller-data'
    (repo / 'src-tauri/build.rs').write_text(
        'fn main() { std::fs::write(std::env::var("SEED_TEST_EXTRA_PATH").unwrap(), "caller data").unwrap(); }\n')
    run('git', 'add', '.', cwd=repo)
    run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'late writer', cwd=repo)
    monkeypatch.setenv('SEED_TEST_EXTRA_PATH', str(caller))
    root, metadata, identity = cache.checkout_context(repo)
    with pytest.raises(cache.Refused, match='generation entries'):
        cache.build_seed(root, metadata, identity, directory, owner)
    assert caller.read_text() == 'caller data'
    assert (directory / 'seed/manifest.json').read_bytes() == previous_manifest
    assert not (directory / 'staging').exists()


def test_producer_failure_preserves_previous_generation(project):
    repo, _, _ = project
    directory, owner, identity = create_seed(project)
    before = cache.inventory(directory / 'seed')
    (repo / 'src-tauri/src/main.rs').write_text('not valid Rust\n')
    run('git', 'add', '.', cwd=repo)
    run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'bad producer', cwd=repo)
    root, metadata, identity = cache.checkout_context(repo)
    with pytest.raises(cache.Refused, match='Cargo command failed'):
        cache.build_seed(root, metadata, identity, directory, owner)
    assert cache.inventory(directory / 'seed') == before
    assert not (directory / 'staging').exists()


def test_abandoned_stage_and_caller_cache_are_not_adopted(project):
    repo, _, cache_root = project
    cache_root.mkdir()
    (cache_root / 'caller').write_text('keep')
    with pytest.raises(cache.Refused):
        cache.cache_owner(cache_root, create=True)
    assert (cache_root / 'caller').read_text() == 'keep'
    other, owner = cache.cache_owner(cache_root.with_name('owned'), create=True)
    (other / 'staging').mkdir()
    root, metadata, identity = cache.checkout_context(repo)
    with pytest.raises(cache.Refused, match='interrupted staging'):
        cache.build_seed(root, metadata, identity, other, owner)
    assert (other / 'staging').exists()


def test_reverse_closure_excludes_path_bearing_and_workspace_packages(tmp_path):
    target = tmp_path / 'target'
    output = target / 'debug/build/native-helper-123/output'
    output.parent.mkdir(parents=True)
    output.write_text(f'cargo:rustc-link-search=native={target}/debug/build/native-helper-123/out\n')
    metadata = {'workspace_members': ['app'], 'packages': [
        {'id': name, 'name': name} for name in ('app', 'native-helper', 'dependent', 'safe')],
        'resolve': {'nodes': [{'id': name, 'dependencies': deps} for name, deps in (
            ('app', ['dependent']), ('dependent', ['native-helper']), ('native-helper', []), ('safe', []))]}}
    assert cache.exclude_branch_and_path_outputs(target, metadata) == ['app', 'dependent', 'native-helper']


def test_concurrent_consumers_and_reader_admission(project):
    repo, consumer, _ = project
    directory, owner, identity = create_seed(project)
    peer = consumer.with_name('peer')
    run('git', 'worktree', 'add', '--detach', str(peer), cwd=repo)
    results, errors = [], []
    def consume(path):
        try:
            results.append(cache.consume(path, identity, directory, owner))
        except BaseException as exc:
            errors.append(exc)
    with cache.lock(directory, 'readers.lock', False):
        threads = [threading.Thread(target=consume, args=(path,)) for path in (consumer, peer)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
            assert not thread.is_alive()
        with pytest.raises(cache.ColdBuild, match='busy'):
            with cache.lock(directory, 'readers.lock', True):
                pytest.fail('writer admitted while readers active')
    assert not errors
    assert len(results) == 2
    before = cache.inventory(peer / 'src-tauri/target')
    file = next(p for p in (consumer / 'src-tauri/target').rglob('*') if p.is_file())
    file.write_bytes(b'consumer edit')
    assert cache.inventory(peer / 'src-tauri/target') == before
    cache.validate_seed(directory / 'seed', owner, identity)


def test_cache_aliases_and_parent_traversal_are_refused(project):
    repo, _, cache_root = project
    alias = cache_root.with_name('alias')
    alias.symlink_to(repo, target_is_directory=True)
    for path in (alias, alias / 'child', repo / '..' / 'escape', Path('relative')):
        with pytest.raises(cache.Refused):
            cache.cache_owner(path, create=True)
    assert not (repo / 'child').exists()


def test_clone_interruption_keeps_seed_and_removes_private_stage(project, monkeypatch):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    before = cache.inventory(directory)
    class InterruptedNative(PortableNative):
        def clonefile(self, source, destination, flags):
            super().clonefile(source, destination, flags)
            raise KeyboardInterrupt('fixture cancellation')
    monkeypatch.setattr(cache, 'native_library', lambda: InterruptedNative())
    with pytest.raises(KeyboardInterrupt):
        cache.consume(consumer, identity, directory, owner)
    assert cache.inventory(directory) == before
    assert not (consumer / 'src-tauri/target').exists()
    assert not list((consumer / 'src-tauri').glob('.pivan-rust-seed-*'))


def test_toolchain_recipe_and_owner_mismatches_refuse_reuse(project):
    _, consumer, _ = project
    directory, owner, identity = create_seed(project)
    for key in ('rustc', 'cargo', 'recipe'):
        changed = {**identity, key: 'different'}
        with pytest.raises(cache.ColdBuild, match='compatibility mismatch'):
            cache.consume(consumer, changed, directory, owner)
    with pytest.raises(cache.Refused, match='unowned'):
        cache.validate_seed(directory / 'seed', {'id': 'another cache'}, identity)


@pytest.mark.qualification
def test_producer_interruption_settles_cargo_and_keeps_old_seed(project):
    import signal
    import time
    repo, _, _ = project
    directory, _, _ = create_seed(project)
    before = cache.inventory(directory / 'seed')
    marker = repo.parent / 'build-started'
    (repo / 'src-tauri/build.rs').write_text(
        'fn main() { std::fs::write(std::env::var("SEED_TEST_MARKER").unwrap(), "started").unwrap(); '
        'std::thread::sleep(std::time::Duration::from_secs(30)); }\n')
    run('git', 'add', '.', cwd=repo)
    run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'slow producer', cwd=repo)
    driver = repo.parent / 'driver.py'
    driver.write_text(
        'import importlib.util, signal, sys\n'
        f'spec=importlib.util.spec_from_file_location("fixture", {str(Path(__file__).resolve())!r})\n'
        'fixture=importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)\n'
        'fixture.cache.native_library=lambda: fixture.PortableNative()\n'
        'original=fixture.cache.run_cargo\n'
        'def diagnosed(*args):\n'
        '    try: return original(*args)\n'
        '    except BaseException:\n'
        '        import traceback; traceback.print_exc(); raise\n'
        'fixture.cache.run_cargo=diagnosed\n'
        'def interrupt(*_): raise KeyboardInterrupt()\n'
        'signal.signal(signal.SIGTERM, interrupt)\n'
        'try: sys.exit(fixture.cache.main())\n'
        'except KeyboardInterrupt: sys.exit(130)\n')
    import sys
    log = repo.parent / 'interruption.log'
    with log.open('w') as stream:
        child = subprocess.Popen([sys.executable, str(driver), 'build', '--checkout', str(repo),
                                  '--cache-root', str(directory)],
                                 env={**os.environ, 'SEED_TEST_MARKER': str(marker)},
                                 stdout=stream, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 15
            while not marker.exists() and child.poll() is None and time.monotonic() < deadline:
                time.sleep(0.02)
            assert marker.exists(), log.read_text()
            child.send_signal(signal.SIGTERM)
            assert child.wait(timeout=15) == 130, log.read_text()
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=15)
    assert cache.inventory(directory / 'seed') == before
    assert not (directory / 'staging').exists()
