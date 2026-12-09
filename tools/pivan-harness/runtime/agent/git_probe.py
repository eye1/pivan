import subprocess


def run_git_probe(root, *args, env=None, timeout=None, text=False):
    return subprocess.run(
        ["git", "-C", str(root), *args],
        env=env,
        timeout=timeout,
        text=text,
        capture_output=True,
        check=False,
    )
