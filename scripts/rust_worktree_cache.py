#!/usr/bin/env python3
"""Explicit, clone-only Rust dependency seeds for trusted local Pivan checkouts.

Cargo owns freshness. No fingerprint/path rewriting, mutable target sharing, or
copy fallback is permitted. The private cache is not a hostile-same-user sandbox.
"""
import argparse
from contextlib import contextmanager
import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import uuid

try:
    import fcntl
except ImportError:  # Non-POSIX hosts are a cold path, never a copy fallback.
    fcntl = None

SCHEMA = 1
OWNER = '.pivan-rust-seed.json'
RECIPE = ['cargo', 'build', '--locked', '--workspace']


class Refused(RuntimeError):
    pass


class ColdBuild(RuntimeError):
    pass


class UnsettledCargo(Refused):
    """Keep staging when compiler child shutdown cannot be proven."""


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def json_write(path, value):
    with path.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, sort_keys=True, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())


def plain_path(value):
    """Reject aliases rather than turning an unsafe request into another path."""
    path = Path(value)
    if not path.is_absolute() or '..' in path.parts:
        raise Refused('use an absolute path without parent traversal')
    for part in (path, *path.parents):
        if part.is_symlink():
            raise Refused(f'symlink/alias is not eligible: {part}')
    return path


def native_library():
    if sys.platform != 'darwin':
        raise ColdBuild('native clonefile requires macOS; use an ordinary cold build')
    library = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
    library.clonefile.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
    library.clonefile.restype = ctypes.c_int
    library.renamex_np.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    library.renamex_np.restype = ctypes.c_int
    return library


def clone_file(source, destination):
    source, destination = Path(source), Path(destination)
    library = native_library()
    if library.clonefile(os.fsencode(source), os.fsencode(destination), 0):
        error = ctypes.get_errno()
        if error in (errno.ENOTSUP, errno.EXDEV, errno.ENOSYS, errno.EINVAL):
            raise ColdBuild('filesystem does not support this clone; use a cold build (no copy fallback)')
        raise OSError(error, os.strerror(error), str(destination))
    if source.stat().st_ino == destination.stat().st_ino:
        raise Refused('clone unexpectedly aliases source inode')
    shutil.copystat(source, destination)
    return destination


def publish_new(source, destination):
    # RENAME_EXCL atomically refuses even an empty racing destination directory.
    if native_library().renamex_np(os.fsencode(source), os.fsencode(destination), 4):
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), str(destination))


def output(command, cwd):
    return subprocess.check_output(command, cwd=cwd, text=True).strip()


def checkout_context(checkout):
    root = Path(checkout).resolve(strict=True)
    if Path(output(['git', 'rev-parse', '--show-toplevel'], root)).resolve() != root:
        raise Refused('checkout must be a Git repository root')
    backend = plain_path(root / 'src-tauri')
    if not backend.is_dir():
        raise Refused('missing src-tauri directory')
    # Ordinary preparation does not call this helper and retains all overrides.
    overrides = [key for key in os.environ if
                 (key.startswith('CARGO_PROFILE_') or key in {
                     'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR', 'CARGO_BUILD_TARGET',
                     'RUSTC', 'RUSTC_WRAPPER', 'RUSTC_WORKSPACE_WRAPPER',
                     'RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS'}) and os.environ[key]]
    if overrides:
        raise ColdBuild('caller build overrides are not eligible: ' + ', '.join(sorted(overrides)))
    metadata = json.loads(output(['cargo', 'metadata', '--locked', '--no-deps', '--format-version=1'], backend))
    if (Path(metadata['target_directory']) != backend / 'target'
            or Path(metadata.get('build_directory', metadata['target_directory'])) != backend / 'target'):
        raise ColdBuild('Cargo config selects a custom target/build directory; leave it caller-owned')
    manifests = {str(Path(p['manifest_path']).relative_to(root)): sha(Path(p['manifest_path']))
                 for p in metadata['packages'] if p['id'] in metadata['workspace_members']}
    configs = {}
    cargo_home = Path(os.environ.get('CARGO_HOME', str(Path.home() / '.cargo'))).resolve()
    config_roots = [('checkout', root / '.cargo'), ('backend', backend / '.cargo'), ('cargo-home', cargo_home)]
    for label, directory in config_roots:
        for name in ('config', 'config.toml'):
            path = directory / name
            if path.exists():
                plain_path(path)
                configs[f'{label}/{name}'] = sha(path)
    # Hash, never expose, environment values (Cargo may receive credentials).
    env = {k: hashlib.sha256(v.encode()).hexdigest() for k, v in os.environ.items()
           if k.startswith(('CARGO_', 'RUST', 'CC_', 'CXX_', 'AR_')) or k in
           ('CC', 'CXX', 'AR', 'SDKROOT', 'MACOSX_DEPLOYMENT_TARGET')}
    common = output(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], root)
    identity = {
        'schema': SCHEMA, 'repository': hashlib.sha256(common.encode()).hexdigest(),
        'rustc': output(['rustc', '-Vv'], backend), 'cargo': output(['cargo', '-V'], backend),
        'lock': sha(backend / 'Cargo.lock'), 'manifests': manifests, 'configs': configs,
        'environment': env, 'recipe': RECIPE,
    }
    return root, metadata, identity


def inventory(root):
    """Reject escaping/special entries; hash all bytes, not only the manifest."""
    result = {}
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in sorted(dirs + files):
            path = Path(directory) / name
            mode = path.lstat().st_mode
            if stat.S_ISLNK(mode) or not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                raise Refused(f'unsafe payload entry: {path}')
            if stat.S_ISREG(mode):
                result[str(path.relative_to(root))] = {
                    'sha256': sha(path), 'size': path.stat().st_size,
                    'mode': stat.S_IMODE(mode),
                }
    return result


def cache_owner(cache, create=False):
    cache = plain_path(cache)
    if not cache.exists():
        if not create:
            raise ColdBuild('seed cache is absent; use an ordinary cold build')
        if not cache.parent.is_dir():
            raise Refused('cache parent must already exist')
        cache.mkdir(mode=0o700)
        json_write(cache / OWNER, {'schema': SCHEMA, 'id': uuid.uuid4().hex})
        for name in ('producer.lock', 'readers.lock'):
            (cache / name).touch(mode=0o600, exist_ok=False)
    st = cache.stat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise Refused('cache must be a private, user-owned directory (mode 0700)')
    marker = cache / OWNER
    if not marker.is_file() or marker.is_symlink():
        raise Refused('cache is not helper-owned; no adoption or cleanup of caller data')
    owner = json.loads(marker.read_text())
    if not isinstance(owner, dict) or owner.get('schema') != SCHEMA or not isinstance(owner.get('id'), str):
        raise Refused('invalid cache ownership marker')
    allowed = {OWNER, 'producer.lock', 'readers.lock', 'seed', 'staging'}
    if {p.name for p in cache.iterdir()} - allowed:
        raise Refused('unrecognized cache entries; refusing caller data')
    for path in cache.iterdir():
        if path.is_symlink():
            raise Refused('cache contains an alias')
    return cache, owner


@contextmanager
def lock(cache, name, exclusive):
    if fcntl is None:
        raise ColdBuild('native cache locking is unavailable; use a cold build')
    path = cache / name
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        st = os.fstat(descriptor)
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_uid != os.getuid():
            raise Refused('unsafe cache lock')
        try:
            fcntl.flock(descriptor, (fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ColdBuild('seed publication/clone is busy; try later or build cold') from exc
        yield
    finally:
        os.close(descriptor)


def validate_seed(seed, owner, identity):
    if not seed.exists():
        raise ColdBuild('no completed seed; use an ordinary cold build')
    plain_path(seed)
    if {path.name for path in seed.iterdir()} != {OWNER, 'manifest.json', 'target'}:
        raise Refused('unrecognized or incomplete generation entries; preserve caller data')
    marker = plain_path(seed / OWNER)
    if not marker.is_file() or json.loads(marker.read_text()) != owner:
        raise Refused('unowned generation: ownership marker does not match cache')
    manifest_path = seed / 'manifest.json'
    plain_path(manifest_path)
    if not manifest_path.is_file():
        raise Refused('incomplete seed: manifest is missing')
    manifest = json.loads(manifest_path.read_text())
    if not isinstance(manifest, dict) or manifest.get('schema') != SCHEMA or manifest.get('owner') != owner['id'] or manifest.get('state') != 'complete':
        raise Refused('incomplete or unowned seed')
    if manifest.get('compatibility') != identity:
        raise ColdBuild('seed compatibility mismatch; rebuild the explicit cache or build cold')
    payload = seed / 'target'
    plain_path(payload)
    if not payload.is_dir() or inventory(payload) != manifest.get('files'):
        raise Refused('seed payload integrity mismatch')
    return manifest


def remove_generation(path, owner):
    """Only invoked for this invocation's stage or a validated replaced seed."""
    if {entry.name for entry in path.iterdir()} - {OWNER, 'manifest.json', 'target', 'clone-probe'}:
        raise Refused('unrecognized generation entries; preserve caller data instead of cleanup')
    marker = path / OWNER
    plain_path(marker)
    if not marker.is_file() or json.loads(marker.read_text()).get('id') != owner['id']:
        raise Refused('refusing cleanup without generation ownership')
    inventory(path)
    shutil.rmtree(path)


def run_cargo(args, backend):
    # A separate owned process group lets cancellation settle compiler children
    # before stage cleanup. No global lock is held for a consumer Cargo build.
    child = subprocess.Popen(['cargo', *args], cwd=backend, start_new_session=True)
    try:
        if child.wait() != 0:
            raise Refused('seed Cargo command failed; no seed published')
    except BaseException:
        # A second catchable cancellation must not interrupt owned-child
        # settlement and let the outer finally remove a live build directory.
        interrupts = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
        handlers = {sig: signal.signal(sig, signal.SIG_IGN) for sig in interrupts}
        try:
            for shutdown, seconds in ((signal.SIGTERM, 10), (signal.SIGKILL, 2)):
                try:
                    os.killpg(child.pid, shutdown)
                except ProcessLookupError:
                    break
                deadline = time.monotonic() + seconds
                while time.monotonic() < deadline:
                    child.poll()  # Reap Cargo, then verify the entire owned group.
                    try:
                        os.killpg(child.pid, 0)
                    except ProcessLookupError:
                        break
                    except PermissionError:
                        # Darwin can report EPERM for a just-exited zombie group
                        # between poll and killpg(0). Keep uncertainty pending;
                        # the next poll can reap the leader. Only ESRCH proves
                        # settlement, never EPERM itself. The deadline/owned
                        # shutdown escalation still refuses an inaccessible group.
                        pass
                    time.sleep(0.02)
                else:
                    continue
                break
            else:
                raise UnsettledCargo('compiler group did not settle; retain staging for inspection')
            child.wait()
        except OSError as exc:
            raise UnsettledCargo('cannot verify compiler shutdown; retain staging for inspection') from exc
        finally:
            for sig, handler in handlers.items():
                signal.signal(sig, handler)
        raise


def exclude_branch_and_path_outputs(target, metadata):
    names = set()
    for path in (target / 'debug/build').glob('*/output'):
        if str(target) in path.read_text(errors='replace'):
            names.add(path.parent.name.rsplit('-', 1)[0])
    packages = metadata['packages']
    if names - {p['name'] for p in packages}:
        raise Refused('unknown producer-path-bearing build script; cannot publish safely')
    excluded = set(metadata['workspace_members']) | {p['id'] for p in packages if p['name'] in names}
    while True:
        dependents = {node['id'] for node in metadata['resolve']['nodes']
                      if any(dependency in excluded for dependency in node['dependencies'])}
        if dependents <= excluded:
            break
        excluded |= dependents
    return sorted(excluded)


def build_seed(root, metadata, identity, cache, owner):
    native_library()  # Do not build on platforms that cannot consume a seed.
    with lock(cache, 'producer.lock', True):
        stage = cache / 'staging'
        if stage.exists():
            raise Refused('interrupted staging exists; inspect it before any manual owned-cache recovery')
        seed = cache / 'seed'
        old = None
        if seed.exists():
            # A mismatching but intact previous generation is still ours to replace.
            plain_path(seed / 'manifest.json')
            old = json.loads((seed / 'manifest.json').read_text())
            if not isinstance(old, dict):
                raise Refused('invalid previous seed manifest')
            validate_seed(seed, owner, old.get('compatibility'))
        if output(['git', 'status', '--porcelain'], root):
            raise Refused('seed producer requires a clean committed checkout')
        head = output(['git', 'rev-parse', 'HEAD'], root)
        # Full dependency resolution belongs only to explicit seed production,
        # not non-mutating status/preparation checks.
        metadata = json.loads(output(['cargo', 'metadata', '--locked', '--format-version=1'], root / 'src-tauri'))
        if any(p.get('source') is None and p['id'] not in metadata['workspace_members']
               for p in metadata['packages']):
            raise Refused('non-workspace path dependencies are not supported by this seed recipe')
        stage.mkdir(mode=0o700)
        json_write(stage / OWNER, owner)
        target = stage / 'target'
        cleanup_allowed = True
        try:
            probe = stage / 'clone-probe'
            clone_file(stage / OWNER, probe)
            probe.unlink()
            run_cargo(['build', '--locked', '--workspace', '--target-dir', str(target)], root / 'src-tauri')
            if any(p.is_dir() and p.name != 'debug' for p in target.iterdir()):
                raise Refused('non-host/default target layout is not supported by the seed recipe')
            excluded = exclude_branch_and_path_outputs(target, metadata)
            clean = ['clean', '--target-dir', str(target)]
            for package in excluded:
                clean.extend(['-p', package])
            run_cargo(clean, root / 'src-tauri')
            if checkout_context(root)[2] != identity or output(['git', 'rev-parse', 'HEAD'], root) != head or output(['git', 'status', '--porcelain'], root):
                raise Refused('producer inputs changed during build')
            manifest = {'schema': SCHEMA, 'state': 'complete', 'owner': owner['id'],
                        'compatibility': identity, 'producer': {'head': head, 'checkout': str(root)},
                        'excluded': excluded, 'files': inventory(target)}
            if not manifest['files']:
                raise Refused('no reusable dependency payload')
            json_write(stage / 'manifest.json', manifest)
            with lock(cache, 'readers.lock', True):
                if seed.exists():
                    if old is None or validate_seed(seed, owner, old.get('compatibility')) != old:
                        raise Refused('published generation changed during build; preserve it')
                    # RENAME_SWAP: readers see either complete generation. The old
                    # generation becomes our stage and is retired under the lock.
                    if native_library().renamex_np(os.fsencode(stage), os.fsencode(seed), 2):
                        error = ctypes.get_errno()
                        raise OSError(error, os.strerror(error))
                    remove_generation(stage, owner)
                else:
                    if old is not None:
                        raise Refused('published generation disappeared during build')
                    publish_new(stage, seed)
            return 'created: complete dependency seed (one bounded generation)'
        except UnsettledCargo:
            cleanup_allowed = False
            raise
        finally:
            if cleanup_allowed and stage.exists():
                remove_generation(stage, owner)


def consume(root, identity, cache, owner, check=False):
    destination = plain_path(root / 'src-tauri/target')
    if destination.exists():
        raise Refused('target already exists; leave it untouched and build normally')
    with lock(cache, 'readers.lock', False):
        manifest = validate_seed(cache / 'seed', owner, identity)
        native_library()
        if (cache / 'seed').stat().st_dev != destination.parent.stat().st_dev:
            raise ColdBuild('seed and target are on different volumes; build cold')
        if check:
            return 'available: compatible seed; native filesystem capability is tested only during cloning'
        stage = Path(tempfile.mkdtemp(prefix='.pivan-rust-seed-', dir=destination.parent))
        try:
            payload = stage / 'target'
            shutil.copytree(cache / 'seed/target', payload, copy_function=clone_file)
            if inventory(payload) != manifest['files']:
                raise Refused('cloned payload integrity mismatch')
            publish_new(payload, destination)
        finally:
            shutil.rmtree(stage)
    return 'reused: private clone target; Cargo still owns required rebuilds'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('build', 'seed', 'check'))
    parser.add_argument('--checkout', required=True)
    parser.add_argument('--cache-root', required=True)
    args = parser.parse_args(argv)
    try:
        cache_path = plain_path(args.cache_root)
        native_library()
        root, metadata, identity = checkout_context(args.checkout)
        if cache_path == root or root in cache_path.parents or cache_path in root.parents:
            raise Refused('cache and checkout must be separate, non-overlapping roots')
        cache, owner = cache_owner(cache_path, create=args.operation == 'build')
        if args.operation == 'build':
            result = build_seed(root, metadata, identity, cache, owner)
        else:
            result = consume(root, identity, cache, owner, check=args.operation == 'check')
        print(result)
        return 0
    except ColdBuild as exc:
        print(f'skipped: {exc}')
        return 3
    except (Refused, OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f'refused: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    def interrupted(signum, _frame):
        raise KeyboardInterrupt(f'interrupted by signal {signum}')
    for interrupt in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(interrupt, interrupted)
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('refused: interrupted; no incomplete target is published', file=sys.stderr)
        sys.exit(130)
