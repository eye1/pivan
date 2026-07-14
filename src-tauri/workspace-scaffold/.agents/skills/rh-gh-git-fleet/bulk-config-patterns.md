# rh-gh-git-fleet — bulk GitHub-config sweep patterns

Read this helper when a fleet task changes GitHub config across many repos.

## Pattern 12 — snapshot, map, mutate, verify

Canonical sequence:

1. record the target set and name mapping
2. save before-snapshots
3. run the mutation
4. save after-snapshots if needed
5. run one final verification sweep across all targets
6. keep the audit artifact; remove scratch helpers unless intentionally preserved

### Repo-name mapping rule

Never assume these identifiers are the same:

- task label / spreadsheet label
- local clone directory under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`
- GitHub repo name under `OWNER/<repo>`

```bash
PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"
cat > /tmp/repo-map.tsv <<EOF
label	local_dir	github_repo
kripto_wallets	${PIVAN_REPOSITORIES_ROOT}/kripto_wallets	km-wallets
payments	${PIVAN_REPOSITORIES_ROOT}/km-payment	km-payment
EOF

tail -n +2 /tmp/repo-map.tsv | while IFS=$'\t' read -r label local_dir github_repo; do
  echo "$label -> $local_dir -> OWNER/$github_repo"
done
```

If labels, local paths, and GitHub names diverge, keep the mapping artifact visible in the task folder.

### Before/after snapshot rule

```bash
mkdir -p tmp/before-protection tmp/after-protection

for repo in km-payment km-wallets; do
  gh api repos/OWNER/$repo/branches/production/protection \
    > tmp/before-protection/$repo.json
done
```

If the task needs proof of final state, save after-snapshots too.

### Verification sweep rule

Prefer one scripted verification pass across every target repo over many one-off spot checks.

```bash
tail -n +2 /tmp/repo-map.tsv | while IFS=$'\t' read -r label local_dir github_repo; do
  actual=$(gh api repos/OWNER/$github_repo --jq '.default_branch')
  [[ "$actual" != "production" ]] && echo "$github_repo: default_branch=$actual"
done
```

Or for branch-protection checks:

```bash
tail -n +2 /tmp/repo-map.tsv | while IFS=$'\t' read -r label local_dir github_repo; do
  gh api repos/OWNER/$github_repo/branches/production/protection \
    | jq -c --arg repo "$github_repo" '{repo:$repo, admin_enforced:.enforce_admins.enabled, force_push:.allow_force_pushes.enabled}'
done
```

Summarize only exceptions in task updates. If the sweep prints nothing, say the fleet verification passed.

### Audit artifact vs scratch helper

Keep these categories separate:

- **Mutation helpers** — temporary scripts used to make the change (`tmp/`, delete before close unless intentionally preserved)
- **Snapshots** — before/after evidence captured during execution (`tmp/` by default, move to `content/` only if needed for long-lived evidence)
- **Audit artifacts** — the final verification product when the task is primarily GitHub configuration (`audits/` or task `content/`, persist)
- **Task bookkeeping** — `checklist.md` / `trace.md`, never replace with raw script output

If the main deliverable is “GitHub config across many repos is now in state X”, produce a durable audit artifact and keep it.
