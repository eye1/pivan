# Fleet Audit

Run a check across all (or a subset of) repos in `repos/`. The user describes what to check — this command handles discovery, execution, and artifact output.

## Usage

```
/rh-audit <description of what to check>
```

## How it works

### Step 1 — Understand the ask

Determine:
- **What to check** — a file, pattern, version, config, code snippet, etc.
- **Which repos** — all repos in `repos/`, or a subset. Auto-discover by scanning `repos/`.
- **Which ref** — default: `origin/staging`. If an upgrade branch exists and the question relates to in-flight work, prefer that.

### Step 2 — Scan each repo

For each repo in scope: `git fetch origin`, run whatever commands or file reads are needed, collect result per repo.

### Step 3 — Cross-compare

Identify: **Consistent** (all agree), **Gaps/drift** (differ from majority), **Missing** (thing doesn't exist).

### Step 4 — Write the artifact

```
audits/YYYY-MM-DD-NNN.md
```

**Naming:** `YYYY-MM-DD-NNN.md` — zero-padded, scan for existing files on same date and increment. No slugs in filename.

Template:
```markdown
# Fleet Audit — <Title>
**Date:** YYYY-MM-DD
**File:** YYYY-MM-DD-NNN.md
**Repos audited:** N
**Question:** <what was checked>

## Summary
<1-3 sentence finding>

## Results
<Tables, lists, findings>

## Action Items
- [ ] <Concrete next steps>
```

### Step 5 — Print summary

What was checked, key findings, path to the artifact file.
