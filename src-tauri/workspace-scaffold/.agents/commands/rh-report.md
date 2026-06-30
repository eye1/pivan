# Report

Generate a summary report and save it to `reports/`. Reports synthesize information from tasks, audits, and repo state into a cohesive narrative.

## Usage

```
/rh-report <description of what to report on>
```

## Variants

### Executive report

If the description signals an executive audience (`exec report`, `for the CTO`, `for leadership`, `progress since last report`), use the **exec-report** skill instead. Hand off immediately — it handles gathering, structure, and tone.

All other requests continue below.

---

## How it works

### Step 1 — Understand the ask

Determine scope, audience (default: engineering team), and depth.

### Step 2 — Gather information

1. **Prior reports** — scan `reports/` first. If a prior report covers the same scope, read it to identify deltas. Don't repeat unchanged context.
2. **Tasks** — read `README.md`, then relevant epic INDEX.md and task files
3. **Audits** — scan `audits/` for relevant artifacts
4. **Git state** — check branches, open PRs, recent commits as needed

### Step 3 — Write the artifact

```
reports/YYYY-MM-DD-NNN.md
```

**Naming (MANDATORY):** `YYYY-MM-DD-NNN.md` — scan for existing files on same date, increment. No slugs in filename.

Template:
```markdown
# <Report Title>

**Date:** YYYY-MM-DD
**File:** YYYY-MM-DD-NNN.md
**Scope:** <what this covers>
**Prior:** <previous report filename or "—">

## Overview
<2-4 sentence summary. If prior report exists, lead with what changed.>

---

## Status

| # | Item | Status | Progress |
|---|---|---|---|

---

## Details
<One ### subsection per item. Include: what happened, what's next, blockers. Omit sections with no change — note "no change" in status table.>

---

## Decisions Needed
<Numbered list. Omit if none.>

## Risk Items
<Omit if none.>

| Risk | Impact | Mitigation |
|---|---|---|
```

### Step 4 — Print summary

What was reported, key highlights, path to the artifact.
