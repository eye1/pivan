# rh-gh-git-fleet — release / promotion patterns

Read this helper when the active fleet task involves release waves, promotion PRs, prod deploy timing, or back-sync.

This helper does not replace the base fleet execution defaults in `rh-gh-git-fleet`: repo-changing work should already be on the proper feature branch / PR path unless the operator explicitly asked for local-only prep.

## Pattern 1 — `gh release create` always needs `--target`

Without `--target`, GitHub tags the default branch HEAD at creation time — wrong when timing is tight.

**Decision: branch name vs SHA**
- `default_branch == prod branch` → use branch name
- `default_branch != prod branch` → use SHA

```bash
# default_branch == prod branch → use branch name
gh release create vX.Y.Z --repo spletnik/$repo --target "$prod_branch" \
  --title "..." --notes "..."

# default_branch != prod branch → use SHA
PROD_SHA=$(gh api repos/spletnik/$repo/git/ref/heads/$prod_branch --jq '.object.sha')
gh release create vX.Y.Z --repo spletnik/$repo --target "$PROD_SHA" \
  --title "..." --notes "..."
```

## Pattern 2 — Pre-wave: audit default_branch vs prod branch

`workflow_run` and `release` events fire from the default branch. Mismatch = silent failure.

```bash
for entry in "km-exchange:production" "km-gamification:production"; do
  repo="${entry%%:*}"; expected="${entry##*:}"
  actual=$(gh api repos/spletnik/$repo --jq '.default_branch')
  [[ "$actual" != "$expected" ]] && echo "MISMATCH $repo: default=$actual prod=$expected"
done
# Fix mismatch:
gh api --method PATCH repos/spletnik/$repo --field default_branch=<prod>
```

## Pattern 3 — `release: [published]` is a paired change

Adding `release: types: [published]` to `ci-deploy.yaml` always requires a matching `Determine environment` fix.

```yaml
on:
  push:
    branches: [dev, staging]
  release:
    types: [published]
```

```bash
if [[ "${{ github.event_name }}" == "release" ]]; then
  BRANCH="production"
else
  BRANCH="${GITHUB_REF#refs/heads/}"
fi
```

Never add the trigger without the environment fix in the same commit.

## Pattern 4 — GitHub Contents API patching: Python only

On macOS, do not use bash + sed + base64 + `gh api --field` for multi-line YAML patching.

```python
import subprocess, json, base64

r = subprocess.run(
    ["gh", "api", f"repos/spletnik/{repo}/contents/{path}?ref={branch}"],
    capture_output=True, text=True)
data = json.loads(r.stdout)
content = base64.b64decode(data["content"]).decode("utf-8")
new_content = content.replace(OLD, NEW)
encoded = base64.b64encode(new_content.encode("utf-8")).decode("ascii")
payload = json.dumps({
    "message": "...", "content": encoded,
    "sha": data["sha"], "branch": branch
})
subprocess.run(
    ["gh", "api", "--method", "PUT", f"repos/spletnik/{repo}/contents/{path}", "--input", "-"],
    input=payload, capture_output=True, text=True)
```

## Pattern 5 — When to fire `gh release create`

Trigger when the prod-branch build completes with `success`. Fire immediately — do not wait for staging/dev cascade.

```bash
until gh run list --repo spletnik/$repo --branch "$prod_branch" --workflow build.yaml \
    --limit 1 --json status --jq '.[0].status' | grep -q "completed"; do
  sleep 30
done
gh release create "v$VERSION" --repo spletnik/$repo --target "$prod_branch" \
  --title "v$VERSION" --notes ""
```

After firing the release, confirm the prod deploy succeeded:

```bash
until gh run list -R spletnik/$repo --limit 1 --json status \
    --jq '.[0].status' | grep -q "completed"; do
  sleep 30
done
gh run list -R spletnik/$repo --limit 1 --json name,conclusion \
  | jq -r '.[0] | "\(.name) → \(.conclusion)"'
```

Then run the cascade health check before marking `✅ Done`:

```bash
# 1. No open backsync PRs
gh pr list -R spletnik/$repo --state open --json headRefName \
  | jq -r '.[].headRefName' | grep "^backsync/"

# 2. Staging build healthy
gh run list -R spletnik/$repo --branch staging --workflow build.yaml \
  --limit 1 --json conclusion --jq '.[0].conclusion'

# 3. Dev build healthy
gh run list -R spletnik/$repo --branch dev --workflow build.yaml \
  --limit 1 --json conclusion --jq '.[0].conclusion'
```

## Pattern 6 — Pre-merge diff check

Before merging any promotion PR, run:

```bash
gh pr diff <PR_NUMBER> -R spletnik/<repo> --name-only
```

Decision rule:
- only `.github/workflows/` changed → merge
- anything else changed → stop and surface it to the operator

## Pattern 7 — Deployment execution confirmation gate

Approving a deployment plan is not authorization to execute. Present the exact repos/PRs about to be acted on and wait for an explicit `go`, `start`, or `continue` before each batch.

## Pattern 8 — sync/build workflow ≠ prod deploy

A green `sync` or `build` run on the prod branch is not a prod deploy.

Prod deploy = a `release`-event `deploy` workflow showing `completed success`.

## Pattern 9 — Never use `git merge -X theirs` for back-sync

`git merge -X theirs origin/staging` is prohibited for back-sync. Resolve conflicts manually so dev-only code is not silently discarded.
