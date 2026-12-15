"""Record or clear descriptive delivery intent on one existing PR; no execution effects."""
import argparse
import os
from pathlib import Path

import kanban_writer as board
from caller_paths import resolve_arg
from kanban_transition_rules import PR_URL_RE
from git_mutation_lock import COMMAND, kanban_writer
from task_completion import completion_snapshot, unchanged
from task_resource_fence import invalidate
from task_scratch import task_workspace


def main(selected_workspace=None):
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-pr-disposition", description=__doc__)
    parser.add_argument("path", type=resolve_arg, help="canonical task directory or kanban.json")
    parser.add_argument("--repo", required=True, help="exact existing repository name")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--pr-number", type=int)
    target.add_argument("--pr-url")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--reason", help="nonempty reason for accepted-unmerged delivery")
    action.add_argument("--clear", action="store_true")
    args = parser.parse_args()
    if not args.repo.strip() or (args.pr_number is not None and args.pr_number < 1):
        parser.error("repository must be nonempty and PR number positive")
    if args.pr_url is not None and not PR_URL_RE.fullmatch(args.pr_url):
        parser.error("PR URL must be a canonical GitHub PR URL")
    if args.reason is not None and not args.reason.strip():
        parser.error("reason must be nonempty")
    path = args.path.absolute()
    if path.name != "kanban.json":
        path /= "kanban.json"
    try:
        workspace = board.find_harness_workspace(path.parent)
        if selected_workspace and workspace != Path(selected_workspace).resolve():
            raise ValueError("target is outside the selected workspace; pass the matching --workspace")
        for root in path.parents:
            if root.resolve() == workspace:
                path = workspace / path.relative_to(root)
                break
        task_workspace(path.parent, workspace)
        with kanban_writer(path.parent, wait=COMMAND), completion_snapshot(path.parent, workspace, wait=COMMAND) as (before, identity):
            metadata = board.read_metadata(path, bookkeeping=True)
            matches = [pr for repo in metadata["repositories"] if repo["name"] == args.repo
                       for pr in repo["pullRequests"]
                       if (args.pr_number is not None and pr["number"] == args.pr_number)
                       or (args.pr_url is not None and pr["url"] == args.pr_url)]
            if len(matches) != 1:
                raise ValueError("expected exactly one existing repository/PR target; missing or ambiguous")
            if args.clear:
                matches[0].pop("deliveryDisposition", None)
            else:
                matches[0]["deliveryDisposition"] = {
                    "kind": "accepted-unmerged", "reason": args.reason.strip()}
            board.normalize_metadata(metadata, profile=board.schema_validator().lifecycle_profile(path), bookkeeping=True)
            unchanged(path.parent, before, identity=identity)
            invalidate(workspace, path.parent)
            board.write_metadata(path, metadata, bookkeeping=True, expected=before["kanban.json"])
        print(f"updated {path}: PR delivery disposition {'cleared' if args.clear else 'accepted-unmerged'}; execution facts unchanged")
        return 0
    except (ValueError, OSError) as error:
        raise SystemExit(f"kanban-pr-disposition: {error}") from error


if __name__ == "__main__":
    raise SystemExit(main(os.environ.get("PIVAN_WORKSPACE_ROOT")))
