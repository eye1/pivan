from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from threading import Barrier
import unittest
from unittest.mock import Mock, patch

SOURCE = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("dev_smoke_launch", SOURCE / "scripts/dev_smoke_launch.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)

FAKE_APP = r'''
import faulthandler, http.server, json, os, pathlib, socket, socketserver, subprocess, sys, time
print('fake app: starting on Python', sys.version.split()[0], flush=True)
# A blocked server constructor otherwise leaves an empty launch log on CI.
# Stack-only evidence exposes no locals/environment and never changes readiness.
faulthandler.dump_traceback_later(4)
root = pathlib.Path(__file__).resolve().parent.parent
run = pathlib.Path(os.environ["HOME"]).parent
mode = (root / "mode").read_text()
if mode == 'stalled-start':
    # Model stack output deterministically; do not race two wall-clock timers
    # when testing its propagation through the launcher's failure diagnostics.
    faulthandler.dump_traceback()
    time.sleep(30)
if mode == 'no-dns':
    def reject_dns(*args):
        raise AssertionError('loopback fixture must not resolve a hostname')
    socket.getfqdn = reject_dns
(run / "child-env.json").write_text(json.dumps(dict(os.environ)))
if mode == 'source-call':
    for helper in ('pivan-harness', os.environ['PIVAN_APP_OPERATIONS_CLI']):
        call = subprocess.run([helper, 'echo', '', "spaces and 'quotes'", '$literal;value'], text=True, capture_output=True)
        assert call.returncode == 23, call
        assert json.loads(call.stdout) == ['echo', '', "spaces and 'quotes'", '$literal;value']
        assert call.stderr == 'source stderr\n'
    request = dict(version=1, id='fake-app', operation='capabilities', workspace=None, payload={})
    call = subprocess.run([os.environ['PIVAN_APP_OPERATIONS_CLI'], 'app'], input=json.dumps(request), text=True, capture_output=True)
    assert call.returncode == 0 and json.loads(call.stdout)['ok'], call
    (run / 'source-call-passed').touch()
if mode in ('git-preflight-pass', 'git-preflight-fail', 'git-preflight-ambiguous'):
    tools = run / 'home/Library/Application Support/com.pivan.app/runtime/git-tools'
    adapter = tools / 'a12345678901234567890123/git'
    adapter.parent.mkdir(parents=True, exist_ok=True)
    if mode == 'git-preflight-ambiguous':
        (tools / 'b12345678901234567890123').mkdir()
    adapter.write_bytes((root / 'bin/preflight-git').read_bytes())
    adapter.chmod(0o700)
if mode == 'ambient-call':
    call = subprocess.run(['pivan-harness', '--version'], text=True, capture_output=True)
    assert call.returncode == 0 and call.stdout == 'pivan-harness 0.1.50\n', call
subprocess.Popen([sys.executable, "-c", "import time; time.sleep(300)"])
(run / "app-pid").write_text(str(os.getpid()))
if mode in ('exit-after-ready', 'crash-after-ready'):
    import threading
    def quit_when_asked():
        while not (run / 'quit').exists():
            time.sleep(0.05)
        os._exit(0 if mode == 'exit-after-ready' else 3)
    threading.Thread(target=quit_when_asked, daemon=True).start()
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        print('fake app: GET received', flush=True)
        self.send_response(200); self.end_headers(); self.wfile.write(b'{"ok":true}')
    def do_POST(self):
        print('fake app: POST received', flush=True)
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if mode == 'unready':
            self.send_response(504); self.end_headers(); return
        if request['type'] == 'get-about-info':
            attempts = run / 'about-attempts'
            attempt = int(attempts.read_text()) + 1 if attempts.exists() else 1
            attempts.write_text(str(attempt))
            err = f'command fixture-{attempt} timed out after 10000ms'
            if mode == 'stall-about':
                time.sleep(60)
                return
            if mode == 'unanswered-about' or (mode == 'late-about' and attempt == 1):
                self.send_response(504); self.end_headers(); self.wfile.write(json.dumps({'error': err}).encode()); return
            if mode == 'refuse-about':
                self.send_response(409); self.end_headers(); self.wfile.write(json.dumps({'error': err + ' ' + 'x' * 10000}).encode()); return
        selection = json.loads((pathlib.Path(os.environ['HOME']) / 'Library/Application Support/com.pivan.app/workspace.json').read_text())
        about = dict(workspaceRoot=selection['workspaceRoot'], devInstanceId=os.environ['PIVAN_DEV_INSTANCE_ID'], devPort=os.environ['PIVAN_DEV_PORT'], devBridgePort=os.environ['PIVAN_DEV_BRIDGE_PORT'], buildMode='development', pid=os.getpid())
        if mode == 'wrong': about['workspaceRoot'] = '/wrong-workspace'
        if mode == 'foreign': about['pid'] = 1
        response = dict(ok=True, result=dict(ok=True, about=about))
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps(response).encode())
class LoopbackHTTPServer(http.server.HTTPServer):
    def server_bind(self):
        # HTTPServer adds a reverse-DNS lookup that stalls on hosted macOS.
        # This fixture needs only a real numeric loopback bind, not a hostname.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

server = LoopbackHTTPServer(('127.0.0.1', int(os.environ['PIVAN_DEV_BRIDGE_PORT'])), Handler)
faulthandler.cancel_dump_traceback_later()
print('fake app: server bound', flush=True)
server.serve_forever()
'''


class FixturePorts:
    def __init__(self, worker):
        block_size = 256
        if worker is None:
            index = 0
        elif worker.startswith('gw') and worker[2:].isascii() and worker[2:].isdigit():
            index = int(worker[2:]) + 1
        else:
            raise ValueError(f'not an xdist worker ID: {worker!r}')
        start = 20000 + index * block_size
        if start + block_size > 32768:
            raise ValueError(f'no fixture port block for {worker!r} below the default ephemeral ranges')
        self.block = range(start, start + block_size)
        self.cursor = 0

    def allocate(self):
        ports = []
        for _ in self.block:
            port = self.block[self.cursor]
            self.cursor = (self.cursor + 1) % len(self.block)
            with socket.socket() as ipv4, socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as ipv6:
                ipv6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                try:
                    ipv4.bind(('127.0.0.1', port))
                    ipv6.bind(('::1', port))
                except OSError as error:
                    if error.errno != errno.EADDRINUSE:
                        raise
                    continue
            ports.append(port)
            if len(ports) == 3:
                return ports
        raise RuntimeError(f'fewer than three dual-family fixture ports free in block {self.block}')


FIXTURE_PORTS = FixturePorts(os.environ.get('PYTEST_XDIST_WORKER'))


class SmokeLaunchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="pivan disposable spaces '")
        self.root = Path(self.temp.name).resolve()
        self.repo = self.root / "checkout"
        self.scratch = self.root / "scratch"
        self.fixture = self.scratch / "fixture"
        for directory in (self.repo / "scripts", self.repo / "bin", self.repo / "src-tauri", self.fixture / "epics", self.fixture / ".agents/skills"):
            directory.mkdir(parents=True)
        for name in ("README.md", "AGENTS.md"):
            (self.fixture / name).write_text("disposable fixture\n")
        for name in ("launch-dev.sh", "scripts/launch_dev_smoke.sh", "scripts/dev_smoke_launch.py",
                     "scripts/dev_smoke_about.py", "scripts/dev_smoke_rpc_fixture.py", "scripts/dev_smoke_listeners.py",
                     "scripts/dev_bridge.sh", "scripts/python_runtime.sh",
                     "scripts/cargo_worktree.py", "scripts/cargo_worktree.sh"):
            shutil.copy2(SOURCE / name, self.repo / name)
        self.executable("npm", '#!/bin/bash\n[ "$(<mode)" != prep-failure ] || exit 42\necho prepared\n')
        launcher.write_interpreter_launcher(self.repo / "bin/npx", sys.executable, self.write_body("npx-fake.py", FAKE_APP))
        for name in ("node", "cargo", "rustc"):
            self.executable(name, '#!/bin/bash\nexit 0\n')
        self.home = self.root / "operator home"
        self.home.mkdir()
        selection = self.home / "Library/Application Support/com.pivan.app/workspace.json"
        selection.parent.mkdir(parents=True)
        selection.write_text('{"workspaceRoot":"/sentinel/operator"}')
        self.selection = selection
        self.hook = self.root / "hostile hook"
        self.hook.write_text('export PIVAN_WORKSPACE_ROOT=/wrong-from-hook\ntouch "$HOME/hook-ran"\n')
        self.env = dict(os.environ, HOME=str(self.home), PATH=str(self.repo / "bin") + os.pathsep + os.environ['PATH'], BASH_ENV=str(self.hook), ENV=str(self.hook), TAURI_CONFIG='bad-config', PIVAN_TASK_PATH='/live/task', PIVAN_SOURCE_WORKTREE='/live/source', PIVAN_GUI_TASK_CREATED_CHANNEL='/live/channel', PIVAN_WORKSPACE_ROOT='/live/workspace', OPENAI_API_KEY='sentinel-secret', PIVAN_PI_RPC_SOURCE='system', PIVAN_RPC_FIXTURE='guided-prompt-capture')
        self.env.pop("PIVAN_HARNESS_PYTHON", None)
        self.env['PIVAN_APP_OPERATIONS_CLI'] = '/hostile/override'
        self.env['PYTHONPATH'] = '/hostile/python'
        self.env['PIVAN_HARNESS_RUNTIME_ROOT'] = '/hostile/runtime'
        (self.repo / "mode").write_text("ready")
        self.runs = []

    def executable(self, name, body):
        path = self.repo / "bin" / name
        path.write_text(body)
        path.chmod(0o755)

    def write_body(self, name, text):
        body = self.repo / "bin" / name
        body.write_text(text)
        return body

    def test_git_comparison_provider_is_explicit_marked_and_fails_closed(self):
        result = self.start("comparisonrefused", extra=("--git-comparison-fixture",))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("marked disposable", result.stderr)
        self.assertFalse((self.scratch / "comparisonrefused").exists())
        run = self.scratch / "provider-unit"
        (run / "bin").mkdir(parents=True)
        env = {}
        with self.assertRaises(ValueError):
            launcher.install_comparison_provider(run, self.fixture, env)
        self.assertFalse(env)
        self.assertEqual(list((run / "bin").iterdir()), [])
        provider = self.fixture / ".comparison-provider.json"
        provider.write_text('{"oid":"abc","pulls":[]}')
        launcher.install_comparison_provider(run, self.fixture, env)
        self.assertEqual(env["PIVAN_MANAGED_GIT_TOOLS_ROOT"], str(run / "fixture-git-tools"))
        executable = run / "bin/gh"
        result = subprocess.run([str(executable), "api", "graphql"], text=True, capture_output=True)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout), {"data": {"repository": {"ref": {"target": {"oid": "abc", "associatedPullRequests": {"pageInfo": {"hasNextPage": False}, "nodes": []}}}}}})
        provider.write_text('{"oid":"abc","unpublished":true}')
        result = subprocess.run([str(executable), "api", "graphql"], text=True, capture_output=True)
        self.assertEqual(json.loads(result.stdout), {"data": {"repository": {"ref": None}}})
        provider.write_text('{"oid":"abc","response":{"data":{"repository":null}}}')
        result = subprocess.run([str(executable), "api", "graphql"], text=True, capture_output=True)
        self.assertEqual(json.loads(result.stdout), {"data": {"repository": None}})
        provider.write_text('{"oid":"abc","pulls":[],"repositories":{"fixture/secondary":{"oid":"def","pulls":[]}}}')
        result = subprocess.run([str(executable), "api", "graphql", "-f", "owner=fixture", "-f", "name=secondary"], text=True, capture_output=True)
        self.assertEqual(json.loads(result.stdout)["data"]["repository"]["ref"]["target"]["oid"], "def")
        provider.write_text('{"error":"Fixture provider unavailable"}')
        result = subprocess.run([str(executable), "api", "graphql"], text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(result.stderr)
        result = subprocess.run([str(executable), "auth", "login"], text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        url = "https://github.com/fixture/repo/pull/42"
        pr = {"url": url, "number": 42, "state": "MERGED"}
        provider.write_text(json.dumps({"prViews": {url: pr, "43": {"error": "Fixture offline"}}}))
        def view(ref, fields="number,url,state"):
            return subprocess.run([str(executable), "pr", "view", ref, "--json", fields], text=True, capture_output=True)
        result = view(url)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), pr)
        for refused in (view("43"), view("44"), view(url, "number")):
            self.assertNotEqual(refused.returncode, 0)
            self.assertTrue(refused.stderr)
        pending = {**pr, "state": "OPEN", "headRefName": "change", "statusCheckRollup": [
            {"name": "Validate", "status": "IN_PROGRESS", "detailsUrl": "https://example.test/run/10"},
        ]}
        provider.write_text(json.dumps({"prViews": {url: pending}}))
        result = view(url, "number,url,state,headRefName,statusCheckRollup")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), pending)
        self.assertEqual([json.loads(line) for line in (run / "gh-pr-view.jsonl").read_text().splitlines()], [url, "43", "44", url])
        with patch.dict(os.environ, {**self.env, "PIVAN_MANAGED_GIT_TOOLS_ROOT": "/hostile/tools"}, clear=True):
            env = launcher.child_environment(self.fixture, run, "gate", [1234, 1235, 1236])
            self.assertNotIn("PIVAN_MANAGED_GIT_TOOLS_ROOT", env)

    def test_generated_launchers_exec_spaced_interpreter_path_with_exact_argv_stdin_status_and_signal(self):
        interpreter_dir = self.root / "spaced interpreter" / "bin"
        interpreter_dir.mkdir(parents=True)
        interpreter = interpreter_dir / "python3"
        interpreter.symlink_to(sys.executable)
        body = self.root / "argv probe.py"
        body.write_text(
            "import os, signal, sys\n"
            "if sys.argv[1:2] == ['signal']:\n os.kill(os.getpid(), signal.SIGTERM)\n"
            "print(repr(sys.argv[1:-1]))\n"
            "sys.stdout.write(sys.stdin.read())\n"
            "sys.exit(int(sys.argv[-1]))\n"
        )
        launcher_path = self.root / "probe-launcher"
        launcher.write_interpreter_launcher(launcher_path, str(interpreter), body)
        self.assertTrue(os.access(launcher_path, os.X_OK))
        args = ['', 'quoted "value" $HOME', 'x y']
        result = subprocess.run([str(launcher_path), *args, '7'], input='stdin kept\n', text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertEqual(result.stdout, repr(args) + '\nstdin kept\n')
        signalled = subprocess.run([str(launcher_path), 'signal', '0'], text=True, capture_output=True, timeout=30)
        self.assertEqual(signalled.returncode, -signal.SIGTERM)
        provider = self.fixture / ".comparison-provider.json"
        provider.write_text('{"oid":"abc","pulls":[]}')
        run = self.scratch / "spaced-provider"
        (run / "bin").mkdir(parents=True)
        env = {}
        with patch.object(sys, "executable", str(interpreter)):
            launcher.install_comparison_provider(run, self.fixture, env)
        gh = run / "bin/gh"
        version = subprocess.run([str(gh), "--version"], text=True, capture_output=True, timeout=30)
        self.assertEqual(version.returncode, 0, version.stderr)
        self.assertIn("gh version 2.98.0", version.stdout)
        graphql = subprocess.run([str(gh), "api", "graphql"], text=True, capture_output=True, timeout=30)
        self.assertEqual(graphql.returncode, 0, graphql.stderr)
        self.assertEqual(json.loads(graphql.stdout)["data"]["repository"]["ref"]["target"]["oid"], "abc")

    def demo_checkout(self, marker=True):
        for name in ("scripts/demo_mock_compose.mjs", "src/demo/mockFormat.ts"):
            (self.repo / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / name, self.repo / name)
        shutil.copytree(SOURCE / "demo/mocks", self.repo / "demo/mocks")
        shutil.copytree(SOURCE / "src", self.repo / "src", dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("__tests__", "*.css", "assets"))
        node = shutil.which("node", path=os.environ["PATH"])
        self.executable("node", f'#!/bin/bash\nexec {shlex.quote(node)} "$@"\n')
        if marker:
            (self.fixture / "AGENTS.md").write_text(launcher.DEMO_MARKER)

    def test_demo_requires_marker_and_is_exclusive_with_other_fixtures(self):
        self.demo_checkout(marker=False)
        result = self.start("demonomarker", extra=("--demo",))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("marked disposable demo workspace", result.stderr)
        self.assertFalse((self.scratch / "demonomarker").exists())
        (self.fixture / "AGENTS.md").write_text(launcher.DEMO_MARKER)
        for extra in (("--git-comparison-fixture",), ("--rpc-fixture", "pi-fidelity", "--source-harness"),
                      ("--branch-health-fixture", "--source-harness")):
            with self.subTest(extra=extra):
                result = self.start("demoexclusive", extra=("--demo", *extra))
                self.assertNotEqual(result.returncode, 0)
                self.assertRegex(result.stderr, "exclusive|requires its|marked disposable")
                self.assertFalse((self.scratch / "demoexclusive").exists())
        result = self.start("overlaynodemo", extra=("--overlay", str(self.root / "x.json")))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--overlay requires --demo", result.stderr)
        self.assertFalse((self.scratch / "overlaynodemo").exists())

    def test_invalid_or_symlinked_overlay_refuses_before_run_allocation(self):
        self.demo_checkout()
        bad = self.root / "bad overlay.json"
        bad.write_text('{"schema":"pivan.demo-overlay.v1","commands":{"read_log_tail":{"nothing":1}}}')
        result = self.start("demobad", extra=("--demo", "--overlay", str(bad)))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("bad overlay.json: $.commands.read_log_tail.nothing: unknown field", result.stderr)
        self.assertFalse((self.scratch / "demobad").exists())
        self.assertEqual([], list(self.scratch.glob(".demo-mock-*")))
        good = self.root / "good.json"
        good.write_text('{"schema":"pivan.demo-overlay.v1","base":null}')
        link = self.root / "link.json"
        link.symlink_to(good)
        result = self.start("demolink", extra=("--demo", "--overlay", str(link)))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("symlinks are not accepted", result.stderr)
        self.assertFalse((self.scratch / "demolink").exists())

    def test_demo_run_records_mock_identity_and_signals_only_the_child(self):
        self.demo_checkout()
        overlay = self.root / "remove one.json"
        overlay.write_text('{"schema":"pivan.demo-overlay.v1","commands":{"read_log_tail":null}}')
        result = self.start("demook", extra=("--demo", "--overlay", str(overlay)))
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / "demook"
        receipt = launcher.read_receipt(run)
        env = json.loads((run / "child-env.json").read_text())
        self.assertEqual(env["VITE_PIVAN_DEMO"], "1")
        self.assertRegex(env["VITE_PIVAN_DISPOSABLE_DEV_START"], r"^[0-9a-f]{32}$")
        self.assertEqual(env["PIVAN_DEMO_MOCK_FILE"], str(run / "demo-mock.json"))
        composed = json.loads((run / "demo-mock.json").read_text())
        self.assertEqual(composed["mock"]["schema"], "pivan.demo-mock.v1")
        self.assertIn("scan_current_workspace", composed["mock"]["commands"])
        self.assertEqual(receipt["demo"]["mock"], str(run / "demo-mock.json"))
        self.assertTrue(receipt["demo"]["base"]["name"].endswith("demo/mocks/base.ts"))
        self.assertEqual(receipt["demo"]["overlays"][0]["name"], str(overlay))
        self.assertEqual(len(receipt["demo"]["overlays"][0]["sha256"]), 64)
        self.assert_stop_succeeds(run)

    def test_ordinary_runs_never_inherit_the_demo_signal(self):
        result = self.start("plain")
        self.assertEqual(result.returncode, 0, result.stderr)
        env = json.loads((self.scratch / "plain/child-env.json").read_text())
        self.assertNotIn("VITE_PIVAN_DEMO", env)
        self.assertNotIn("PIVAN_DEMO_MOCK_FILE", env)
        self.assertNotIn("demo", launcher.read_receipt(self.scratch / "plain"))
        with patch.dict(os.environ, {**self.env, "VITE_PIVAN_DEMO": "1", "PIVAN_DEMO_MOCK_FILE": "/x"}, clear=True):
            env = launcher.child_environment(self.fixture, self.scratch / "gate", "gate", [1234, 1235, 1236])
        self.assertNotIn("VITE_PIVAN_DEMO", env)
        self.assertNotIn("PIVAN_DEMO_MOCK_FILE", env)

    def test_smoke_children_always_run_tauri_without_the_rust_watcher(self):
        with patch.dict(os.environ, {**self.env, "PIVAN_DEV_NO_WATCH": "0"}, clear=True):
            env = launcher.child_environment(self.fixture, self.scratch / "gate", "gate", [1234, 1235, 1236])
        self.assertEqual(env["PIVAN_DEV_NO_WATCH"], "1")
        self.env["PIVAN_DEV_NO_WATCH"] = "0"
        result = self.start("nowatch")
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / "nowatch"
        self.assertEqual(json.loads((run / "child-env.json").read_text())["PIVAN_DEV_NO_WATCH"], "1")
        self.assert_stop_succeeds(run)

    def test_native_git_opt_in_is_explicit_and_forwarded_without_credentials(self):
        with patch.dict(os.environ, self.env, clear=True):
            os.environ.pop('VITE_PIVAN_DEV_NATIVE_GIT_SYNC', None)
            env = launcher.child_environment(self.fixture, self.scratch / 'gate', 'gate', [1234, 1235, 1236])
            self.assertNotIn('VITE_PIVAN_DEV_NATIVE_GIT_SYNC', env)
            os.environ['VITE_PIVAN_DEV_NATIVE_GIT_SYNC'] = ' yes '
            env = launcher.child_environment(self.fixture, self.scratch / 'gate', 'gate', [1234, 1235, 1236])
            self.assertEqual(env['VITE_PIVAN_DEV_NATIVE_GIT_SYNC'], ' yes ')
            self.assertNotIn('OPENAI_API_KEY', env)

    def test_manual_diagnostic_opt_in_keeps_credential_isolation(self):
        with patch.dict(os.environ, self.env, clear=True):
            os.environ.pop('VITE_PIVAN_MANUAL_DIAGNOSTIC', None)
            env = launcher.child_environment(self.fixture, self.scratch / 'manual', 'manual', [1234, 1235, 1236])
            self.assertNotIn('VITE_PIVAN_MANUAL_DIAGNOSTIC', env)
            os.environ['VITE_PIVAN_MANUAL_DIAGNOSTIC'] = '1'
            os.environ['VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP'] = '1'
            env = launcher.child_environment(self.fixture, self.scratch / 'manual', 'manual', [1234, 1235, 1236])
            self.assertEqual(env['VITE_PIVAN_MANUAL_DIAGNOSTIC'], '1')
            self.assertEqual(env['VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP'], '1')
            self.assertNotIn('OPENAI_API_KEY', env)
            self.assertNotEqual(env['HOME'], os.environ.get('HOME'))

    def source_package(self):
        package = self.repo / 'tools/pivan-harness'
        (package / 'runtime').mkdir(parents=True, exist_ok=True)
        for name in ('managed_tools.py', 'runtime_context.py', 'app_interface.py', 'git_index_lock.py'):
            (package / name).write_text('# source package fixture\n')
        cli = package / 'cli.py'
        cli.write_text('''import json, sys
import managed_tools, runtime_context, app_interface
if sys.argv[1:] == ['--version']:
    print('pivan-harness 0.1.50')
elif sys.argv[1:] == ['app']:
    request = json.load(sys.stdin)
    print(json.dumps(dict(version=1, id=request['id'], operation='capabilities', ok=True,
                         result=dict(operations=['source-worktree.inspect']), effects=[])))
else:
    print(json.dumps(sys.argv[1:]))
    print('source stderr', file=sys.stderr)
    sys.exit(23)
''')
        self.executable('pivan-harness', '#!/bin/bash\ntouch "' + str(self.root / 'ambient-called') + '"\necho "pivan-harness 0.1.50"\n')
        return cli

    def invoke(self, *args):
        return subprocess.run(["/usr/bin/env", "-u", "BASH_ENV", "-u", "ENV", "/bin/bash", str(self.repo / "scripts/launch_dev_smoke.sh"), *args], env=self.env, text=True, capture_output=True, timeout=40)

    def relaunch(self, instance='one', *extra):
        return self.invoke('relaunch', '--scratch', str(self.scratch), '--instance', instance, '--timeout', '8', *extra)

    def diagnostics(self, run):
        sections = []
        for name in ('receipt.json', 'launch.log', 'readiness.log', 'supervisor.log', 'about-failure.log'):
            path = run / name
            if path.is_file():
                with path.open('rb') as stream:
                    stream.seek(max(0, path.stat().st_size - 4096))
                    tail = stream.read(4096).decode('utf-8', errors='replace')
                sections.append(f'--- {name} (last 4096 bytes) ---\n{tail}')
        return '\n'.join(sections)

    def assert_stop_succeeds(self, run, *extra):
        result = self.invoke('stop', '--run-dir', str(run), *extra)
        if result.returncode:
            self.assertEqual(
                result.returncode, 0,
                f'stop stdout (tail): {result.stdout[-4096:]!r}\n'
                f'stop stderr (tail): {result.stderr[-4096:]!r}\n'
                + self.diagnostics(run),
            )

    def wait_for_supervisor_settlement(self, run):
        supervisor = launcher.read_receipt(run).get('supervisorPid')
        deadline = time.monotonic() + 10
        while type(supervisor) is int and launcher.group_members(supervisor) and time.monotonic() < deadline:
            time.sleep(0.05)

    def stop_and_settle(self, run, *extra):
        self.assert_stop_succeeds(run, *extra)
        self.wait_for_supervisor_settlement(run)

    def start(self, instance="one", mode="ready", extra=(), *, timeout=8):
        (self.repo / "mode").write_text(mode)
        ports = FIXTURE_PORTS.allocate()
        self.runs.append(self.scratch / instance)
        result = self.invoke("start", "--workspace", str(self.fixture), "--scratch", str(self.scratch), "--instance", instance, "--port", str(ports[0]), "--hmr-port", str(ports[1]), "--bridge-port", str(ports[2]), "--timeout", str(timeout), *extra)
        if result.returncode:
            result.stderr += '\n' + self.diagnostics(self.scratch / instance)
        return result

    def tearDown(self):
        for run in self.runs:
            if (run / "receipt.json").exists():
                self.invoke("stop", "--run-dir", str(run))
        self.temp.cleanup()

    def managed_checkout(self):
        agent = SOURCE / 'tools/pivan-harness/runtime/agent'
        sys.path.insert(0, str(agent))
        from task_scratch import task_scratch_path
        workspace = self.root / 'managed'
        task = workspace / 'epics/E0005-epic/T0001-task'
        task.mkdir(parents=True)
        (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        self.scratch = task_scratch_path(task, create=True)
        disposable = task_scratch_path(task, category='disposable', create=True)
        self.fixture.rename(disposable / 'fixture')
        self.fixture = disposable / 'fixture'
        packaged = self.repo / 'tools/pivan-harness/runtime/agent'
        packaged.mkdir(parents=True)
        for name in ('atomic_write.py', 'scratch_layout.py', 'task_scratch.py', 'task_scratch_categories.py',
                     'git_mutation_lock.py', 'task_retention_compat.py', 'task_retention_policy.py',
                     'task_retention_identity.py', 'task_resource_fence.py', 'task_worktree_owner.py',
                     'task_retention_progress.py', 'task_source_identity.py', 'source_setup_rules.py', 'git_probe.py'):
            shutil.copy2(agent / name, packaged / name)
        shutil.copy2(agent.parent / 'worktree_paths.py', packaged.parent / 'worktree_paths.py')
        primary = self.root / 'primary'
        self.repo.rename(primary)
        subprocess.run(['git', 'init', '-q', str(primary)], check=True)
        subprocess.run(['git', '-C', str(primary), '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture'], check=True)
        (task / 'kanban.json').write_text(json.dumps(dict(schemaVersion=1, repositories=[])))
        self.register_managed_worktree(task, self.repo, 't0001-smoke')
        return task, disposable

    def register_managed_worktree(self, task, checkout, branch, *, secondary=False):
        from task_source_identity import source_alias_segment
        from task_worktree_owner import claim_new
        from worktree_paths import normalize_segment

        primary = self.root / 'primary'
        subprocess.run(['git', '-C', str(primary), 'worktree', 'add', '-qb', branch, str(checkout)], check=True)
        for child in primary.iterdir():
            if child.name != '.git':
                if child.is_dir():
                    shutil.copytree(child, checkout / child.name)
                else:
                    shutil.copy2(child, checkout / child.name)
        claim_new(checkout, task, created=True)
        metadata_path = task / 'kanban.json'
        metadata = json.loads(metadata_path.read_text())
        metadata['repositories'].append(dict(name='pivan', baseBranch='main', featureBranch=branch))
        metadata_path.write_text(json.dumps(metadata))
        segment = source_alias_segment('pivan')
        alias = (self.scratch / 'source-allocations' / segment / normalize_segment(branch) if secondary
                 else self.scratch / 'source-worktrees' / segment)
        alias.parent.mkdir(parents=True, exist_ok=True)
        alias.symlink_to(checkout, target_is_directory=True)
        return alias

    def test_managed_default_and_secondary_start_and_stop_with_separate_targets(self):
        task, disposable = self.managed_checkout()
        default = self.repo
        secondary = self.root / 'secondary'
        self.register_managed_worktree(task, secondary, 'Smoke/Secondary', secondary=True)
        default_alias = self.scratch / 'source-worktrees/pivan'
        default_link = os.readlink(default_alias)
        original_is_symlink = Path.is_symlink

        def no_default_probe(path):
            self.assertNotEqual(path, default_alias)
            return original_is_symlink(path)

        with patch.object(launcher, 'REPO', secondary), patch.object(Path, 'is_symlink', no_default_probe):
            self.assertEqual(launcher.managed_target(str(task)), secondary / 'src-tauri/target')
        for instance, checkout in (('default', default), ('secondary', secondary)):
            with self.subTest(instance=instance), patch.object(self, 'repo', checkout), \
                    patch.dict(self.env, PATH=str(checkout / 'bin') + os.pathsep + os.environ['PATH']):
                run = disposable / instance
                self.runs.append(run)
                result = self.start(instance, extra=('--task-path', str(task)))
                self.assertEqual(result.returncode, 0, result.stderr)
                receipt = launcher.read_receipt(run)
                env = json.loads((run / 'child-env.json').read_text())
                self.assertEqual(receipt['status'], 'ready')
                self.assertEqual(receipt['buildDir'], str(checkout / 'src-tauri/target'))
                self.assertEqual(env['CARGO_TARGET_DIR'], receipt['buildDir'])
                self.assert_stop_succeeds(run)
                self.assertEqual(launcher.read_receipt(run)['status'], 'stopped')
                self.assertEqual(os.readlink(default_alias), default_link)

    def test_relaunch_refuses_ineligible_receipts_without_touching_the_run(self):
        run = self.scratch / 'one'
        run.mkdir()
        receipt_file = run / 'receipt.json'
        result = self.relaunch()
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(receipt_file.exists())
        baseline = dict(schema=launcher.SCHEMA, runDir=str(run), home=str(run / 'home'), instance='one',
                        status='stopped', cleanup=launcher.CLEANUP_CONFIRMED, supervisorPid=os.getpgrp(),
                        generation=1, sourceHarness=False, rpcFixture=None,
                        gitComparisonFixture=False, branchHealthFixture=False)
        for overrides, marker, message in (
            ({'status': 'ready'}, False, "status 'ready'"),
            ({'status': 'starting'}, True, 'stop is still pending'),
            ({'cleanup': 'unknown'}, True, 'no confirmed cleanup'),
            ({'taskPath': '/other/task'}, False, 'managed and standalone must not mix'),
            ({'generation': None}, False, 'start a fresh instance'),
            ({}, False, 'process group'),
        ):
            with self.subTest(message=message):
                receipt_file.write_text(json.dumps({**baseline, **overrides}))
                before = receipt_file.read_bytes()
                if marker:
                    (run / 'stop').touch()
                result = self.relaunch()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)
                self.assertEqual(receipt_file.read_bytes(), before)
                self.assertEqual((run / 'stop').exists(), marker)
                self.assertFalse((run / 'history').exists())
                if marker:
                    (run / 'stop').unlink()
        receipt_file.write_text('[]')
        self.assertNotEqual(self.relaunch().returncode, 0)
        self.assertEqual(receipt_file.read_text(), '[]')
        (self.scratch / 'alias').symlink_to(run, target_is_directory=True)
        refused = self.relaunch('alias')
        self.assertNotEqual(refused.returncode, 0)
        self.assertTrue(refused.stderr)
        self.assertEqual((self.scratch / 'alias').readlink(), run)
        receipt_file.write_text(json.dumps(baseline))
        for option in ('--workspace', '--bridge-port', '--rpc-fixture'):
            self.assertEqual(self.relaunch('one', option, 'value').returncode, 2)
        self.assertFalse((run / 'history').exists())

    def test_relaunch_port_probe_distinguishes_listeners_and_time_wait(self):
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            origin = listener.getsockname()[1]
            other = [port for port in launcher.free_ports(3) if port != origin][:2]
            with patch.object(launcher, 'ORIGIN_RELAUNCH_WAIT', 0):
                with self.assertRaisesRegex(ValueError, rf'origin port {origin}.*listener accepting connections'):
                    launcher.relaunch_ports([origin, *other])
            listener.settimeout(1)
            with listener.accept()[0]:
                pass
            with socket.create_connection(('127.0.0.1', origin), timeout=1) as client:
                with listener.accept()[0] as server:
                    server.shutdown(socket.SHUT_WR)
                    self.assertEqual(client.recv(1), b'')
            self.assertIsNotNone(launcher.port_obstruction(origin))
        self.assertIsNone(launcher.port_obstruction(origin))
        self.assertEqual(launcher.relaunch_ports([origin, *other]), [origin, *other])

    def test_relaunch_keeps_profile_and_origin_changes_busy_bridge_and_can_restart_again(self):
        token_key = 'VITE_PIVAN_DISPOSABLE_DEV_START'
        self.env[token_key] = 'ambient-token-must-not-leak'
        start = self.start(extra=('--present-window',))
        self.assertEqual(start.returncode, 0, start.stderr)
        run = self.scratch / 'one'
        original = launcher.read_receipt(run)
        self.assertEqual(original['generation'], 1)
        first_token = json.loads((run / 'child-env.json').read_text())[token_key]
        self.assertRegex(first_token, r'^[0-9a-f]{32}$')
        selection = launcher.workspace_selection(run)
        selection.write_text(json.dumps({'workspaceRoot': str(self.fixture), 'saved': [1, 2]}, indent=4))
        saved_hash = hashlib.sha256(selection.read_bytes()).digest()
        for directory in (run / 'home', run / 'tmp', run / 'repositories', run / 'worktrees', self.fixture):
            (directory / 'saved').write_bytes(b'saved state\x00')
        self.stop_and_settle(run)
        stopped_bytes = (run / 'receipt.json').read_bytes()
        original_logs = {name: (run / name).read_bytes() for name in ('launch.log', 'about.json', 'readiness.log', 'supervisor.log')}
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(('127.0.0.1', original['ports'][2]))
            listener.listen()
            result = self.relaunch()
            self.assertEqual(result.returncode, 0, result.stderr + self.diagnostics(run))
            self.assertIsNotNone(launcher.port_obstruction(original['ports'][2]))
            listener.settimeout(1)
            with listener.accept()[0]:
                pass
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'ready')
        self.assertEqual(receipt['generation'], 2)
        self.assertEqual(receipt['ports'][:2], original['ports'][:2])
        self.assertNotIn(receipt['ports'][2], original['ports'])
        self.assertEqual(receipt['home'], original['home'])
        self.assertEqual(receipt['workspace'], original['workspace'])
        self.assertNotEqual(receipt['appPid'], original['appPid'])
        self.assertFalse(receipt['presentWindow'])
        env = json.loads((run / 'child-env.json').read_text())
        self.assertNotIn('PIVAN_DEV_PRESENT_WINDOW', env)
        self.assertEqual(env['PIVAN_DEV_NO_WATCH'], '1')
        self.assertNotIn(token_key, env)
        self.assertEqual(hashlib.sha256(selection.read_bytes()).digest(), saved_hash)
        for directory in (run / 'home', run / 'tmp', run / 'repositories', run / 'worktrees', self.fixture):
            self.assertEqual((directory / 'saved').read_bytes(), b'saved state\x00')
        archive = run / 'history/1'
        self.assertEqual(Path(receipt['previousReceipt']), archive / 'receipt.json')
        self.assertEqual((archive / 'receipt.json').read_bytes(), stopped_bytes)
        self.assertTrue((archive / 'stop').is_file())
        self.assertFalse((run / 'stop').exists())
        for name, old_bytes in original_logs.items():
            self.assertEqual((archive / name).read_bytes(), old_bytes)
        self.stop_and_settle(run)
        (self.repo / 'mode').write_text('exit-after-ready')
        result = self.relaunch('one', '--present-window')
        self.assertEqual(result.returncode, 0, result.stderr)
        third = launcher.read_receipt(run)
        self.assertEqual(third['generation'], 3)
        self.assertEqual(third['ports'][0], original['ports'][0])
        self.assertTrue(third['presentWindow'])
        self.assertTrue((run / 'history/2/receipt.json').is_file())
        (run / 'quit').touch()
        self.assert_stop_succeeds(run, '--expect-exit')
        self.assertEqual(launcher.read_receipt(run)['status'], 'exited')
        next_start = self.start('anotherfresh')
        self.assertEqual(next_start.returncode, 0, next_start.stderr)
        next_run = self.scratch / 'anotherfresh'
        next_token = json.loads((next_run / 'child-env.json').read_text())[token_key]
        self.assertRegex(next_token, r'^[0-9a-f]{32}$')
        self.assertNotEqual(next_token, first_token)
        self.assert_stop_succeeds(next_run)

    def test_relaunch_claim_is_exclusive_even_without_a_shared_build_lease(self):
        run = self.scratch / 'one'
        run.mkdir()
        (run / 'receipt.json').write_bytes(b'old receipt')
        barrier = Barrier(2, timeout=5)

        def claim():
            barrier.wait()
            try:
                return launcher.claim_generation(run, 1, run)
            except ValueError as error:
                self.assertIn('already claimed', str(error))
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: claim(), range(2)))
        archived = run / 'history/1/receipt.json'
        self.assertCountEqual(results, [archived, None])
        self.assertEqual(archived.read_bytes(), b'old receipt')

    def test_concurrent_relaunches_start_at_most_one_supervisor(self):
        start = self.start()
        self.assertEqual(start.returncode, 0, start.stderr)
        run = self.scratch / 'one'
        self.stop_and_settle(run)
        barrier = Barrier(2, timeout=5)

        def restart():
            barrier.wait()
            return self.relaunch()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: restart(), range(2)))
        self.assertEqual(sum(result.returncode == 0 for result in results), 1,
                         [result.stderr for result in results])
        self.assertEqual(launcher.read_receipt(run)['generation'], 2)
        self.assertEqual([path.name for path in (run / 'history').iterdir()], ['1'])

    def prepare_preflight_probe(self):
        body = self.write_body('preflight-git.py',
            'import json, os, sys\n'
            'from pathlib import Path\n'
            'home = Path(os.environ["HOME"])\n'
            'run = home.parent\n'
            'receipt = json.loads((run / "receipt.json").read_text())\n'
            'with (run / "git-calls.jsonl").open("a") as calls:\n'
            '    calls.write(json.dumps(dict(args=sys.argv[1:], env=dict(os.environ),\n'
            '        cwd=os.getcwd(), status=receipt["status"], verified=(run / "about.json").exists())) + "\\n")\n'
            'if (Path(__file__).resolve().parents[1] / "mode").read_text() == "git-preflight-fail":\n'
            '    print("fixture Git unavailable", file=sys.stderr)\n'
            '    sys.exit(42)\n'
            'print("git version 1.2.3")\n')
        launcher.write_interpreter_launcher(self.repo / 'bin/preflight-git', sys.executable, body)

    def test_git_publishing_fixture_runs_preflight_once_before_ready(self):
        self.source_package()
        self.prepare_preflight_probe()
        result = self.start_preflight_fixture('gitpassed', 'git-preflight-pass')
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'gitpassed'
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'ready')
        check = receipt['gitPreflight']
        self.assertEqual(check, dict(status='passed', exitCode=0, version='git version 1.2.3', path=str(
            run / 'home/Library/Application Support/com.pivan.app/runtime/git-tools/a12345678901234567890123/git')))
        calls = (run / 'git-calls.jsonl').read_text().splitlines()
        self.assertEqual(len(calls), 1)
        call = json.loads(calls[0])
        self.assertEqual(call['args'], ['--version'])
        self.assertEqual(call['cwd'], receipt['home'])
        self.assertEqual(call['status'], 'starting')
        self.assertTrue(call['verified'])
        runtime_env = {'PWD', 'SHLVL', 'LC_CTYPE', '__CF_USER_TEXT_ENCODING'}
        self.assertEqual({key: value for key, value in call['env'].items() if key not in runtime_env}, {
            'HOME': receipt['home'], 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin'})
        self.assertIn(check['version'], (run / 'supervisor.log').read_text())

    def start_preflight_fixture(self, instance, mode, fixture='task-created'):
        driver, marker = {
            'task-created': ('task_created_rpc_driver.py', '# Disposable task-created smoke workspace\n'),
            'guided-prompt-capture': ('guided_prompt_capture_rpc_driver.py', '# Disposable guided-prompt capture workspace\n'),
        }[fixture]
        (self.fixture / 'AGENTS.md').write_text(marker)
        drivers = self.repo / 'tools/pivan-harness/tests/fixtures'
        drivers.mkdir(parents=True, exist_ok=True)
        (drivers / driver).write_text('print("fixture Pi")\n')
        return self.start(instance, mode, ('--source-harness', '--rpc-fixture', fixture))

    def test_git_publishing_fixture_fails_visibly_without_working_adapter(self):
        self.source_package()
        self.prepare_preflight_probe()
        for instance, mode, exit_code, error in (
            ('gitmissing', 'ready', None, 'Git adapter missing'),
            ('gitambiguous', 'git-preflight-ambiguous', None, 'ambiguous adapter storage'),
            ('gitfailed', 'git-preflight-fail', 42, 'git --version exited 42: fixture Git unavailable'),
        ):
            with self.subTest(instance=instance):
                result = self.start_preflight_fixture(instance, mode)
                self.assertNotEqual(result.returncode, 0)
                receipt = launcher.read_receipt(self.scratch / instance)
                self.assertEqual(receipt['status'], 'failed')
                self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
                self.assertEqual(receipt['gitPreflight']['status'], 'failed')
                self.assertEqual(receipt['gitPreflight']['exitCode'], exit_code)
                self.assertIn(error, receipt['gitPreflight']['error'])
                self.assertIn(f"Git preflight failed: {receipt['gitPreflight']['error']}", result.stderr)

    def test_nonpublishing_launches_leave_git_alone_even_when_provisioned(self):
        self.source_package()
        self.prepare_preflight_probe()
        for instance, fixture in (('nonpublishing', 'guided-prompt-capture'), ('norpc', None)):
            with self.subTest(instance=instance):
                mode = 'git-preflight-fail'
                result = (self.start_preflight_fixture(instance, mode, fixture) if fixture
                          else self.start(instance, mode))
                self.assertEqual(result.returncode, 0, result.stderr)
                run = self.scratch / instance
                self.assertNotIn('gitPreflight', launcher.read_receipt(run))
                self.assertFalse((run / 'git-calls.jsonl').exists())
                self.assert_stop_succeeds(run)

    def test_relaunch_managed_reprobes_source_and_retains_independent_evidence(self):
        task, disposable = self.managed_checkout()
        cli = self.source_package()
        marker = self.fixture / 'AGENTS.md'
        marker.write_text('# Disposable task-created smoke workspace\n')
        drivers = self.repo / 'tools/pivan-harness/tests/fixtures'
        drivers.mkdir(parents=True)
        (drivers / 'task_ready_rpc_driver.py').write_text('print("fixture Pi")\n')
        (drivers / 'remote_ci_repair_app.py').write_text(
            'import pathlib, sys\n'
            'run = pathlib.Path(sys.argv[2])\n'
            '(run / "core").mkdir()\n'
            '(run / "core/package.json").write_text("{}")\n'
            '(pathlib.Path(sys.argv[3]).parent.parent / "provider.json").write_text("{}")\n'
        )
        self.prepare_preflight_probe()
        result = self.start(mode='git-preflight-pass', extra=('--task-path', str(task), '--source-harness', '--rpc-fixture', 'remote-ci-repair'))
        run = disposable / 'one'
        self.runs.append(run)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.stop_and_settle(run)
        previous = launcher.read_receipt(run)
        evidence = Path(previous['evidenceDir'])
        old_evidence = {path.name: path.read_bytes() for path in evidence.iterdir() if path.is_file()}
        for changed in (str(task.with_name('T0001-other')), None):
            argv = ('--task-path', changed) if changed else ('--scratch', str(disposable))
            wrong = self.relaunch('one', *argv)
            self.assertNotEqual(wrong.returncode, 0)
            self.assertFalse((run / 'history').exists())
            self.assertEqual(launcher.read_receipt(run), previous)
        cli.write_text(cli.read_text().replace('pivan-harness 0.1.50', 'pivan-harness 0.1.51'))
        (run / 'bin/pi').write_text('stale adapter')
        marker.write_text('# Not the required fixture\n')
        refused = self.relaunch('one', '--task-path', str(task))
        self.assertNotEqual(refused.returncode, 0)
        self.assertEqual(launcher.read_receipt(run), previous)
        self.assertFalse((run / 'history').exists())
        marker.write_text('# Disposable task-created smoke workspace\n')
        core = run / 'core/package.json'
        saved_core = core.read_bytes()
        core.unlink()
        refused = self.relaunch('one', '--task-path', str(task))
        self.assertNotEqual(refused.returncode, 0)
        self.assertEqual(launcher.read_receipt(run), previous)
        self.assertFalse((run / 'history').exists())
        core.write_bytes(saved_core)
        result = self.relaunch('one', '--task-path', str(task))
        self.assertEqual(result.returncode, 0, result.stderr)
        receipt = launcher.read_receipt(run)
        self.assertTrue(receipt['sourceHarness'])
        self.assertEqual(receipt['rpcFixture'], 'remote-ci-repair')
        self.assertEqual(receipt['gitPreflight']['status'], 'passed')
        self.assertEqual(len((run / 'git-calls.jsonl').read_text().splitlines()), 2)
        self.assertEqual(receipt['harness']['probe']['version'], 'pivan-harness 0.1.51')
        self.assertIn('task_ready_rpc_driver.py', (run / 'bin/pi').read_text())
        self.assertEqual(receipt['buildDir'], previous['buildDir'])
        self.assertEqual(Path(receipt['evidenceDir']), evidence.with_name('one-g2'))
        self.assertEqual(Path(receipt['previousReceipt']).read_bytes(), old_evidence['receipt.json'])
        for name, payload in old_evidence.items():
            self.assertEqual((evidence / name).read_bytes(), payload)
        self.assert_stop_succeeds(run)

    def test_relaunch_reinstalls_the_saved_git_provider(self):
        self.source_package()
        marker = self.fixture / 'AGENTS.md'
        provider = self.repo / 'tools/pivan-harness/tests/fixtures/protected_branch_native.py'
        provider.parent.mkdir(parents=True)
        provider.write_text('raise SystemExit("fixture only")\n')
        (self.fixture / '.comparison-provider.json').write_text('{"oid":"abc","pulls":[]}')
        script = self.repo / 'scripts/dev_smoke_launch.py'
        script.write_text(script.read_text().replace('if __name__ == "__main__":', '''
original_write_receipt = write_receipt
def write_receipt(run, receipt):
    original_write_receipt(run, receipt)
    if receipt['status'] == 'stopped':
        time.sleep(1.5)

if __name__ == "__main__":'''))
        for instance, text, flags, option in (
            ('comparison', '# Disposable Git comparison fixture\n', ('--git-comparison-fixture',), 'gitComparisonFixture'),
            ('branch', '# Disposable protected-branch fixture\n', ('--source-harness', '--branch-health-fixture'), 'branchHealthFixture'),
        ):
            with self.subTest(instance=instance):
                marker.write_text(text)
                result = self.start(instance, extra=flags)
                self.assertEqual(result.returncode, 0, result.stderr)
                run = self.scratch / instance
                self.stop_and_settle(run)
                adapter = run / 'bin' / ('gh' if instance == 'comparison' else 'pivan-harness')
                adapter.write_text('stale adapter')
                result = self.relaunch(instance)
                self.assertEqual(result.returncode, 0, result.stderr)
                receipt = launcher.read_receipt(run)
                self.assertTrue(receipt[option])
                self.assertNotEqual(adapter.read_text(), 'stale adapter')
                if instance == 'branch':
                    self.assertEqual(receipt['harness']['providerFixture'], str(provider))
                    self.assertFalse((run / 'bin/pi').exists())
                else:
                    self.assertTrue(receipt['syntheticGitComparisonProvider'])
                self.assert_stop_succeeds(run)

    def test_relaunch_demo_uses_composed_mock_even_if_overlay_is_gone(self):
        self.demo_checkout()
        overlay = self.root / 'one.json'
        overlay.write_text('{"schema":"pivan.demo-overlay.v1","commands":{"read_log_tail":null}}')
        result = self.start(extra=('--demo', '--overlay', str(overlay)))
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        self.stop_and_settle(run)
        demo = launcher.read_receipt(run)['demo']
        mock = Path(demo['mock'])
        before = (mock.stat().st_ino, mock.read_bytes())
        overlay.unlink()
        result = self.relaunch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(launcher.read_receipt(run)['demo'], demo)
        self.assertEqual((mock.stat().st_ino, mock.read_bytes()), before)
        self.assertEqual(json.loads((run / 'child-env.json').read_text())['PIVAN_DEMO_MOCK_FILE'], str(mock))

    def test_failed_relaunch_keeps_original_and_current_diagnostics(self):
        start = self.start()
        self.assertEqual(start.returncode, 0, start.stderr)
        run = self.scratch / 'one'
        self.stop_and_settle(run)
        before = (run / 'receipt.json').read_bytes()
        (self.repo / 'mode').write_text('prep-failure')
        failed = self.relaunch()
        self.assertNotEqual(failed.returncode, 0)
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['generation'], 2)
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
        self.assertEqual(Path(receipt['previousReceipt']).read_bytes(), before)
        self.assertTrue((run / 'supervisor.log').is_file())
        self.wait_for_supervisor_settlement(run)
        (self.repo / 'mode').write_text('ready')
        ready = self.relaunch()
        self.assertEqual(ready.returncode, 0, ready.stderr)
        self.assertEqual(launcher.read_receipt(run)['generation'], 3)
        self.assertEqual(json.loads((run / 'history/2/receipt.json').read_text()), receipt)

    def test_terminal_run_receipt_is_not_visible_before_retained_evidence(self):
        run, evidence = self.scratch / 'run', self.scratch / 'retained'
        run.mkdir()
        evidence.mkdir()
        receipt = dict(schema=launcher.SCHEMA, runDir=str(run), evidenceDir=str(evidence), status='ready')
        launcher.write_receipt(run, receipt)
        replace = Path.replace

        def observe_publication(source, destination):
            if destination == evidence / 'receipt.json':
                self.assertEqual(launcher.read_receipt(run)['status'], 'ready')
            return replace(source, destination)

        terminal = dict(receipt, status='stopped', cleanup=launcher.CLEANUP_CONFIRMED)
        with patch.object(Path, 'replace', observe_publication):
            launcher.write_receipt(run, terminal)
        self.assertEqual(launcher.read_receipt(run), terminal)
        self.assertEqual(json.loads((evidence / 'receipt.json').read_text()), terminal)

    def test_managed_categories_separate_build_runtime_and_persisted_evidence(self):
        task, disposable = self.managed_checkout()
        result = self.start(extra=('--task-path', str(task)))
        run = disposable / 'one'
        self.runs.append(run)
        self.assertEqual(result.returncode, 0, result.stderr)
        receipt = launcher.read_receipt(run)
        evidence = self.scratch / 'evidence/one'
        self.assertEqual(receipt['evidenceDir'], str(evidence))
        env = json.loads((run / 'child-env.json').read_text())
        self.assertEqual(Path(env['CARGO_TARGET_DIR']), self.repo / 'src-tauri/target')
        self.assertEqual(receipt['buildDir'], env['CARGO_TARGET_DIR'])
        self.assertIn('source worktree', receipt['buildOwnership'])
        self.assertEqual(env['PIVAN_STATE_LOG_DIR'], str(evidence / 'state-log'))
        self.assertTrue((evidence / 'launch.log').exists())
        self.assertFalse((run / 'launch.log').exists())
        self.assertTrue((evidence / 'about.json').exists())
        self.assert_stop_succeeds(run)
        self.assertEqual(json.loads((evidence / 'receipt.json').read_text())['status'], 'stopped')
        self.assertEqual(next(disposable.glob('.pivan-category-*')).read_bytes(), b'')

    def test_managed_repeated_runs_keep_target_and_refuse_competing_run(self):
        task, disposable = self.managed_checkout()
        script = self.repo / 'scripts/dev_smoke_launch.py'
        script.write_text(script.read_text().replace('if __name__ == "__main__":', '''
original_write_receipt = write_receipt
def write_receipt(run, receipt):
    original_write_receipt(run, receipt)
    if receipt['status'] == 'stopped' and run.name == 'one':
        deadline = time.monotonic() + 10
        while not (run / 'allow-supervisor-exit').exists() and time.monotonic() < deadline:
            time.sleep(0.01)

if __name__ == "__main__":'''))
        target = self.repo / 'src-tauri/target'
        target.mkdir()
        sentinel = target / 'compiled-state'
        sentinel.write_bytes(b'keep compiler state')
        flags = ('--task-path', str(task))
        first = self.start(extra=flags)
        run = disposable / 'one'
        self.runs.append(run)
        self.assertEqual(first.returncode, 0, first.stderr)
        competing = self.start('competing', extra=flags)
        self.assertNotEqual(competing.returncode, 0)
        self.assertTrue(competing.stderr)
        self.assertFalse((disposable / 'competing').exists())
        self.assert_stop_succeeds(run)
        supervisor_pid = launcher.read_receipt(run)['supervisorPid']
        try:
            os.kill(supervisor_pid, 0)
            second = self.start('second', extra=flags)
            self.runs.append(disposable / 'second')
            self.assertEqual(second.returncode, 0, second.stderr)
            os.kill(supervisor_pid, 0)
        finally:
            (run / 'allow-supervisor-exit').touch()
        self.assertEqual(launcher.read_receipt(disposable / 'second')['buildDir'], str(target))
        self.assertEqual(sentinel.read_bytes(), b'keep compiler state')

    def test_managed_foreign_target_override_alias_and_owner_refuse_without_allocating(self):
        task, disposable = self.managed_checkout()
        target = self.repo / 'src-tauri/target'
        foreign = self.root / 'foreign'
        foreign.mkdir()
        sentinel = foreign / 'sentinel'
        sentinel.write_text('unchanged')
        flags = ('--task-path', str(task))
        self.env['CARGO_TARGET_DIR'] = str(foreign)
        result = self.start('override', extra=flags)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((disposable / 'override').exists())
        self.env.pop('CARGO_TARGET_DIR')
        target.symlink_to(foreign, target_is_directory=True)
        result = self.start('alias', extra=flags)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((disposable / 'alias').exists())
        target.unlink()
        alias = self.scratch / 'source-worktrees/pivan'
        alias.unlink()
        alias.symlink_to(self.root / 'primary', target_is_directory=True)
        result = self.start('foreign', extra=flags)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((disposable / 'foreign').exists())
        self.assertEqual(sentinel.read_text(), 'unchanged')
        self.assertEqual(list(foreign.iterdir()), [sentinel])

    def assert_managed_refusal(self, task, disposable, instance, error):
        result = self.start(instance, extra=('--task-path', str(task)))
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertTrue(result.stderr)
        self.assertFalse((disposable / instance).exists())
        self.assertFalse((self.scratch / 'evidence').exists())

    def test_managed_secondary_bad_aliases_refuse_without_allocating(self):
        task, disposable = self.managed_checkout()
        secondary = self.root / 'secondary'
        alias = self.register_managed_worktree(task, secondary, 'Smoke/Secondary', secondary=True)
        default_alias = self.scratch / 'source-worktrees/pivan'
        default_link = os.readlink(default_alias)
        other = self.root / 'other'
        self.register_managed_worktree(task, other, 'Smoke/Other', secondary=True)
        foreign = self.root / 'foreign'
        foreign.mkdir()
        error = 'managed source does not match the current task repository/alias'
        alias.unlink()
        with patch.object(self, 'repo', secondary):
            self.assert_managed_refusal(task, disposable, 'missingalias', error)
            for instance, target in (('dangling', self.root / 'gone'), ('other', other),
                                     ('primary', self.root / 'primary'), ('foreign', foreign),
                                     ('crosswired', Path(default_link))):
                with self.subTest(instance=instance):
                    alias.symlink_to(target, target_is_directory=True)
                    self.assert_managed_refusal(task, disposable, instance, error)
                    alias.unlink()
                    self.assertEqual(os.readlink(default_alias), default_link)
            alias.mkdir()
            self.assert_managed_refusal(task, disposable, 'physicalalias', error)
            alias.rmdir()
            alias.symlink_to(secondary, target_is_directory=True)
            allocations = alias.parent
            redirected = self.root / 'redirected-allocations'
            allocations.rename(redirected)
            allocations.symlink_to(redirected, target_is_directory=True)
            self.assertEqual(alias.resolve(strict=True), secondary)
            self.assert_managed_refusal(task, disposable, 'redirectedparent', error)
        self.assertEqual(os.readlink(default_alias), default_link)
        self.assertFalse((secondary / 'src-tauri/target').exists())

    def test_managed_secondary_bad_registration_or_target_refuses_without_allocating(self):
        task, disposable = self.managed_checkout()
        secondary = self.root / 'secondary'
        self.register_managed_worktree(task, secondary, 'Smoke/Secondary', secondary=True)
        from task_worktree_owner import NAME, registration

        owner_path = registration(secondary) / NAME
        original_owner = owner_path.read_bytes()
        metadata_path = task / 'kanban.json'
        original_metadata = metadata_path.read_bytes()
        rows = json.loads(original_metadata)['repositories']
        default_alias = self.scratch / 'source-worktrees/pivan'
        default_link = os.readlink(default_alias)
        target = secondary / 'src-tauri/target'
        foreign = self.root / 'foreign-target'
        foreign.mkdir()
        with patch.object(self, 'repo', secondary):
            for instance, records in (('norow', rows[:1]), ('duplicaterow', rows + [rows[-1]])):
                with self.subTest(instance=instance):
                    metadata_path.write_text(json.dumps(dict(schemaVersion=1, repositories=records)))
                    self.assert_managed_refusal(task, disposable, instance, 'task repository/alias')
            metadata_path.write_bytes(original_metadata)
            for field, value in (('exclusive', False), ('task', 'epics/E0005-epic/T0002-foreign')):
                with self.subTest(field=field):
                    receipt = json.loads(original_owner)
                    receipt[field] = value
                    owner_path.write_text(json.dumps(receipt))
                    self.assert_managed_refusal(task, disposable, field, 'not exclusively owned by this task')
            owner_path.write_bytes(original_owner)
            target.symlink_to(foreign, target_is_directory=True)
            self.assert_managed_refusal(task, disposable, 'targetlink', 'symlink component is unsafe')
            target.unlink()
            with patch.dict(self.env, CARGO_TARGET_DIR=str(foreign)):
                self.assert_managed_refusal(task, disposable, 'foreigntarget', 'foreign CARGO_TARGET_DIR')
            native = target.parent
            moved = native.with_name('saved-native')
            native.rename(moved)
            native.symlink_to(moved, target_is_directory=True)
            self.assert_managed_refusal(task, disposable, 'nativelink', 'symlink component is unsafe')
        self.assertEqual(os.readlink(default_alias), default_link)
        self.assertFalse(target.exists())
        self.assertEqual(list(foreign.iterdir()), [])

    def test_managed_unregistered_category_folder_refuses_with_cause_and_fix(self):
        task, disposable = self.managed_checkout()
        from task_scratch_categories import receipt_name
        receipt = self.root / 'managed/scratch.noindex/.pivan-maintenance' / receipt_name(task, 'disposable')
        original = receipt.read_bytes()
        receipt.unlink()
        for mode in (0o755, 0o700):
            with self.subTest(mode=oct(mode)):
                disposable.chmod(mode)
                result = self.start(f'unregistered{mode:o}', extra=('--task-path', str(task)))
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertNotIn('Errno', result.stderr)
                self.assertNotIn('owner-private', result.stderr)
                self.assertFalse((disposable / f'unregistered{mode:o}').exists())
                self.assertFalse((self.scratch / 'evidence').exists())
        receipt.write_bytes(original)
        disposable.chmod(0o700)

    def test_managed_primary_foreign_owner_and_replaced_identity_refuse(self):
        task, disposable = self.managed_checkout()
        from task_worktree_owner import NAME, registration
        with patch.object(launcher, 'REPO', self.root / 'primary'):
            with self.assertRaisesRegex(ValueError, 'physical linked worktree'):
                launcher.managed_target(str(task))
        owner_path = registration(self.repo) / NAME
        original = owner_path.read_bytes()
        for field, value in (('exclusive', False), ('task', 'epics/E0005-epic/T0002-foreign'),
                             ('identity', ['replaced']), ('taskIdentity', ['replaced'])):
            with self.subTest(field=field):
                receipt = json.loads(original)
                receipt[field] = value
                owner_path.write_text(json.dumps(receipt))
                result = self.start('bad' + field, extra=('--task-path', str(task)))
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((disposable / ('bad' + field)).exists())
                self.assertFalse((self.repo / 'src-tauri/target').exists())
        owner_path.write_bytes(original)
        native = self.repo / 'src-tauri'
        native.rename(self.repo / 'saved-native')
        native.symlink_to(self.repo / 'saved-native', target_is_directory=True)
        result = self.start('nativealias', extra=('--task-path', str(task)))
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((disposable / 'nativealias').exists())

    def test_managed_build_binding_detects_target_replacement(self):
        task, _ = self.managed_checkout()
        target = self.repo / 'src-tauri/target'
        target.mkdir()
        with patch.object(launcher, 'REPO', self.repo):
            receipt = dict(taskPath=str(task), buildDir=str(target), buildBinding=launcher.build_binding(target))
            target.rename(target.with_name('saved-target'))
            target.mkdir()
            with self.assertRaisesRegex(ValueError, 'identity replaced'):
                launcher.verify_build_binding(receipt)
        self.assertTrue(target.with_name('saved-target').is_dir())

    def test_managed_failed_run_preserves_shared_target_and_original_evidence(self):
        task, disposable = self.managed_checkout()
        target = self.repo / 'src-tauri/target'
        target.mkdir()
        sentinel = target / 'compiler-state'
        sentinel.write_text('survives failure')
        result = self.start(mode='prep-failure', extra=('--task-path', str(task)))
        run = disposable / 'one'
        self.runs.append(run)
        self.assertEqual(result.returncode, 42, result.stderr)
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['launchExitCode'], 42)
        self.assertTrue(receipt['error'])
        self.assertEqual(next(disposable.glob('.pivan-category-*')).read_bytes(), b'')
        self.assertEqual(sentinel.read_text(), 'survives failure')
        self.assertEqual(json.loads((self.scratch / 'evidence/one/receipt.json').read_text())['status'], 'failed')

    def test_managed_cleanup_failure_keeps_original_errors_and_category(self):
        task, disposable = self.managed_checkout()
        marker = next(disposable.glob('.pivan-category-*'))
        marker.write_bytes(b'preserve-recovery-v1\n')
        receipt = dict(taskPath=str(task), status='starting', evidenceDir=str(self.scratch / 'evidence'))
        with patch.object(launcher, 'REPO', self.repo), \
             patch.object(launcher, 'acquire'), \
             patch.object(launcher.signal, 'signal'), \
             patch.object(launcher, 'read_receipt', return_value=receipt), \
             patch.object(launcher, 'write_receipt') as written, \
             patch.object(launcher, 'verify_build_binding', side_effect=ValueError('original launch binding failure')), \
             patch.object(launcher, 'cleanup', side_effect=RuntimeError('owned cleanup uncertain; foreign listener retained')), \
             patch.object(launcher.os, 'close') as close:
            self.assertEqual(launcher.supervise(disposable, 1, launcher.FD), 1)
            close.assert_not_called()
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['error'], 'original launch binding failure')
        self.assertEqual(receipt['cleanup'], 'owned cleanup uncertain; foreign listener retained')
        self.assertEqual(marker.read_bytes(), b'preserve-recovery-v1\n')
        self.assertEqual(written.call_args.args[1], receipt)

    def test_old_location_receipt_stop_does_not_adopt_or_remove_build(self):
        run = self.scratch / 'old'
        run.mkdir()
        old_target = self.scratch / 'pivan-build-old'
        old_target.mkdir()
        (old_target / 'sentinel').write_text('old compiled state')
        receipt = dict(schema=launcher.SCHEMA, runDir=str(run), status='stopped', buildDir=str(old_target),
                       recoveryHold='historical observation', recoveryHoldError='historical failure')
        launcher.write_receipt(run, receipt)
        self.assert_stop_succeeds(run)
        self.assertEqual(launcher.read_receipt(run), receipt)
        self.assertEqual((old_target / 'sentinel').read_text(), 'old compiled state')

    def start_then_quit(self, instance, mode, settle=False):
        result = self.start(instance, mode=mode)
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / instance
        (run / 'quit').touch()
        if settle:
            self.assertEqual(launcher.wait_terminal(run, 20)['status'], 'failed', self.diagnostics(run))
        return run

    def test_expected_clean_exit_after_readiness_stops_successfully(self):
        run = self.start_then_quit('quit', 'exit-after-ready')
        self.assert_stop_succeeds(run, '--expect-exit')
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'exited')
        self.assertEqual((receipt['launchExitCode'], receipt['exitPhase']), (0, 'after-readiness'))
        self.assertIn('launch exited after readiness: 0', receipt['exitObservation'])
        self.assertNotIn('error', receipt)
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
        self.assert_process_not_running(receipt['appPid'])
        self.assert_stop_succeeds(run, '--expect-exit')
        self.assertEqual(launcher.read_receipt(run), receipt)

    def test_unexpected_or_unclean_exit_after_readiness_still_fails(self):
        for instance, mode, extra in (('undeclared', 'exit-after-ready', ()),
                                      ('nonzero', 'crash-after-ready', ('--expect-exit',))):
            with self.subTest(instance=instance):
                run = self.start_then_quit(instance, mode, settle=not extra)
                result = self.invoke('stop', '--run-dir', str(run), *extra)
                self.assertEqual(result.returncode, 1, result.stderr)
                receipt = launcher.read_receipt(run)
                self.assertEqual(receipt['status'], 'failed')
                self.assertEqual(receipt['exitPhase'], 'after-readiness')
                self.assertEqual(receipt['launchExitCode'], 0 if mode == 'exit-after-ready' else 3)
                self.assertNotIn('expectedExit', receipt)

    def test_expect_exit_refuses_exit_before_readiness(self):
        self.assertEqual(self.start(mode='prep-failure').returncode, 42)
        run = self.scratch / 'one'
        result = self.invoke('stop', '--run-dir', str(run), '--expect-exit')
        self.assertEqual(result.returncode, 1, result.stderr)
        receipt = launcher.read_receipt(run)
        self.assertEqual((receipt['status'], receipt['exitPhase']), ('failed', 'before-readiness'))

    def test_expect_exit_without_app_exit_stops_but_fails(self):
        result = self.start()
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        with patch.object(launcher, 'EXPECTED_EXIT_WAIT', 0.3), patch('builtins.print'):
            self.assertEqual(launcher.stop(str(run), expect_exit=True), 1)
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'stopped')
        self.assert_process_not_running(receipt['appPid'])

    def test_expect_exit_refuses_unconfirmed_cleanup(self):
        run = self.scratch / 'uncertain'
        run.mkdir()
        receipt = dict(schema=launcher.SCHEMA, runDir=str(run), status='failed', launchExitCode=0,
                       exitPhase='after-readiness', error='launch exited after readiness: 0; see launch.log',
                       cleanup='cleanup incomplete; remaining owned PIDs: [12345]')
        launcher.write_receipt(run, receipt)
        result = self.invoke('stop', '--run-dir', str(run), '--expect-exit')
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(launcher.read_receipt(run), receipt)

    def test_presentation_is_explicit_scrubbed_and_recorded_without_credentials(self):
        self.env['PIVAN_DEV_PRESENT_WINDOW'] = '1'
        ordinary = self.start('ordinary')
        self.assertEqual(ordinary.returncode, 0, ordinary.stderr)
        run = self.scratch / 'ordinary'
        env = json.loads((run / 'child-env.json').read_text())
        self.assertNotIn('PIVAN_DEV_PRESENT_WINDOW', env)
        self.assertFalse(launcher.read_receipt(run)['presentWindow'])
        ordinary_config = json.loads((run / 'tmp/pivan-tauri-dev-ordinary.json').read_text())
        for property in ('alwaysOnTop', 'visible', 'focus', 'backgroundThrottling'):
            self.assertNotIn(property, ordinary_config['app']['windows'][0])
        self.assert_stop_succeeds(run)
        presented = self.start('presented', extra=('--present-window',))
        self.assertEqual(presented.returncode, 0, presented.stderr)
        run = self.scratch / 'presented'
        env = json.loads((run / 'child-env.json').read_text())
        self.assertEqual(env['PIVAN_DEV_PRESENT_WINDOW'], '1')
        self.assertNotIn('OPENAI_API_KEY', env)
        self.assertTrue(launcher.read_receipt(run)['presentWindow'])
        config = json.loads((run / 'tmp/pivan-tauri-dev-presented.json').read_text())
        window = config['app']['windows'][0]
        self.assertNotIn('alwaysOnTop', window)
        self.assertTrue(window['visible'])
        self.assertTrue(window['focus'])
        self.assertEqual(window['backgroundThrottling'], 'disabled')
        self.assertNotIn('security', config['app'])
        self.assertNotIn('capabilities', config)

    def assert_process_not_running(self, pid):
        observed = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'stat='], text=True, capture_output=True)
        state = observed.stdout.strip()
        if observed.returncode == 1 and not state and not observed.stderr.strip():
            return
        self.assertEqual(observed.returncode, 0, observed.stderr)
        self.assertEqual(observed.stderr.strip(), '')
        self.assertTrue(state.startswith('Z') and len(state.split()) == 1,
                        f'owned PID {pid} is still live or has unknown state: {state!r}')

    def test_stopped_process_assertion_refuses_live_and_unknown_states(self):
        with self.assertRaises(AssertionError):
            self.assert_process_not_running(os.getpid())
        cases = ((1, '', '', True), (0, 'Z+', '', True),
                 (0, 'S', '', False), (0, '', '', False),
                 (1, 'Z', '', False), (1, '', 'denied', False),
                 (2, '', 'unknown', False), (0, 'Z', 'warning', False),
                 (0, 'Z S', '', False))
        for code, output, error, stopped in cases:
            with self.subTest(code=code, output=output, error=error):
                observed = subprocess.CompletedProcess([], code, output, error)
                with patch.object(subprocess, 'run', return_value=observed):
                    if stopped:
                        self.assert_process_not_running(12345)
                    else:
                        with self.assertRaises(AssertionError):
                            self.assert_process_not_running(12345)

    def test_isolated_environment_selection_alias_and_owned_cleanup(self):
        alias = self.root / "scratch alias"
        alias.symlink_to(self.scratch, target_is_directory=True)
        self.fixture = alias / "fixture"
        result = self.start()
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / "one"
        receipt = launcher.read_receipt(run)
        env = json.loads((run / "child-env.json").read_text())
        self.assertEqual(receipt['status'], 'ready')
        self.assertNotIn('harness', receipt)
        self.assertNotIn('PIVAN_APP_OPERATIONS_CLI', env)
        self.assertNotIn('PYTHONPATH', env)
        self.assertNotIn('PIVAN_HARNESS_RUNTIME_ROOT', env)
        self.assertNotIn('PIVAN_PI_RPC_SOURCE', env)
        self.assertNotIn('PIVAN_RPC_FIXTURE', env)
        self.assertEqual(env['PIVAN_WORKSPACE_ROOT'], str(self.fixture.resolve()))
        self.assertEqual(env['HOME'], str(run / 'home'))
        self.assertEqual(env['PIVAN_STATE_LOG_DIR'], str(run / 'state-log'))
        for key in ('BASH_ENV', 'ENV', 'TAURI_CONFIG', 'PIVAN_TASK_PATH', 'PIVAN_SOURCE_WORKTREE', 'PIVAN_GUI_TASK_CREATED_CHANNEL', 'OPENAI_API_KEY'):
            self.assertNotIn(key, env)
        self.assertFalse((run / 'home/hook-ran').exists())
        self.assertEqual(self.selection.read_text(), '{"workspaceRoot":"/sentinel/operator"}')
        self.assertFalse((self.home / 'hook-ran').exists())
        self.assert_stop_succeeds(run)
        self.assertEqual(launcher.read_receipt(run)['status'], 'stopped')
        self.assert_process_not_running(receipt['appPid'])
        self.assertTrue((run / 'about.json').is_file())

    def test_fixture_port_blocks_are_disjoint_and_below_ephemeral_ranges(self):
        assigned = set()
        for worker in [None, *(f'gw{i}' for i in range(8))]:
            with self.subTest(worker=worker):
                block = set(FixturePorts(worker).block)
                self.assertGreaterEqual(len(block), 3)
                self.assertGreaterEqual(min(block), 1024)
                self.assertLess(max(block), 32768)
                self.assertTrue(block.isdisjoint(assigned))
                assigned.update(block)

    def test_fixture_allocator_skips_collisions_and_advances_between_starts(self):
        allocator = FixturePorts('gw0')
        first = allocator.block.start
        ipv4, ipv6 = Mock(), Mock()
        ipv4.bind.side_effect = [OSError(errno.EADDRINUSE, 'IPv4 collision'), *([None] * 7)]
        ipv6.bind.side_effect = [OSError(errno.EADDRINUSE, 'IPv6 collision'), *([None] * 6)]
        with patch.object(socket, 'socket') as create_socket:
            create_socket.return_value.__enter__.side_effect = [ipv4, ipv6] * 8
            self.assertEqual(allocator.allocate(), [first + 2, first + 3, first + 4])
            self.assertEqual(allocator.allocate(), [first + 5, first + 6, first + 7])
        ipv6.setsockopt.assert_called_with(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)

    def test_ipv6_only_collision_selects_another_fixture_port(self):
        bind = socket.socket.bind
        collided = []

        def collide_once(sock, endpoint):
            if sock.family == socket.AF_INET6 and not collided:
                collided.append(endpoint[1])
                raise OSError(errno.EADDRINUSE, 'IPv6-only client owns this port')
            return bind(sock, endpoint)

        with patch.object(socket.socket, 'bind', collide_once):
            result = self.start()
        self.assertTrue(collided)
        self.assertEqual(result.returncode, 0, result.stderr)
        receipt = launcher.read_receipt(self.scratch / 'one')
        self.assertEqual(receipt['status'], 'ready')
        self.assertNotIn(collided[0], receipt['ports'])

    def test_stop_treats_foreign_only_listener_as_clean_without_killing_it(self):
        result = self.start()
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        ready = launcher.read_receipt(run)
        port = ready['ports'][0]
        with socket.socket() as foreign:
            foreign.bind(('127.0.0.1', port))
            foreign.listen()
            stopped = self.invoke('stop', '--run-dir', str(run))
            receipt = launcher.read_receipt(run)
            owner = receipt.get('remainingEndpoints', [{}])[0].get('owner', {})
            if owner.get('status') == 'unavailable':
                self.assertNotEqual(stopped.returncode, 0)
                self.assertEqual(receipt['status'], 'failed')
                self.assertIn('no foreign process was killed', receipt['cleanup'])
            else:
                self.assertEqual(stopped.returncode, 0, stopped.stderr)
                self.assertEqual((receipt['status'], receipt['cleanup']), ('stopped', launcher.CLEANUP_FOREIGN_ONLY))
                self.assertNotIn('remainingEndpoints', receipt)
                endpoint, = receipt['foreignEndpoints']
                self.assertEqual((endpoint['role'], endpoint['address'], endpoint['port'], endpoint['pid']),
                                 ('dev', '127.0.0.1', port, os.getpid()))
                self.assertTrue(endpoint['command'])
                self.assertEqual(Path(endpoint['cwd']).resolve(), Path.cwd().resolve())
            self.assert_process_not_running(ready['appPid'])
            with socket.create_connection(('127.0.0.1', port), timeout=1):
                pass

    def cleanup_with_listener(self, owner, cwd=None, receipt=None, *, group_members=()):
        receipt = dict(ports=[25000, 25001, 25002], runDir=str(self.scratch / 'one')) if receipt is None else receipt

        def connect(endpoint, *, timeout):
            if endpoint == ('::1', 25001):
                return nullcontext()
            raise ConnectionRefusedError

        with (patch.object(os, 'getpgrp', return_value=os.getpid()),
              patch.object(os, 'killpg') as kill_group,
              patch.object(os, 'kill') as probe_pid,
              patch.object(signal, 'signal'),
              patch.object(time, 'sleep'),
              patch.object(launcher, 'group_members', return_value=list(group_members)),
              patch.object(socket, 'create_connection', side_effect=connect),
              patch.object(launcher, 'listener_owner', return_value=owner),
              patch.object(launcher, 'listener_cwd', return_value=cwd)):
            error = None
            try:
                launcher.cleanup(None, receipt)
            except RuntimeError as failure:
                error = failure
            kill_group.assert_called_once_with(os.getpid(), signal.SIGTERM)
            self.assertEqual({call.args for call in probe_pid.call_args_list}, {(pid, 0) for pid in group_members})
        return receipt, error

    def test_cleanup_classifies_listener_by_owner_and_working_directory(self):
        foreign = dict(pid=4242, command='vite', ownedGroup=False)
        outside = self.root / 'other-task'
        receipt, error = self.cleanup_with_listener(foreign, dict(cwd=str(outside)))
        self.assertIsNone(error)
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_FOREIGN_ONLY)
        self.assertEqual(receipt['foreignEndpoints'], [dict(role='hmr', address='::1', port=25001, pid=4242,
                                                           command='vite', cwd=str(outside))])
        self.assertNotIn('remainingEndpoints', receipt)
        self.assertNotIn('endpoints closed', receipt['cleanup'])
        run = self.scratch / 'one'
        failing = {
            'owned group': (dict(pid=4242, command='vite', ownedGroup=True), None),
            'lookup unavailable': (dict(status='unavailable', reason='lsof not found'), None),
            'cwd unreadable': (foreign, dict(status='unavailable', reason='lsof timed out')),
            'cwd in checkout': (foreign, dict(cwd=str(launcher.REPO / 'src-tauri'))),
            'cwd is run dir': (foreign, dict(cwd=str(run))),
            'cwd in run dir': (foreign, dict(cwd=str(run / 'home'))),
        }
        for name, (owner, cwd) in failing.items():
            with self.subTest(name):
                receipt, error = self.cleanup_with_listener(owner, cwd)
                self.assertIsInstance(error, RuntimeError)
                self.assertEqual(receipt['remainingEndpoints'][0]['port'], 25001)
                self.assertNotIn('foreignEndpoints', receipt)
                self.assertNotIn('cleanup', receipt)

    def test_cleanup_fails_when_owned_pids_survive_even_with_foreign_listener(self):
        with patch.object(time, 'monotonic', side_effect=[0, 0, 100]):
            receipt, error = self.cleanup_with_listener(dict(pid=4242, command='vite', ownedGroup=False),
                                                        dict(cwd=str(self.root)), group_members=[os.getpid()])
        self.assertIsInstance(error, RuntimeError)
        self.assertEqual(receipt['remainingPids'], [os.getpid()])
        self.assertNotIn('foreignEndpoints', receipt)

    def test_listener_cwd_reads_lsof_and_proc(self):
        with (patch.object(sys, 'platform', 'darwin'),
              patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, 'p7\nfcwd\nn/tmp/other task\n')) as lookup):
            self.assertEqual(launcher.listener_cwd(7), dict(cwd='/tmp/other task'))
            self.assertEqual(lookup.call_args.kwargs['timeout'], 1)
        with (patch.object(sys, 'platform', 'darwin'),
              patch.object(subprocess, 'run', side_effect=subprocess.TimeoutExpired('lsof', 1))):
            self.assertEqual(launcher.listener_cwd(7), dict(status='unavailable', reason='lsof timed out'))
        with (patch.object(sys, 'platform', 'darwin'),
              patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, ''))):
            self.assertEqual(launcher.listener_cwd(7)['status'], 'unavailable')
        with patch.object(sys, 'platform', 'linux'), patch.object(os, 'readlink', return_value='/srv/other') as link:
            self.assertEqual(launcher.listener_cwd(7), dict(cwd='/srv/other'))
            link.assert_called_once_with('/proc/7/cwd')
        with patch.object(sys, 'platform', 'linux'), patch.object(os, 'readlink', side_effect=PermissionError(13, 'denied')):
            self.assertEqual(launcher.listener_cwd(7)['status'], 'unavailable')

    def test_hmr_port_defaults_to_dev_plus_one_thousand_and_honours_explicit_value(self):
        ports = FIXTURE_PORTS.allocate()
        args = dict(workspace=str(self.fixture), scratch=str(self.scratch), instance='hmrdefault',
                    port=ports[0], bridge_port=ports[2], timeout=8)
        for hmr, expected in ((None, ports[0] + 1000), (ports[1], ports[1])):
            with self.subTest(hmr=hmr):
                parsed = launcher.argparse.Namespace(hmr_port=hmr, **args)
                with (patch.object(launcher, 'managed_paths', return_value=None),
                      patch.object(launcher, 'validate_paths', return_value=(self.fixture, self.scratch / 'hmrdefault')),
                      patch.object(launcher, 'check_ports') as checked,
                      patch.object(launcher, 'prepare_environment', side_effect=StopIteration)):
                    with self.assertRaises(StopIteration):
                        launcher.start_admitted(parsed, None, launcher.FD)
                self.assertEqual(checked.call_args.args[0], [ports[0], expected, ports[2]])

    def test_relaunch_and_expect_exit_accept_foreign_only_clean_stop(self):
        run = self.start_then_quit('quit', 'exit-after-ready', settle=True)
        receipt = launcher.read_receipt(run)
        receipt['cleanup'] = launcher.CLEANUP_FOREIGN_ONLY
        receipt['foreignEndpoints'] = []
        launcher.write_receipt(run, receipt)
        self.assertTrue(launcher.planned_clean_exit(receipt))
        self.stop_and_settle(run, '--expect-exit')
        self.assertEqual(launcher.read_receipt(run)['status'], 'exited')
        args = launcher.argparse.Namespace(task_path=None, instance='quit')
        self.assertEqual(launcher.eligible_receipt(args, run)['cleanup'], launcher.CLEANUP_FOREIGN_ONLY)
        receipt = launcher.read_receipt(run)
        receipt['cleanup'] = 'owned group stopped but endpoints still listen'
        launcher.write_receipt(run, receipt)
        with self.assertRaisesRegex(ValueError, 'no confirmed cleanup'):
            launcher.eligible_receipt(args, run)

    def test_cleanup_fails_when_listener_lookup_is_unavailable(self):
        receipt = {'ports': [25000, 25001, 25002]}

        def connect(endpoint, *, timeout):
            if endpoint == ('::1', 25001):
                return nullcontext()
            raise ConnectionRefusedError

        failures = ((FileNotFoundError(), 'not found'), (subprocess.TimeoutExpired('lsof', 1), 'timed out'))
        for failure, reason in failures:
            with (self.subTest(reason=reason),
                  patch.object(sys, 'platform', 'darwin'),
                  patch.object(os, 'getpgrp', return_value=os.getpid()),
                  patch.object(os, 'killpg') as kill_group,
                  patch.object(signal, 'signal'),
                  patch.object(launcher, 'group_members', return_value=[]),
                  patch.object(socket, 'create_connection', side_effect=connect),
                  patch.object(subprocess, 'run', side_effect=failure) as lookup):
                with self.assertRaises(RuntimeError):
                    launcher.cleanup(None, receipt)
                self.assertEqual(receipt['remainingEndpoints'], [dict(role='hmr', address='::1', port=25001,
                                      owner=dict(status='unavailable', reason=f'lsof {reason}'))])
                kill_group.assert_called_once_with(os.getpid(), signal.SIGTERM)
                self.assertEqual(lookup.call_args.kwargs['timeout'], 1)

    def test_linux_listener_lookup_matches_local_address_or_wildcard(self):
        listing = ('LISTEN 0 128 192.0.2.1:25000 0.0.0.0:* users:(("unrelated",pid=7,fd=3))\n'
                   'LISTEN 0 128 *:25000 *:* users:(("fixture listener",pid=42,fd=4))\n')
        with (patch.object(sys, 'platform', 'linux'),
              patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, listing)),
              patch.object(os, 'getpgid', return_value=os.getpid()) as group):
            self.assertEqual(launcher.listener_owner(socket.AF_INET6, '::1', 25000),
                             dict(pid=42, command='fixture listener', ownedGroup=True))
            group.assert_called_once_with(42)

    def test_two_instances_stop_independently_and_reject_reuse(self):
        self.source_package()
        first = self.start('one', extra=('--source-harness',))
        self.assertEqual(first.returncode, 0, first.stderr)
        original = self.repo
        self.repo = self.root / 'checkout2'
        shutil.copytree(original, self.repo)
        self.env['PATH'] = str(self.repo / 'bin') + os.pathsep + self.env['PATH']
        second_start = self.start('two')
        self.assertEqual(second_start.returncode, 0, second_start.stderr)
        second = launcher.read_receipt(self.scratch / 'two')
        self.assertNotEqual(self.start('one').returncode, 0)
        self.assert_stop_succeeds(self.scratch / 'one')
        os.kill(second['appPid'], 0)
        self.assertEqual(launcher.read_receipt(self.scratch / 'two')['status'], 'ready')
        self.assertNotIn('harness', second)
        self.assertEqual(launcher.read_receipt(self.scratch / 'one')['harness']['mode'], 'source')
        self.assert_stop_succeeds(self.scratch / 'two')

    def test_preparation_failure_is_truthful_and_preserved(self):
        result = self.start(mode='prep-failure')
        self.assertEqual(result.returncode, 42, result.stderr)
        receipt = launcher.read_receipt(self.scratch / 'one')
        self.assertEqual(receipt['status'], 'failed')
        self.assertIn('stopped', receipt['cleanup'])
        self.assertFalse((self.scratch / 'one/app-pid').exists())

    def test_wrong_workspace_and_foreign_pid_fail_and_clean_up(self):
        for mode, expected in (('wrong', 'identity mismatch'), ('foreign', 'not owned')):
            with self.subTest(mode=mode):
                result = self.start(instance=mode, mode=mode)
                self.assertNotEqual(result.returncode, 0)
                run = self.scratch / mode
                receipt = launcher.read_receipt(run)
                self.assertEqual(receipt['status'], 'failed')
                self.assertIn('stopped', receipt['cleanup'])
                self.assertIn(expected, receipt['error'])
                self.assertIn('about-failure.log', receipt['error'])
                self.assertEqual((run / 'about-attempts').read_text(), '1')

    def test_about_timeout_then_matching_answer_is_ready(self):
        result = self.start(mode='late-about')
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        self.assertEqual(launcher.read_receipt(run)['status'], 'ready')
        self.assertEqual((run / 'about-attempts').read_text(), '2')
        self.assertIn('About matched after 2 attempts', (run / 'readiness.log').read_text())
        self.assertIn('command fixture-1 timed out after 10000ms', (run / 'about-failure.log').read_text())
        self.assert_stop_succeeds(run)

    def test_about_refusal_does_not_retry_and_relaunch_archives_bounded_evidence(self):
        result = self.start(mode='refuse-about')
        self.assertNotEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
        self.assertIn('HTTP 409', receipt['error'])
        self.assertIn('about-failure.log', receipt['error'])
        self.assertEqual((run / 'about-attempts').read_text(), '1')
        diagnostic = (run / 'about-failure.log').read_bytes()
        self.assertIn(b'command fixture-1 timed out after 10000ms', diagnostic)
        self.assertIn(b'[truncated]', diagnostic)
        self.assertLess(len(diagnostic), 4500)
        self.wait_for_supervisor_settlement(run)
        (self.repo / 'mode').write_text('ready')
        ready = self.relaunch()
        self.assertEqual(ready.returncode, 0, ready.stderr)
        previous = Path(launcher.read_receipt(run)['previousReceipt'])
        self.assertEqual(json.loads(previous.read_text()), receipt)
        self.assertEqual(previous.with_name('about-failure.log').read_bytes(), diagnostic)
        self.assertFalse((run / 'about-failure.log').exists())
        self.assert_stop_succeeds(run)

    def test_about_keeps_last_response_when_readiness_deadline_expires(self):
        result = self.start(mode='unanswered-about', timeout=5)
        self.assertNotEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
        self.assertIn('readiness deadline exceeded', receipt['error'])
        self.assertIn('about-failure.log', receipt['error'])
        attempts = int((run / 'about-attempts').read_text())
        self.assertGreater(attempts, 1)
        diagnostic = (run / 'about-failure.log').read_text()
        if 'HTTP 504' in receipt['error']:
            self.assertIn(f'command fixture-{attempts} timed out after 10000ms', diagnostic)
        else:
            self.assertIn('request subprocess timed out', receipt['error'])
            self.assertTrue(diagnostic.startswith((f'Attempt {attempts}:', f'Attempt {attempts + 1}:')), diagnostic)
        self.assertNotIn('command fixture-1 timed out after 10000ms', diagnostic)

    def test_stalled_about_subprocess_ends_at_the_readiness_deadline(self):
        result = self.start(mode='stall-about', timeout=5)
        self.assertNotEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        receipt = launcher.read_receipt(run)
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['cleanup'], launcher.CLEANUP_CONFIRMED)
        self.assertIn('readiness deadline exceeded: request subprocess timed out; see about-failure.log', receipt['error'])
        self.assertEqual((run / 'about-attempts').read_text(), '1')

    def test_healthy_backend_without_frontend_is_not_ready(self):
        result = self.start(mode='unready')
        self.assertNotEqual(result.returncode, 0)
        receipt = launcher.read_receipt(self.scratch / 'one')
        self.assertEqual(receipt['status'], 'failed')
        self.assertIn('readiness failed', receipt['error'])
        evidence = (self.scratch / 'one/launch.log').read_text()
        for stage in ('server bound', 'GET received', 'POST received'):
            self.assertIn('fake app: ' + stage, evidence)

    def test_invalid_fixture_and_symlink_escape_do_not_create_run(self):
        (self.fixture / 'README.md').unlink()
        self.assertNotEqual(self.start().returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())
        (self.fixture / 'README.md').write_text('fixture')
        (self.fixture / 'operator-alias').symlink_to(self.home, target_is_directory=True)
        self.assertNotEqual(self.start().returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())

    def test_external_workspace_and_home_scratch_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'inside scratch'):
            launcher.validate_paths(str(self.fixture), str(self.repo), 'one')
        with self.assertRaisesRegex(ValueError, 'HOME'):
            launcher.validate_paths(str(self.fixture), str(Path.home()), 'one')

    def test_occupied_duplicate_invalid_ports(self):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            sock.listen()
            port = sock.getsockname()[1]
            with self.assertRaisesRegex(ValueError, 'endpoint unavailable'):
                launcher.check_ports([port, port - 1, port - 2])
        for ports in ([1234, 1234, 1235], [1, 1234, 1235], [65536, 1234, 1235]):
            with self.assertRaisesRegex(ValueError, 'distinct unprivileged'):
                launcher.check_ports(ports)

    def test_check_ports_admits_time_wait_but_refuses_listeners_on_either_family(self):
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            port = listener.getsockname()[1]
            with socket.create_connection(('127.0.0.1', port), timeout=1) as client:
                with listener.accept()[0] as server:
                    server.shutdown(socket.SHUT_WR)
                    self.assertEqual(client.recv(1), b'')
            listener.close()
            others = [candidate for candidate in launcher.free_ports(3) if candidate != port][:2]
            launcher.check_ports([port, *others])
        for family, address in launcher.LOOPBACK:
            with self.subTest(address=address), socket.socket(family) as listener:
                if family == socket.AF_INET6:
                    listener.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
                try:
                    listener.bind((address, 0))
                except OSError:
                    self.skipTest(f'{address} unavailable')
                listener.listen()
                busy = listener.getsockname()[1]
                others = [candidate for candidate in launcher.free_ports(3) if candidate != busy][:2]
                with self.assertRaisesRegex(ValueError, rf'endpoint unavailable: port {busy}: .*{address}'):
                    launcher.check_ports([*others, busy])

    def test_missing_inputs_invalid_scratch_and_timeout(self):
        self.assertNotEqual(self.invoke('start').returncode, 0)
        self.assertNotEqual(self.start(extra=('--scratch', str(self.root / 'missing'))).returncode, 0)
        self.assertNotEqual(self.start(extra=('--timeout', 'nan')).returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())

    def test_fixture_git_indirection_is_rejected(self):
        (self.fixture / '.git').write_text('gitdir: /operator/repo/.git/worktrees/smoke')
        self.assertNotEqual(self.start().returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())

    def test_loopback_readiness_does_not_require_dns(self):
        result = self.start(mode='no-dns')
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        self.assertEqual(launcher.read_receipt(run)['status'], 'ready')
        evidence = (run / 'launch.log').read_text()
        for stage in ('server bound', 'GET received', 'POST received'):
            self.assertIn('fake app: ' + stage, evidence)
        self.assert_stop_succeeds(run)
        self.assertIn('stopped', launcher.read_receipt(run)['cleanup'])

    def test_stalled_start_reports_stack_before_fixture_cleanup(self):
        result = self.start(mode='stalled-start', timeout=3)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('fake app: starting on Python', result.stderr)
        self.assertIn('Current thread', result.stderr)
        self.assertIn('/checkout/bin/npx', result.stderr)
        self.assertIn('readiness.log', result.stderr)
        self.assertNotIn('fake app: server bound', result.stderr)
        self.assertIn('stopped', launcher.read_receipt(self.scratch / 'one')['cleanup'])

    def test_failure_diagnostics_are_bounded_and_exclude_environment(self):
        run = self.scratch / 'diagnostics'
        run.mkdir()
        (run / 'child-env.json').write_text('{"OPENAI_API_KEY":"sentinel-secret"}')
        (run / 'launch.log').write_text('discarded-prefix' + 'x' * 5000 + 'launch-tail')
        (run / 'readiness.log').write_text('readiness-tail')
        evidence = self.diagnostics(run)
        self.assertIn('launch-tail', evidence)
        self.assertIn('readiness-tail', evidence)
        self.assertNotIn('discarded-prefix', evidence)
        self.assertNotIn('sentinel-secret', evidence)
        self.assertLess(len(evidence), 4300)
        self.assertEqual(self.diagnostics(self.scratch / 'missing'), '')

    def test_stop_failure_reports_bounded_output_and_run_diagnostics(self):
        run = self.scratch / 'failed-stop'
        run.mkdir()
        (run / 'receipt.json').write_text('{"status":"failed"}')
        (run / 'supervisor.log').write_text('supervisor-tail')
        (run / 'child-env.json').write_text('{"OPENAI_API_KEY":"sentinel-secret"}')
        stdout = 'discarded-stdout' + 'x' * 4096 + 'stdout-tail'
        stderr = 'discarded-stderr' + 'y' * 4096 + 'stderr-tail'
        with patch.object(self, 'invoke', return_value=subprocess.CompletedProcess([], 1, stdout, stderr)) as invoke:
            with self.assertRaises(AssertionError) as failure:
                self.assert_stop_succeeds(run, '--expect-exit')
        invoke.assert_called_once_with('stop', '--run-dir', str(run), '--expect-exit')
        message = str(failure.exception)
        for marker in ('1 != 0', 'stdout-tail', 'stderr-tail', 'receipt.json', '"status":"failed"', 'supervisor-tail'):
            self.assertIn(marker, message)
        for marker in ('discarded-stdout', 'discarded-stderr', 'sentinel-secret'):
            self.assertNotIn(marker, message)

    def test_source_dispatch_alias_argv_status_and_preserved_provenance(self):
        cli = self.source_package()
        alias = self.root / "checkout alias '"
        alias.symlink_to(self.repo, target_is_directory=True)
        self.repo = alias
        result = self.start(mode='source-call', extra=('--source-harness',))
        self.assertEqual(result.returncode, 0, result.stderr)
        run = self.scratch / 'one'
        receipt = launcher.read_receipt(run)
        harness = receipt['harness']
        self.assertEqual(harness['checkout'], str(alias.resolve()))
        self.assertEqual(harness['cli'], str(cli.resolve()))
        self.assertEqual(harness['python'], str(Path(sys.executable).resolve()))
        self.assertEqual(harness['probe']['status'], 'passed')
        self.assertTrue((run / 'source-call-passed').exists())
        env = json.loads((run / 'child-env.json').read_text())
        self.assertEqual(env['PIVAN_APP_OPERATIONS_CLI'], harness['adapter'])
        self.assertEqual(env['PIVAN_HARNESS_RUNTIME_ROOT'], str(alias.resolve() / 'tools/pivan-harness/runtime'))
        marker = Path(harness['invocationMarker'])
        evidence = json.loads(marker.read_text())
        self.assertEqual(evidence['cli'], str(cli.resolve()))
        self.assertEqual(evidence['event'], 'dispatch')
        self.assertEqual(evidence['kind'], 'app')
        self.assertEqual(evidence['parentPid'], receipt['appPid'])
        self.assertNotIn('literal', marker.read_text())
        self.assertLess(marker.stat().st_size, 2048)
        self.assertFalse((self.root / 'ambient-called').exists())
        self.assert_stop_succeeds(run)
        self.assertEqual(launcher.read_receipt(run)['harness'], harness)
        self.assertTrue(marker.exists())
        self.assertEqual(self.selection.read_text(), '{"workspaceRoot":"/sentinel/operator"}')

    def test_default_keeps_ambient_dispatch_without_source_package(self):
        cli = self.source_package()
        shutil.rmtree(cli.parent)
        result = self.start(mode='ambient-call')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.root / 'ambient-called').is_file())
        self.assertNotIn('harness', launcher.read_receipt(self.scratch / 'one'))

    def test_two_source_runs_have_independent_adapters_and_evidence(self):
        self.source_package()
        for instance in ('one', 'two'):
            if instance == 'two':
                original = self.repo
                self.repo = self.root / 'checkout2'
                shutil.copytree(original, self.repo)
                self.env['PATH'] = str(self.repo / 'bin') + os.pathsep + self.env['PATH']
            result = self.start(instance, mode='source-call', extra=('--source-harness',))
            self.assertEqual(result.returncode, 0, result.stderr)
        first = launcher.read_receipt(self.scratch / 'one')['harness']
        second = launcher.read_receipt(self.scratch / 'two')['harness']
        self.assertNotEqual(first['adapter'], second['adapter'])
        self.assertNotEqual(first['invocationMarker'], second['invocationMarker'])
        marker = Path(second['invocationMarker']).read_bytes()
        self.assert_stop_succeeds(self.scratch / 'one')
        self.assertEqual(Path(second['invocationMarker']).read_bytes(), marker)
        self.assertEqual(launcher.read_receipt(self.scratch / 'two')['status'], 'ready')

    def test_source_probe_is_not_invocation_and_survives_launch_failure(self):
        self.source_package()
        result = self.start(mode='prep-failure', extra=('--source-harness',))
        self.assertEqual(result.returncode, 42, result.stderr)
        receipt = launcher.read_receipt(self.scratch / 'one')
        self.assertEqual(receipt['status'], 'failed')
        self.assertEqual(receipt['harness']['probe']['status'], 'passed')
        self.assertFalse(Path(receipt['harness']['invocationMarker']).exists())
        self.assertFalse((self.root / 'ambient-called').exists())
        self.assertIn('stopped', receipt['cleanup'])

    def test_source_missing_broken_or_invalid_fails_before_launch_without_fallback(self):
        cli = self.source_package()
        good = cli.read_text()
        cases = (None, 'raise RuntimeError("broken source")', 'print("wrong version")',
                 'print("x" * 17000)', good.replace("effects=[]", "effects=['mutation']"))
        for index, body in enumerate(cases):
            with self.subTest(index=index):
                if body is None:
                    cli.unlink()
                else:
                    cli.write_text(body)
                result = self.start(instance='bad' + str(index), extra=('--source-harness',))
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.scratch / ('bad' + str(index))).exists())
                self.assertFalse((self.root / 'ambient-called').exists())
        cli.write_text(good)
        (cli.parent / 'app_interface.py').unlink()
        self.assertNotEqual(self.start(extra=('--source-harness',)).returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())

    def test_source_probe_timeout_interpreter_and_escape_are_fail_closed(self):
        from unittest.mock import patch
        cli = self.source_package()
        with patch.object(launcher, 'REPO', self.repo):
            timeout = subprocess.TimeoutExpired('probe', 10)
            with patch.object(launcher.subprocess, 'run', side_effect=timeout):
                with self.assertRaises(ValueError) as failure:
                    launcher.source_harness_probe(self.env)
            self.assertIs(failure.exception.__cause__, timeout)
            with patch.object(launcher.sys, 'executable', str(self.root / 'missing-python')):
                with self.assertRaises(OSError):
                    launcher.source_harness_probe(self.env)
            external = self.root / 'external-cli.py'
            cli.rename(external)
            cli.symlink_to(external)
            with self.assertRaisesRegex(ValueError, 'package invalid'):
                launcher.source_harness_probe(self.env)

    def test_rpc_fixture_requires_explicit_source_and_marked_workspace(self):
        self.source_package()

        class LaunchConfigured(Exception):
            pass

        for kind, filename, marker in (
            ('pi-measurement', 'pi_error_rpc_driver.py', '# Disposable Pi error smoke workspace\n'),
            ('simple-kanban', 'simple_kanban_rpc_driver.py', '# Disposable simple Kanban rollback smoke\n'),
            ('operator-messages', 'operator_messages_rpc_driver.py', '# Disposable operator-message count smoke\n'),
            ('guided-prompt-capture', 'guided_prompt_capture_rpc_driver.py', '# Disposable guided-prompt capture workspace\n'),
            ('task-created', 'task_created_rpc_driver.py', '# Disposable task-created smoke workspace\n'),
            ('task-ready', 'task_ready_rpc_driver.py', '# Disposable task-created smoke workspace\n'),
            ('task-start-selection', 'task_successor_rpc_driver.py', '# Disposable task-created smoke workspace\n'),
            ('task-create-session', 'task_create_session_rpc_driver.py', '# Disposable task-created smoke workspace\n'),
            ('questionnaire-link', 'questionnaire_link_rpc_driver.py', '# Disposable questionnaire-link smoke\n'),
        ):
            driver_root = 'src-tauri/test-fixtures' if kind == 'pi-measurement' else 'tools/pivan-harness/tests/fixtures'
            driver = self.repo / driver_root / filename
            driver.parent.mkdir(parents=True, exist_ok=True)
            driver.write_text('# fixed source fixture\n')
            for index, (source, marked) in enumerate(((False, True), (True, False), (True, True))):
                with self.subTest(kind=kind, source=source, marked=marked):
                    instance = kind.replace('-', '') + str(index)
                    (self.fixture / 'AGENTS.md').write_text(marker if marked else '# Not authorized\n')
                    flags = ('--rpc-fixture', kind) + (('--source-harness',) if source else ())
                    run = self.scratch / instance
                    if source and marked and kind == 'pi-measurement':
                        result = self.start(instance=instance, extra=flags)
                        self.assertEqual(result.returncode, 0, result.stderr)
                        env = json.loads((run / 'child-env.json').read_text())
                        self.assertEqual(env['PIVAN_PI_RPC_SOURCE'], 'system')
                        self.assertTrue((run / 'bin/pi').is_file())
                        self.assert_stop_succeeds(run)
                        continue
                    argv = ['dev_smoke_launch.py', 'start', '--workspace', str(self.fixture),
                            '--scratch', str(self.scratch), '--instance', instance,
                            '--port', '15401', '--hmr-port', '15402', '--bridge-port', '15403', *flags]
                    with patch.object(launcher, 'REPO', self.repo), \
                         patch.object(launcher, 'check_ports'), \
                         patch.object(launcher, 'write_receipt', side_effect=LaunchConfigured), \
                         patch.object(sys, 'argv', argv), patch.dict(os.environ, self.env, clear=True):
                        if source and marked:
                            with self.assertRaises(LaunchConfigured):
                                launcher.main()
                            adapter = run / 'bin/pi'
                            self.assertTrue(os.access(adapter, os.X_OK))
                            self.assertIn(shlex.quote(str(driver.resolve())), adapter.read_text())
                        else:
                            with self.assertRaisesRegex(ValueError, 'requires its disposable fixture'):
                                launcher.main()
                            self.assertFalse(run.exists())

    def test_branch_health_fixture_is_explicit_source_bound_and_has_no_pi_adapter(self):
        self.source_package()
        provider = self.repo / 'tools/pivan-harness/tests/fixtures/protected_branch_native.py'
        provider.parent.mkdir(parents=True)
        provider.write_text('# fixed source-only provider fixture\n')
        for index, (source, marked) in enumerate(((False, True), (True, False), (True, True))):
            instance = 'branchhealth' + str(index)
            (self.fixture / 'AGENTS.md').write_text('# Disposable protected-branch fixture\n' if marked else '# Not authorized\n')
            flags = ('--branch-health-fixture',) + (('--source-harness',) if source else ())
            result = self.start(instance=instance, extra=flags)
            if source and marked:
                self.assertEqual(result.returncode, 0, result.stderr)
                run = self.scratch / instance
                receipt = json.loads((run / 'receipt.json').read_text())
                self.assertEqual(receipt['harness']['providerFixture'], str(provider))
                self.assertFalse((run / 'bin/pi').exists())
                env = json.loads((run / 'child-env.json').read_text())
                self.assertNotIn('OPENAI_API_KEY', env)
                self.assert_stop_succeeds(run)
            else:
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('requires its disposable fixture', result.stderr)
                self.assertFalse((self.scratch / instance).exists())

    def test_branch_health_provider_escape_refuses_before_run_allocation(self):
        self.source_package()
        provider = self.repo / 'tools/pivan-harness/tests/fixtures/protected_branch_native.py'
        provider.parent.mkdir(parents=True)
        outside = self.root / 'outside-provider.py'
        outside.write_text('raise AssertionError("must not execute")\n')
        provider.symlink_to(outside)
        (self.fixture / 'AGENTS.md').write_text('# Disposable protected-branch fixture\n')
        result = self.start(extra=('--source-harness', '--branch-health-fixture'))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('redirected', result.stderr)
        self.assertFalse((self.scratch / 'one').exists())

    def test_capture_driver_escape_and_unknown_selection_fail_before_launch(self):
        self.source_package()
        driver = self.repo / 'tools/pivan-harness/tests/fixtures/guided_prompt_capture_rpc_driver.py'
        driver.parent.mkdir(parents=True)
        external = self.root / 'external-driver.py'
        external.write_text('raise AssertionError("must never run")\n')
        driver.symlink_to(external)
        (self.fixture / 'AGENTS.md').write_text('# Disposable guided-prompt capture workspace\n')
        result = self.start(extra=('--source-harness', '--rpc-fixture', 'guided-prompt-capture'))
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.scratch / 'one').exists())
        result = self.start(extra=('--source-harness', '--rpc-fixture', 'arbitrary-driver'))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('invalid choice', result.stderr)
        self.assertFalse((self.scratch / 'one').exists())

    def test_actual_source_package_capabilities_probe(self):
        selection = launcher.source_harness_probe({'PATH': os.defpath})
        self.assertEqual(selection['cli'], str(SOURCE / 'tools/pivan-harness/cli.py'))
        self.assertTrue(selection['probe']['appCapabilities'])
        self.assertNotIn('invocationMarker', selection)

    def test_missing_prerequisite_fails_before_run_creation(self):
        from unittest.mock import patch
        with patch.object(launcher.shutil, 'which', return_value=None):
            with self.assertRaisesRegex(ValueError, 'missing build prerequisite'):
                launcher.child_environment(self.fixture, self.scratch / 'one', 'one', [1234, 1235, 1236])
        self.assertFalse((self.scratch / 'one').exists())


if __name__ == '__main__':
    unittest.main()
