from contextlib import ExitStack
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import sys
import time

from task_scratch import WORKSPACE_SCRATCH_DIR, rebuildable_bulk, task_workspace, task_scratch_path
from task_resource_fence import STATE_DIRECTORY
import task_scratch_categories as categories
import task_retention_identity as identities

DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK
ATTENTION = 300 * 1024 * 1024
SUBSTANTIAL = 128 * 1024 * 1024
LIMITS = dict(seconds=5, entries=50000, directoryEntries=4096, depth=32,
              probeBytes=8 * 1024 * 1024, probeFileBytes=16384,
              findings=40, largest=20, candidates=20, members=128)
REMEDIATION = ("Use verified disposable storage for future rebuildable outputs; review this exact "
               "allocation and necessary recovery data under separate authority. Do not blindly "
               "delete/move data or clear a hold to pass close.")
BINARY_MAGIC = (b"\x7fELF", b"!<arch>\n", b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe",
                b"\xfe\xed\xfa\xcf", b"\xfe\xed\xfa\xce", b"\xca\xfe\xba\xbe", b"MZ")
ARTIFACT = re.compile(r"^(?:lib)?[\w-]+-[0-9a-f]{8,}(?:\.(?:rlib|rmeta|o|so|dylib|a|dll|exe))?$")


def signature(info):
    return (info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode), info.st_size,
            info.st_mtime_ns, info.st_ctime_ns, info.st_nlink)


def sizes(info):
    if not hasattr(info, "st_blocks"):
        raise ValueError("allocated-accounting-unavailable")
    return info.st_size, info.st_blocks * 512


def mount_identity(fd):
    if not sys.platform.startswith("linux"):
        return os.fstat(fd).st_dev
    libc = ctypes.CDLL(None, use_errno=True)
    call = getattr(libc, "statx", None)
    if call is None:
        raise ValueError("mount identity unavailable")
    result = ctypes.create_string_buffer(256)
    call.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p]
    call.restype = ctypes.c_int
    if call(fd, b"", 0x1000, 0x1000, result) or not struct.unpack_from("=I", result.raw)[0] & 0x1000:
        raise ValueError("mount identity unavailable")
    return struct.unpack_from("=Q", result.raw, 144)[0]


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def macho_build(raw, size):
    if raw[:4] != b"\xcf\xfa\xed\xfe":
        return None
    if len(raw) < 32:
        raise ValueError("truncated-mach-header")
    _, cpu, subtype, kind, count, command_bytes, _flags, reserved = struct.unpack_from("<8I", raw)
    if reserved:
        raise ValueError("invalid-mach-reserved-header")
    if kind != 2:
        return None
    end = 32 + command_bytes
    if not count or count > command_bytes // 8 or end > size or end > len(raw):
        raise ValueError("mach-command-table-unavailable")
    offset, uuid, segments = 32, None, 0
    for _ in range(count):
        if offset + 8 > end:
            raise ValueError("truncated-mach-command")
        command, length = struct.unpack_from("<2I", raw, offset)
        if length < 8 or length % 8 or offset + length > end:
            raise ValueError("invalid-mach-command-bounds")
        if command == 0x1b:
            if length != 24 or uuid is not None or not any(raw[offset + 8:offset + 24]):
                raise ValueError("invalid-mach-build-identity")
            uuid = raw[offset + 8:offset + 24].hex()
        if command == 0x80000028:
            if length != 24 or struct.unpack_from("<Q", raw, offset + 8)[0] >= size:
                raise ValueError("invalid-mach-entry-bounds")
        if command == 0x19:
            if length < 72:
                raise ValueError("truncated-mach-segment")
            file_offset, file_size = struct.unpack_from("<2Q", raw, offset + 40)
            sections = struct.unpack_from("<I", raw, offset + 64)[0]
            if length != 72 + 80 * sections or file_offset + file_size > size:
                raise ValueError("invalid-mach-segment-bounds")
            segments += 1
        offset += length
    if offset != end or not uuid or not segments:
        raise ValueError("incomplete-mach-build-identity")
    return dict(format="mach-o-64-le", uuid=uuid, cpu=cpu, subtype=subtype,
                observedCommandSha256=hashlib.sha256(raw[:end]).hexdigest(), fileBytes=size)


class Limited(ValueError):
    pass


class Scan:
    def __init__(self, task, workspace, limits):
        self.task, self.workspace, self.limits = task, workspace, limits
        self.started = time.monotonic()
        self.entries = self.probed = 0
        self.files, self.directories, self.proofs, self.findings = {}, {}, {}, []
        self.seen = set()
        self.recognized_files = set()
        self.bulk_allocated = {}
        self.pinned = {}
        self.observed = {}
        self.probe_identities = {}
        self.excluded = dict(aliases=0, special=0, hardlinks=0)
        self.complete = True
        self.omitted = 0
        self.omitted_candidates = 0
        self.omitted_groups = self.omitted_members = 0

    def finding(self, code, path=".", detail="", severity="warning"):
        if len(self.findings) < self.limits["findings"]:
            self.findings.append(dict(code=code, severity=severity, path=path, detail=detail))
        else:
            self.omitted += 1
            self.complete = False

    def budget(self):
        if time.monotonic() - self.started >= self.limits["seconds"]:
            raise Limited("time-limit")

    def open_directory(self, stack, name, parent=None, expected=None):
        self.budget()
        fd = os.open(name, DIRECTORY_FLAGS, dir_fd=parent)
        stack.callback(os.close, fd)
        info = os.fstat(fd)
        if expected is not None and signature(info) != signature(expected):
            raise ValueError("directory-replaced")
        if info.st_uid != os.getuid():
            raise ValueError("foreign-directory-owner")
        if hasattr(self, "mount") and mount_identity(fd) != self.mount:
            raise ValueError("mount-boundary")
        return fd

    def pin(self, stack, path, workspace_fd):
        fd = workspace_fd
        bindings = []
        for part in path.relative_to(self.workspace).parts:
            before = os.stat(part, dir_fd=fd, follow_symlinks=False)
            child = self.open_directory(stack, part, fd, before)
            bindings.append((fd, part, signature(before)))
            self.pinned[(fd, part)] = child
            fd = child
        return fd, bindings

    def probe(self, fd, name, info, amount):
        self.budget()
        amount = min(amount, self.limits["probeFileBytes"])
        if self.probed + amount > self.limits["probeBytes"]:
            raise Limited("probe-byte-limit")
        handle = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        try:
            opened = os.fstat(handle)
            if not stat.S_ISREG(opened.st_mode) or signature(opened) != signature(info):
                raise ValueError("file-replaced")
            self.probe_identities[signature(info)] = identities.descriptor(handle)
            raw = os.read(handle, amount)
            self.probed += len(raw)
            if signature(os.fstat(handle)) != signature(info):
                raise ValueError("file-changed")
            return raw
        finally:
            os.close(handle)

    def read_category(self, name, fd):
        selected = categories.paths(self.task, name, self.workspace)
        with ExitStack() as stack:
            maintenance, _ = self.pin(stack, self.workspace / WORKSPACE_SCRATCH_DIR / STATE_DIRECTORY, self.workspace_fd)
            data = categories.read_receipt(maintenance, categories.receipt_name(self.task, name))
        categories.check_receipt(data, selected, name, target=False)
        for key in selected:
            handle = fd if key == "target" else self.scope_fds[key]
            if not identities.descriptor_matches(data["identities"][key], handle):
                raise ValueError("category-scope-replaced")
        root_info, info = os.fstat(self.scope_fds["root"]), os.fstat(fd)
        if root_info.st_mode & 0o022 or info.st_mode & 0o077:
            raise ValueError("category-not-private")
        marker = ".pivan-category-" + data["marker"]["name"]
        info = os.stat(marker, dir_fd=fd, follow_symlinks=False)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_nlink != 1 or info.st_mode & 0o077 or info.st_size > 64):
            raise ValueError("category-marker-unsafe")
        raw = self.probe(fd, marker, info, 65)
        if identities.normalized(data["marker"]["identity"])[1:3] != [info.st_ino, stat.S_IFMT(info.st_mode)]:
            raise ValueError("category-marker-replaced")
        handle = os.open(marker, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        try:
            if not identities.descriptor_matches(data["marker"]["identity"], handle):
                raise ValueError("category-marker-replaced")
        finally:
            os.close(handle)
        categories.check_marker_content(name, raw)
        return data, raw

    def category(self, name, fd):
        if name not in categories.CATEGORIES:
            return
        try:
            data, raw = self.read_category(name, fd)
            self.proofs[name] = dict(state="verified-" + name, receipt=data, marker=raw)
            if raw:
                self.finding("legacy-recovery-marker", name, "Verified historical preserve-recovery-v1 marker; no retention effect. Original purpose unavailable, not judged unnecessary.")
        except (OSError, ValueError, KeyError, TypeError, RecursionError) as exc:
            self.complete = False
            self.proofs[name] = dict(state="unknown-proof")
            self.finding("category-proof-unknown", name, type(exc).__name__ + ": classification unavailable; no adoption or inferred purpose.")

    def bulk_warnings(self):
        capacity = self.limits["findings"] - len(self.findings)
        suffix = " (visited lower bound)" if not self.complete else ""
        for path, allocated in sorted(self.bulk_allocated.items())[:capacity]:
            self.finding("rebuildable-bulk-outside-disposable", path,
                         f"{allocated} allocated bytes{suffix}; put rebuildable outputs in disposable/.")
        self.omitted += max(0, len(self.bulk_allocated) - capacity)

    def walk(self, fd, path=PurePosixPath("."), depth=0, bulk_root=None):
        self.budget()
        if depth > self.limits["depth"]:
            raise Limited("depth-limit")
        initial = os.fstat(fd)
        relative = str(path)
        self.directories[relative] = dict(identity=identities.descriptor(fd), signature=signature(initial))
        names = []
        with os.scandir(fd) as iterator:
            for entry in iterator:
                self.budget()
                if len(names) >= self.limits["directoryEntries"]:
                    raise Limited("directory-entry-limit")
                names.append(entry.name)
        self.directories[relative]["children"] = sorted(names)
        if depth and bulk_root is None and path.parts[0] != "disposable":
            def marker_mode(name):
                if name in names:
                    try:
                        return os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode
                    except OSError:
                        pass
                return 0

            if rebuildable_bulk(path.name, marker_mode):
                bulk_root = relative
                self.bulk_allocated[bulk_root] = 0
        for name in self.directories[relative]["children"]:
            self.budget()
            if self.entries >= self.limits["entries"]:
                raise Limited("entry-limit")
            self.entries += 1
            child_path = path / name
            child = str(child_path)
            if len(child.encode()) > 1024:
                raise Limited("relative-path-output-limit")
            info = os.stat(name, dir_fd=fd, follow_symlinks=False)
            self.observed[child] = signature(info)
            if stat.S_ISLNK(info.st_mode):
                self.excluded["aliases"] += 1
                continue
            if info.st_dev != initial.st_dev:
                raise ValueError("mount-boundary")
            if stat.S_ISDIR(info.st_mode):
                with ExitStack() as stack:
                    handle = self.open_directory(stack, name, fd, info)
                    if depth == 0:
                        self.category(name, handle)
                    self.walk(handle, child_path, depth + 1, bulk_root)
            elif stat.S_ISREG(info.st_mode):
                if info.st_uid != os.getuid():
                    raise ValueError("foreign-file-owner")
                key = (info.st_dev, info.st_ino)
                if info.st_nlink > 1:
                    self.excluded["hardlinks"] += 1
                if key in self.seen:
                    continue
                self.seen.add(key)
                logical, allocated = sizes(info)
                if bulk_root is not None:
                    self.bulk_allocated[bulk_root] += allocated
                record = dict(logicalBytes=logical, allocatedBytes=allocated, signature=signature(info), header=b"")
                self.files[child] = record
                if info.st_nlink == 1:
                    if (name in ("receipt.json", ".synthetic-smoke-run")
                            and ".synthetic-smoke-run" in names and "bin" in names):
                        if info.st_size > self.limits["probeFileBytes"]:
                            raise Limited("producer-metadata-probe-limit")
                        record["producerRaw"] = self.probe(fd, name, info, info.st_size + 1)
                    elif name in ("prepared-app", "release-app") or (name == "app" and child_path.parent.name == "bin"):
                        record["nativeRaw"] = self.probe(fd, name, info, self.limits["probeFileBytes"])
                    elif name in ("package.json", ".package-lock.json"):
                        if info.st_size <= self.limits["probeFileBytes"]:
                            raw = self.probe(fd, name, info, info.st_size + 1)
                            try:
                                record["manifest"] = json.loads(raw)
                            except (ValueError, UnicodeError, RecursionError):
                                pass
                        else:
                            self.finding("manifest-probe-limited", child, "Oversized manifest not parsed.")
                    elif ("deps" in child_path.parts or "incremental" in child_path.parts
                          or ("node_modules" in child_path.parts and child_path.suffix in (".js", ".cjs", ".mjs", ".node"))):
                        record["header"] = self.probe(fd, name, info, 512)
                if signature(os.stat(name, dir_fd=fd, follow_symlinks=False)) != signature(info):
                    raise ValueError("file-replaced")
            else:
                self.excluded["special"] += 1
                self.finding("special-file-excluded", child, "Not opened or read.")
            if signature(os.stat(name, dir_fd=fd, follow_symlinks=False)) != signature(info):
                raise ValueError("entry-replaced")
        if signature(os.fstat(fd)) != signature(initial):
            raise ValueError("directory-changed")

    def recheck(self, fd, path=PurePosixPath(".")):
        self.budget()
        directory = self.directories[str(path)]
        if signature(os.fstat(fd)) != directory["signature"]:
            raise ValueError("directory-changed-after-scan")
        for name in directory["children"]:
            self.budget()
            child = path / name
            info = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if signature(info) != self.observed[str(child)]:
                raise ValueError("entry-changed-after-scan")
            if stat.S_ISDIR(info.st_mode):
                with ExitStack() as stack:
                    handle = self.open_directory(stack, name, fd, info)
                    self.recheck(handle, child)
        if signature(os.fstat(fd)) != directory["signature"]:
            raise ValueError("directory-changed-during-recheck")

    def classification(self, path):
        if path == ".":
            return "default-unclassified"
        name = PurePosixPath(path).parts[0]
        return self.proofs.get(name, {}).get("state", "default-unclassified")

    def executable_groups(self, root, trees):
        builds, runs, linked, conflicts = {}, {}, {}, set()
        for path, record in sorted(self.files.items()):
            self.budget()
            if "nativeRaw" not in record:
                continue
            try:
                build = macho_build(record["nativeRaw"], record["signature"][3])
                if build:
                    builds[path] = build
            except ValueError as exc:
                self.complete = False
                self.finding("executable-proof-unknown", path, str(exc), "unknown")
        for path, record in sorted(self.files.items()):
            self.budget()
            if PurePosixPath(path).name != "receipt.json" or "producerRaw" not in record:
                continue
            base = PurePosixPath(path).parent
            marker_path, binary = str(base / ".synthetic-smoke-run"), str(base / "bin/app")
            marker = self.files.get(marker_path, {})
            if "producerRaw" not in marker or binary not in builds:
                continue
            try:
                data = json.loads(record["producerRaw"])
                run_id = data["runId"]
                source, declared = data["sourceIdentity"], data["binarySha256"]
                if (type(data.get("schemaVersion")) is not int or data["schemaVersion"] != 1 or not isinstance(run_id, str)
                        or not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", run_id)
                        or base.name != "native-" + run_id
                        or data["root"] != str(root / base)
                        or marker["producerRaw"] != run_id.encode()
                        or not isinstance(source, str) or not re.fullmatch(r"[0-9a-f]{40}:[0-9a-f]{64}", source)
                        or not isinstance(declared, str) or not re.fullmatch(r"[0-9a-f]{64}", declared)):
                    raise ValueError("incoherent-producer-binding")
                build = builds[binary]
                key = (source, declared, digest(build))
                collision = (source, build["uuid"])
                prior = runs.setdefault(collision, key)
                if prior != key:
                    conflicts.add(collision)
                proof = dict(receipt=path, marker=marker_path, runId=run_id,
                             sourceIdentity=source, declaredBinarySha256=declared)
                linked[binary] = (key, collision, proof)
                copy_path = data.get("binarySource")
                if copy_path is not None:
                    if (not isinstance(copy_path, str) or copy_path not in builds
                            or PurePosixPath(copy_path).name not in ("prepared-app", "release-app")
                            or builds[copy_path] != build):
                        raise ValueError("unproven-preparation-link")
                    existing = linked.get(copy_path)
                    if existing and existing[0] != key:
                        raise ValueError("conflicting-preparation-link")
                    linked[copy_path] = (key, collision, proof)
            except (ValueError, UnicodeError, KeyError, TypeError, RecursionError):
                self.complete = False
                self.finding("producer-proof-unknown", path, "Malformed or inconsistent bounded producer/run observations.", "unknown")
        if conflicts:
            self.complete = False
            self.finding("producer-build-conflict", detail="Conflicting declarations for observed source/UUID; affected members unproven.", severity="unknown")
        grouped = {}
        for path, (key, collision, proof) in sorted(linked.items()):
            self.budget()
            if collision in conflicts:
                continue
            if path in self.recognized_files:
                continue
            state = self.classification(path)
            grouped.setdefault((state, key), []).append((path, proof))
        member_total = sum(len(members) for members in grouped.values())
        if len(trees) + len(grouped) > self.limits["candidates"] or member_total > self.limits["members"]:
            self.omitted_groups, self.omitted_members = len(grouped), member_total
            raise Limited("candidate-output-limit" if len(trees) + len(grouped) > self.limits["candidates"] else "member-output-limit")
        result = []
        for (state, key), members in sorted(grouped.items()):
            self.budget()
            output, bindings = [], []
            for path, proof in members:
                self.budget()
                record = self.files[path]
                metadata = [self.files[proof[k]]["signature"] for k in ("receipt", "marker")]
                identity = self.probe_identities[record["signature"]]
                output.append(dict(path=path, identity=identity, signature=record["signature"], build=builds[path], producer=proof))
                bindings.append([path, identity, record["signature"], builds[path], proof, metadata])
            placement = []
            for top in sorted({PurePosixPath(path).parts[0] for path, _ in members}):
                proof = self.proofs.get(top, {})
                placement.append([top, proof.get("receipt"), proof.get("marker", b"").hex()])
            selector = digest([str(self.task.relative_to(self.workspace)), self.directories["."]["identity"],
                               state, placement, key, bindings])
            result.append(dict(kind="producer-copied-mach-o", id=selector,
                               snapshot=digest([selector, bindings]), classification=state, members=output,
                               recognizedFiles=len(members),
                               logicalBytes=sum(self.files[p]["logicalBytes"] for p, _ in members),
                               allocatedBytes=sum(self.files[p]["allocatedBytes"] for p, _ in members)))
        return result

    def candidates(self):
        cargo, node, payloads_by_package = {}, {}, {}
        for path, record in self.files.items():
            self.budget()
            parts = PurePosixPath(path).parts
            if ("node_modules" not in parts or not record["header"].strip()
                    or PurePosixPath(path).suffix not in (".js", ".cjs", ".mjs", ".node")
                    or (PurePosixPath(path).suffix == ".node" and not record["header"].startswith(BINARY_MAGIC))):
                continue
            index = len(parts) - 1 - parts[::-1].index("node_modules")
            end = index + (3 if parts[index + 1].startswith("@") else 2)
            if end < len(parts):
                payloads_by_package.setdefault(str(PurePosixPath(*parts[:end])), []).append(path)
        for path, record in sorted(self.files.items()):
            self.budget()
            parts = PurePosixPath(path).parts
            if record["header"].startswith(BINARY_MAGIC) and ARTIFACT.fullmatch(parts[-1]):
                for index, part in enumerate(parts[:-1]):
                    if part in ("deps", "incremental"):
                        base = str(PurePosixPath(*parts[:index]))
                        if (str(PurePosixPath(base) / "deps") in self.directories
                                and any(str(PurePosixPath(base) / sibling) in self.directories
                                        for sibling in (".fingerprint", "incremental"))):
                            cargo.setdefault(base, []).append(path)
                        break
            if parts[-1] == ".package-lock.json" and len(parts) > 1 and parts[-2] == "node_modules":
                lock = record.get("manifest", {})
                if not isinstance(lock, dict) or not isinstance(lock.get("packages"), dict):
                    continue
                base = PurePosixPath(*parts[:-1])
                packages, payloads = 0, []
                for package, metadata in sorted(lock["packages"].items()):
                    self.budget()
                    if not isinstance(package, str) or not re.fullmatch(r"node_modules/(?:@[\w.-]+/)?[\w.-]+", package):
                        continue
                    if not isinstance(metadata, dict) or metadata.get("link"):
                        continue
                    directory = base / package.removeprefix("node_modules/")
                    manifest = self.files.get(str(directory / "package.json"), {}).get("manifest", {})
                    if (not isinstance(manifest, dict) or not isinstance(manifest.get("name"), str)
                            or manifest.get("name") != package.removeprefix("node_modules/")
                            or not isinstance(manifest.get("version"), str)
                            or manifest["version"] != metadata.get("version")):
                        continue
                    found = payloads_by_package.get(str(directory), [])
                    if found:
                        packages += 1
                        payloads.extend(found)
                if packages >= 3:
                    node[str(base)] = sorted(set(payloads))
        candidate_count = sum(len(files) >= 3 for trees in (cargo, node) for files in trees.values())
        self.omitted_candidates = max(0, candidate_count - self.limits["candidates"])
        result = []
        for kind, trees in (("cargo", cargo), ("node", node)):
            for path, files in sorted(trees.items()):
                self.budget()
                files = sorted(set(files) - self.recognized_files)
                if len(files) < 3:
                    continue
                if len(result) >= self.limits["candidates"]:
                    raise Limited("candidate-output-limit")
                prefix = path + "/" if path != "." else ""
                inventory = [(p, r["signature"]) for p, r in sorted(self.files.items()) if p.startswith(prefix)]
                directory_inventory = [(p, r["signature"]) for p, r in sorted(self.directories.items())
                                       if p == path or p.startswith(prefix)]
                snapshot = hashlib.sha256(json.dumps([inventory, directory_inventory], separators=(",", ":")).encode()).hexdigest()
                self.budget()
                result.append(dict(kind=kind, path=path, identity=self.directories[path]["identity"], snapshot=snapshot,
                                   logicalBytes=sum(self.files[p]["logicalBytes"] for p in files),
                                   allocatedBytes=sum(self.files[p]["allocatedBytes"] for p in files),
                                   recognizedFiles=len(files), classification=self.classification(path)))
                self.recognized_files.update(files)
        return sorted(result, key=lambda row: (row["path"], row["kind"]))


def justified(raw, report):
    if raw is None:
        return {}
    if not isinstance(raw, str) or len(raw.encode()) > 16384:
        raise ValueError("justification exceeds 16 KiB")
    data = json.loads(raw)
    if (not isinstance(data, dict) or "task" not in data
            or not set(data) <= {"task", "allocations", "groups"}
            or data["task"] != report["task"]
            or not isinstance(data.get("allocations", []), list)
            or not isinstance(data.get("groups", []), list)
            or not 1 <= len(data.get("allocations", [])) + len(data.get("groups", [])) <= 20):
        raise ValueError("justification must bind this exact task and 1..20 trees/groups")
    result = {}
    for item in data.get("allocations", []):
        if (not isinstance(item, dict) or set(item) != {"path", "identity", "snapshot", "reason"}
                or not isinstance(item["path"], str) or item["path"] in result
                or not isinstance(item["reason"], str) or not 20 <= len(item["reason"].strip()) <= 1000
                or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in item["reason"])):
            raise ValueError("invalid/overbroad recovery justification")
        identities.normalized(item["identity"])
        matches = [row for row in report["generatedTrees"] if all(item[k] == row[k] for k in ("path", "identity", "snapshot"))]
        if len(matches) != 1:
            raise ValueError("stale/foreign recovery tree binding")
        result[item["path"]] = item["reason"].strip()
    for item in data.get("groups", []):
        if (not isinstance(item, dict) or set(item) != {"id", "snapshot", "reason"}
                or not isinstance(item["id"], str) or ("group", item["id"]) in result
                or not isinstance(item["reason"], str) or not 20 <= len(item["reason"].strip()) <= 1000
                or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in item["reason"])):
            raise ValueError("invalid/overbroad recovery group justification")
        matches = [row for row in report["generatedGroups"] if all(item[k] == row[k] for k in ("id", "snapshot"))]
        if len(matches) != 1:
            raise ValueError("stale/foreign recovery group binding")
        result[("group", item["id"])] = item["reason"].strip()
    return result


def inspect(task, workspace=None, *, recovery_justification=None, limits=None):
    report = dict(version=1, task=None, scope="unknown", complete=False, refuseClose=False,
                  accounting="Visited unique regular-file logical bytes and st_blocks*512 allocated bytes; not APFS-exclusive reclamation. Aliases/specials excluded; hardlinks deduplicated at lexicographic first path and excluded from generated proof. Reads may update filesystem access times.",
                  totals=None, allocations=[], largest=[], generatedTrees=[], generatedGroups=[], findings=[], omittedFindings=0,
                  omittedLargest=0, omittedGeneratedTrees=0, omittedGeneratedGroups=0, omittedMembers=0, justificationStatus="not-supplied",
                  limits=dict(LIMITS if limits is None else {**LIMITS, **limits}), remediation=REMEDIATION)
    scan = None
    try:
        task = Path(os.path.abspath(task))
        workspace = task_workspace(task, workspace)
        root = task_scratch_path(task, workspace)
        report["task"] = str(task.relative_to(workspace))
        scan = Scan(task, workspace, report["limits"])
        with ExitStack() as stack:
            workspace_fd = scan.open_directory(stack, workspace)
            scan.workspace_fd = workspace_fd
            scan.mount = mount_identity(workspace_fd)
            task_fd, task_bindings = scan.pin(stack, task, workspace_fd)
            try:
                root_fd, root_bindings = scan.pin(stack, root, workspace_fd)
            except FileNotFoundError:
                report.update(scope="absent", complete=True)
                return report
            scan.scope_fds = dict(workspace=workspace_fd, task=task_fd, root=root_fd,
                                  tmp=scan.pinned[(workspace_fd, WORKSPACE_SCRATCH_DIR)],
                                  epic=scan.pinned[(scan.pinned[(workspace_fd, WORKSPACE_SCRATCH_DIR)], task.parent.name[:5])])
            report["scope"] = "exact-task"
            try:
                scan.walk(root_fd)
                scan.recheck(root_fd)
                trees = scan.candidates()
                if len(trees) > scan.limits["candidates"]:
                    raise Limited("candidate-output-limit")
                report["generatedTrees"] = trees
                report["generatedGroups"] = scan.executable_groups(root, trees)
                for name, proof in scan.proofs.items():
                    if proof["state"] != "unknown-proof":
                        with ExitStack() as category_stack:
                            handle = scan.open_directory(category_stack, name, root_fd)
                            current, marker = scan.read_category(name, handle)
                        if current != proof["receipt"] or marker != proof["marker"]:
                            raise ValueError("category-proof-or-hold-changed")
                for parent, name, before in task_bindings + root_bindings:
                    if signature(os.stat(name, dir_fd=parent, follow_symlinks=False)) != before:
                        raise ValueError("ancestor-replaced")
                if signature(os.stat(workspace, follow_symlinks=False)) != signature(os.fstat(workspace_fd)):
                    raise ValueError("workspace-replaced")
            except (OSError, ValueError, KeyError, TypeError, RecursionError) as exc:
                scan.complete = False
                scan.finding("scan-incomplete", detail=str(exc)[:160], severity="unknown")
        report["totals"] = dict(logicalBytes=sum(r["logicalBytes"] for r in scan.files.values()),
                                allocatedBytes=sum(r["allocatedBytes"] for r in scan.files.values()))
        grouped = {}
        for path, record in scan.files.items():
            state = scan.classification(path)
            row = grouped.setdefault(state, dict(classification=state, logicalBytes=0, allocatedBytes=0))
            for key in ("logicalBytes", "allocatedBytes"):
                row[key] += record[key]
        report["allocations"] = [grouped[key] for key in sorted(grouped)]
        report["largest"] = [dict(path=p, logicalBytes=r["logicalBytes"], allocatedBytes=r["allocatedBytes"])
                             for p, r in sorted(scan.files.items(), key=lambda item: (-item[1]["allocatedBytes"], item[0]))[:scan.limits["largest"]]]
        report["omittedLargest"] = max(0, len(scan.files) - scan.limits["largest"])
        report["omittedGeneratedTrees"] = scan.omitted_candidates
        report["omittedGeneratedGroups"], report["omittedMembers"] = scan.omitted_groups, scan.omitted_members
        report["excluded"] = scan.excluded
        report["visitedEntries"], report["probeBytes"] = scan.entries, scan.probed
        if report["totals"]["allocatedBytes"] >= ATTENTION:
            scan.finding("task-attention", detail="Visited allocation >=300 MiB; size alone never refuses close.")
        for row in report["allocations"]:
            if row["classification"] != "verified-disposable" and row["allocatedBytes"] >= ATTENTION:
                scan.finding("large-long-retention-allocation", detail=row["classification"])
        try:
            purposes = justified(recovery_justification, report)
            if recovery_justification is not None:
                report["justificationStatus"] = "valid"
        except (ValueError, TypeError, KeyError, RecursionError) as exc:
            purposes = {}
            report["justificationStatus"] = "invalid"
            scan.finding("justification-unknown", detail=str(exc)[:160], severity="unknown")
        for tree in report["generatedTrees"] + report["generatedGroups"]:
            state = tree["classification"]
            selector = tree.get("path", tree.get("id"))
            reason = purposes.get(tree["path"] if "path" in tree else ("group", tree["id"]))
            tree["recoveryReason"] = reason
            tree["purposeProvenance"] = "invocation-scoped declaration" if reason else "unavailable"
            substantial = min(tree["logicalBytes"], tree["allocatedBytes"]) >= SUBSTANTIAL
            severity = "warning"
            if (substantial and scan.complete and state in ("default-unclassified", "verified-evidence") and not reason):
                severity = "obvious-misclassification"
            scan.finding("generated-bulk" if substantial else "small-generated-fixture", selector,
                         f"{tree['kind']}: {tree['recognizedFiles']} recognized files, {tree['allocatedBytes']} allocated bytes; {state}.", severity)
        if not scan.complete:
            for finding in scan.findings:
                if finding["severity"] == "obvious-misclassification":
                    finding["severity"] = "warning"
        scan.bulk_warnings()
        report.update(complete=scan.complete, findings=sorted(scan.findings, key=lambda r: (r["path"], r["code"])), omittedFindings=scan.omitted)
        report["refuseClose"] = scan.complete and any(r["severity"] == "obvious-misclassification" for r in scan.findings)
    except (OSError, ValueError, TypeError, KeyError, RecursionError) as exc:
        report["findings"] = [dict(code="scope-unknown", severity="unknown", path=".", detail=type(exc).__name__ + ": exact scope unavailable; no traversal authority.")]
    return report


def exit_code(report):
    return 2 if report["refuseClose"] else 0 if report["complete"] and report["justificationStatus"] != "invalid" else 3


def render(report):
    lines = [f"Scratch hygiene: scope={report['scope']}; complete={report['complete']}; refuseClose={report['refuseClose']}"]
    if report["totals"] is not None:
        lines.append(f"Visited regular files: logical={report['totals']['logicalBytes']} bytes; allocated={report['totals']['allocatedBytes']} bytes (not reclaimable space).")
    for row in report["allocations"]:
        lines.append(f"Allocation {row['classification']}: {row['allocatedBytes']} allocated bytes")
    for row in report["largest"]:
        lines.append(f"Largest {json.dumps(row['path'], ensure_ascii=True)}: {row['allocatedBytes']} allocated bytes")
    if report["omittedLargest"]:
        lines.append(f"Additional regular files outside largest list: {report['omittedLargest']}")
    if report["omittedGeneratedTrees"]:
        lines.append(f"Generated trees beyond report limit: {report['omittedGeneratedTrees']}; coverage incomplete.")
    if report["omittedGeneratedGroups"]:
        lines.append(f"Omitted executable groups: {report['omittedGeneratedGroups']}; omitted exact members: {report['omittedMembers']}; coverage incomplete.")
    for group in report["generatedGroups"]:
        lines.append(f"Executable group {group['id']}: {group['recognizedFiles']} exact members; {group['allocatedBytes']} allocated bytes; {group['classification']}; snapshot={group['snapshot']}")
        lines.append("Proof: bounded Mach-O build observations plus same-user producer declarations; declared binary SHA is NOT independently verified; no byte-equality/reuse claim.")
        for member in group["members"]:
            lines.append(f"Member {json.dumps(member['path'], ensure_ascii=True)}; UUID={member['build']['uuid']}")
        if group.get("recoveryReason"):
            lines.append("Declared recovery: " + json.dumps(group["recoveryReason"], ensure_ascii=True))
    for row in report["findings"]:
        lines.append(f"{row['severity']} {row['code']} {json.dumps(row['path'], ensure_ascii=True)}: {json.dumps(row['detail'], ensure_ascii=True)}")
    if report["omittedFindings"]:
        suffix = "; coverage incomplete" if not report["complete"] else ""
        lines.append(f"Omitted findings: {report['omittedFindings']}{suffix}.")
    lines.append(report["remediation"])
    return "\n".join(line[:220] for line in lines)
