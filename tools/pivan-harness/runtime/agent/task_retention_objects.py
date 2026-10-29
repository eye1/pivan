"""Bounded short-lived Git batches for immutable retention evidence, not authority.

Check sizes/types first, then request exact blob IDs. No persistent child, mutable
snapshot, changed history cap, or optimistic missing-object/failed-process result.
"""
import os
import re
import subprocess

SHA = r"[a-f0-9]{40}(?:[a-f0-9]{24})?"
MAX_BYTES = 64 * 1024 * 1024
MAX_REQUESTS = 512


def read(root, specs, timeout, *, max_bytes=MAX_BYTES, max_object_bytes=MAX_BYTES):
    specs = list(dict.fromkeys(specs))
    if not specs:
        return {}
    if len(specs) > MAX_REQUESTS or not 0 < max_bytes <= MAX_BYTES:
        raise ValueError("immutable retention object batch exceeds safety bound")
    for spec in specs:
        revision, colon, path = spec.partition(":")
        if (not re.fullmatch(SHA, revision) or len(spec.encode()) > 4096
                or any(char in spec for char in "\n\r\0") or (colon and not path)):
            raise ValueError("invalid immutable retention object request")

    def batch(option, requests):
        result = subprocess.run(["git", "-C", str(root), "cat-file", option],
                                input=("\n".join(requests) + "\n").encode(), capture_output=True,
                                timeout=timeout(), check=False,
                                env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
        if result.returncode or result.stderr.strip():
            raise ValueError("immutable retention object batch unavailable")
        return result.stdout

    headers = batch("--batch-check", specs)
    if len(headers) > len(specs) * 4200:
        raise ValueError("immutable retention object headers exceed safety bound")
    lines = headers.decode("utf-8").splitlines()
    if len(lines) != len(specs):
        raise ValueError("truncated immutable retention object headers")
    values, objects, total = {}, {}, 0
    for spec, header in zip(specs, lines):
        if header == spec + " missing":
            revision, colon, path = spec.partition(":")
            if not colon:
                raise ValueError("missing immutable retention blob")
            # 'missing' conflates absent files with unavailable revision/object
            # evidence. Only a successful empty tree independently proves absence.
            tree = subprocess.run(["git", "-C", str(root), "ls-tree", "--name-only", revision, "--", path],
                                  capture_output=True, timeout=timeout(), check=False,
                                  env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
            if tree.returncode or tree.stderr.strip() or tree.stdout.strip():
                raise ValueError("missing immutable retention path proof unavailable")
            values[spec] = None
            continue
        match = re.fullmatch("(" + SHA + r") blob ([0-9]{1,12})", header)
        if not match or (":" not in spec and match[1] != spec):
            raise ValueError("malformed/nonblob immutable retention object")
        oid, size = match[1], int(match[2])
        total += size
        if size > max_object_bytes or total > max_bytes:
            raise ValueError("immutable retention object bytes exceed safety bound")
        objects[spec] = (oid, size)
    # Unique blob bodies only; revisions often differ solely in the other file.
    wanted = dict(objects.values())
    if not wanted:
        return values
    raw = batch("--batch", list(wanted))
    if len(raw) > sum(wanted.values()) + len(wanted) * 100:
        raise ValueError("immutable retention object output exceeds safety bound")
    bodies, offset = {}, 0
    for oid, size in wanted.items():
        header = f"{oid} blob {size}\n".encode()
        if raw[offset:offset + len(header)] != header:
            raise ValueError("changed/truncated immutable retention object header")
        offset += len(header)
        if raw[offset + size:offset + size + 1] != b"\n":
            raise ValueError("truncated immutable retention object body")
        # Match subprocess text=True's universal-newline behavior. Body newlines
        # and NULs are bytes, never protocol framing.
        bodies[oid] = raw[offset:offset + size].decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
        offset += size + 1
    if offset != len(raw):
        raise ValueError("unexpected immutable retention object batch tail")
    values.update({spec: bodies[oid] for spec, (oid, _) in objects.items()})
    return values
