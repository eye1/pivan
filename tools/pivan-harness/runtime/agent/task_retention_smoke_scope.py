"""Narrowing-only source-native Pivan retention smoke scope (not eligibility).

The ordinary production scheduler supplies no scope. All competing-owner scans
remain complete; this filter can only exclude effect candidates and all scratch
and participant retirement. No caller supplies a deletion path outside canonical
associations or substitutes provider/lifecycle/age evidence.
"""
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from repository_paths import repository_path
from task_scratch import no_symlink_components, path_identity, same_object, task_workspace
from task_worktree_owner import git
from worktree_paths import worktree_path


class Scope:
    def __init__(self, root, manifest):
        self.root = root
        path = Path(manifest)
        no_symlink_components(path, root)
        relative = path.relative_to(root)
        if (len(relative.parts) != 5 or relative.parts[0] != "tmp"
                or not re.fullmatch(r"E[0-9]{4}", relative.parts[1])
                or not re.fullmatch(r"T[0-9]{4}", relative.parts[2])
                or relative.parts[3] != "retention-smoke"):
            raise ValueError("smoke scope must be a canonical task scratch retention-smoke manifest")
        if not path.is_file() or path.stat().st_size > 256 * 1024:
            raise ValueError("missing/oversized retention smoke manifest")
        self.manifest = path
        self.manifest_identity = path_identity(path)
        self.data = json.loads(path.read_text())
        if (not isinstance(self.data, dict)
                or set(self.data) != {"schemaVersion", "workspace", "workspaceIdentity", "repository", "resources"}
                or type(self.data["schemaVersion"]) is not int or self.data["schemaVersion"] != 1 or self.data["workspace"] != str(root)
                or not isinstance(self.data["resources"], list) or not 0 < len(self.data["resources"]) <= 64):
            raise ValueError("invalid narrowing-only retention scope")
        repo = self.data["repository"]
        if not isinstance(repo, dict) or set(repo) != {"name", "primary", "identity", "origin"} or repo["name"] != "pivan":
            raise ValueError("retention smoke scope is Pivan-only")
        seen = set()
        for entry in self.data["resources"]:
            if (not isinstance(entry, dict) or set(entry) != {"task", "taskIdentity", "target", "featureBranch", "baseBranch", "ref"}
                    or not all(isinstance(entry[field], str) and entry[field] for field in ("task", "target", "featureBranch", "baseBranch", "ref"))):
                raise ValueError("invalid exact smoke resource identity")
            task = root / entry["task"]
            task_workspace(task, root)
            if entry["task"] != str(task.relative_to(root)):
                raise ValueError("noncanonical smoke task path")
            target = worktree_path("pivan", entry["featureBranch"])
            if entry["target"] != str(target) or entry["ref"] != "refs/heads/" + entry["featureBranch"]:
                raise ValueError("noncanonical retention smoke target/ref")
            key = (entry["task"], entry["target"])
            if key in seen:
                raise ValueError("duplicate retention smoke resource")
            seen.add(key)
        self.revalidate()

    def revalidate(self):
        no_symlink_components(self.manifest, self.root)
        if path_identity(self.manifest) != self.manifest_identity or json.loads(self.manifest.read_text()) != self.data:
            raise ValueError("retention smoke manifest changed; stop scoped effects")
        from task_retention_branches import provider_repository
        repo = self.data["repository"]
        primary = repository_path("pivan")
        no_symlink_components(primary, primary.parent)
        if (not same_object(self.data["workspaceIdentity"], path_identity(self.root))
                or repo["primary"] != str(primary) or not same_object(repo["identity"], path_identity(primary))
                or git(primary, "remote", "get-url", "origin") != repo["origin"]
                or provider_repository(repo["origin"]).lower() != "codexa-bh/pivan"):
            raise ValueError("retention smoke workspace/repository/origin identity changed")
        for entry in self.data["resources"]:
            task = self.root / entry["task"]
            task_workspace(task, self.root)
            if not same_object(entry["taskIdentity"], path_identity(task)):
                raise ValueError("retention smoke task identity changed")

    def admits_repo(self, task, repo):
        return repo.get("name") == "pivan" and any(
            str(task.relative_to(self.root)) == entry["task"]
            and repo.get("featureBranch") == entry["featureBranch"]
            and repo.get("baseBranch", "").removeprefix("origin/") == entry["baseBranch"]
            for entry in self.data["resources"])

    def admits_row(self, row):
        for entry in self.data["resources"]:
            if row.get("task") != entry["task"]:
                continue
            if row.get("resource") in ("worktree", "worktree-registration"):
                if row.get("target") == entry["target"]:
                    return True
            if row.get("resource") == "origin-branch" and row.get("repository") == "pivan" and row.get("ref") == entry["ref"]:
                return True
        return False
