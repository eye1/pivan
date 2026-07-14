# Research Library

Maintain the workspace-level HTML research library in `research/`. This command scans known report output locations, recommends which new reports to keep or ignore, asks the operator for decisions, then copies accepted reports into themed folders and regenerates HTML indexes.

## Usage

```
/rh-research
/rh-research scan
/rh-research add <file-or-url>
/rh-research rescan recent
```

Default behavior is `scan`.

---

## Library contract

Canonical library root:

```
research/
```

Library contents:

- HTML artifacts grouped into coarse theme folders
- `research/index.html`
- each theme folder has `index.html`
- `research/recent-html-scan.md` is allowed as the only Markdown maintenance artifact

Do **not** create Markdown sidecars or Markdown theme indexes. The operator explicitly does not want Markdown files in the research structure except `recent-html-scan.md`.

Never modify source report files under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/ai-mvps/custom-pipeline-factory/**/output/runs/`; only copy into `research/`.

---

## Known report locations

Scan these roots when looking for Custom Pipeline Factory reports:

```
${PIVAN_REPOSITORIES_ROOT}/ai-mvps/custom-pipeline-factory/src-tauri/output/runs/
${PIVAN_REPOSITORIES_ROOT}/ai-mvps/custom-pipeline-factory/output/runs/
```

Candidate pattern:

```
run-*/**/*.html
```

Prefer saved report paths over preview artifacts when both exist:

- `research/*deep-dive-report.html`
- `trend-research/*deep-dive-report.html`
- `research/*advanced-research-brief.html`

Down-rank or ignore:

- `artifacts/*preview*.html` if a same-run saved report exists
- trivia result HTML
- onboarding/company profile HTML unless explicitly requested
- exact duplicates or near-duplicates already stored in `research/`
- superseded reports on the same topic when a newer corrected run exists

---

## Workflow

### Step 1 — Scan candidates

Use `find`/`python` to enumerate recent HTML files from the known roots. For each candidate, extract:

- run id from path (`run-...`)
- path
- file size
- `<title>`
- first `<h1>`
- containing folder (`research`, `trend-research`, `artifacts`, etc.)

Also scan existing stored artifacts:

```
research/*/*.html
```

Compare candidates to stored artifacts by:

- exact run id
- exact title
- normalized slug similarity
- file size equality
- same run saved report vs preview duplicate

### Step 2 — Recommend keep/review with low-noise defaults

Default scan output is **actionable-only**. The operator is scanning to find new reports worth adding now, not to re-review the whole historical corpus.

Produce a concise candidate table before copying anything, but include only:

- `keep` — likely valuable new research/reference artifact
- `review` — unclear value, overlapping topic, or possible supersession
- `ignore` only when it is a new candidate whose exclusion needs operator context

Silently classify and count non-actionable files instead of listing them as rows:

- already stored artifacts
- preview duplicates of saved reports
- trivia/onboarding/non-research generated artifacts
- older duplicates or clearly superseded reports
- exact duplicates or historical items already documented as skipped

After the table, include a one-line summary such as:

```
Skipped silently: 8 already stored, 19 previews, 10 trivia/onboarding, 4 superseded duplicates.
```

If there are no actionable candidates, say so directly and show only the skip-count summary. Do not print a long ignore table unless the operator explicitly asks for verbose details.

Columns for the actionable table:

| #   | Recommendation | Theme | Proposed filename | Title | Run | Reason | Source |
| --- | -------------- | ----- | ----------------- | ----- | --- | ------ | ------ |

Reason examples:

- `new deep-dive report; no matching stored artifact`
- `possibly useful but overlaps stored DeepSeek report`
- `new report but low reference value; listed for operator context`

### Step 3 — Ask operator before changes

Ask for explicit decisions only for surfaced actionable candidates. Do not ask the operator to confirm silently skipped already-imported, preview, trivia, onboarding, duplicate, or superseded files.

Accept compact answers such as:

```
keep 1,3,6; ignore rest
```

or

```
1 yes, 2 no, 3 review, 4 yes
```

Do not add any suggested candidate until the operator approves it.

### Step 4 — Store accepted artifacts

For each accepted candidate:

1. Choose or confirm a coarse theme folder.
2. Rename the copied file to a readable slug based on title.
3. Copy only the HTML file into `research/<theme>/<slug>.html`.
4. If a file exists, do not overwrite without operator confirmation.

Theme buckets to prefer:

- `ai-agent-web-search`
- `ai-harness-workflows`
- `ide-workspaces`
- `model-intelligence`
- `product-strategy`
- `productivity-utilities`

Create a new theme only if none of these fits.

Filename rules:

- lowercase slug
- hyphen-separated
- no date/run id unless needed to disambiguate
- preserve `.html`

### Step 5 — Regenerate HTML indexes

Regenerate:

```
research/index.html
research/<theme>/index.html
research/recent-html-scan.md
```

Root `index.html` must include:

- theme cards with artifact counts
- all artifacts table: theme, artifact link, title, run, note

Theme `index.html` must include:

- back link to `../index.html`
- table of artifacts in that theme: artifact link, title, run, note

`recent-html-scan.md` must include:

- scan date
- stored artifacts
- added-in-this-scan entries if applicable
- concise skipped/not-stored summary; avoid long historical skip lists unless the operator requested verbose review

Do not generate:

- `research/INDEX.md`
- `research/<theme>/INDEX.md`
- `*.index.md` sidecars

If these old Markdown index files exist, remove them, except `recent-html-scan.md`.

### Step 6 — Verify

After updates:

1. Run `find research -maxdepth 2 -type f | sort`.
2. Confirm only `.html` files plus `recent-html-scan.md` remain.
3. Confirm `research/index.html` links to all stored artifacts.
4. Open `research/index.html` when useful.
5. Summarize what was added, ignored, and where the index is.

---

## Single-file add mode

If the user provides a `file://...` URL or absolute path with `/rh-research add`, handle that file directly:

1. Strip `file://` if present.
2. Extract title/h1/run id.
3. Propose theme and filename.
4. Ask for confirmation unless the user explicitly said to add it.
5. Copy into the library and regenerate indexes.

---

## Verbose scan mode

If the operator asks for `verbose`, `full`, `audit`, or detailed ignore reasons, include the full keep/review/ignore table with per-file reasons. Otherwise keep default scan output focused on new actionable additions.

---

## Quality heuristics

Prefer keeping reports that are:

- deep-dive research artifacts
- architecture/product strategy references
- model or AI-agent ecosystem research
- directly useful for current epics or future harness/product work

Prefer ignoring reports that are:

- generated previews of a saved report
- one-off trivia/demo output
- obsolete failed research runs
- superseded by a newer corrected artifact
- generic onboarding/company profile output

Preserve uncertainty. If a report might be useful but overlaps with existing artifacts, mark it `review` and let the operator decide.
