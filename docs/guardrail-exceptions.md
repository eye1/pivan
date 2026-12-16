# Guardrail exceptions

← [Development and testing](development-testing.md) · [CI infrastructure](ci-infrastructure.md)

## Guardrail exception report

`python3 scripts/guardrail_exceptions.py` shows, in one read-only report, every
row in the guardrail exception registries named in its `REGISTRIES` table
(harness layers, [Rust layers](backend-architecture.md#enforcement-and-validation),
[frontend decision allowances and sizes](frontend-feature-boundaries.md#decision-placement),
doc budgets, production file sizes, Python dead code, Python lint and
[Rust lint](rust-lint.md)), with a count per list. It also flags rows whose reason is missing,
generic, very short or shared by many rows, lists the oldest rows by the date
of the commit that added them, and counts inline suppressions (`eslint-disable`,
`@ts-ignore`, `@ts-expect-error`, `noqa`, `type: ignore`, `pragma: no cover` and
Rust `allow` or `expect`) by type and file. A footer names exception sources it
does not read, such as rule overrides in `eslint.config.mjs`.

```bash
python3 scripts/guardrail_exceptions.py                  # current tree
python3 scripts/guardrail_exceptions.py --since v0.5.18  # rows and suppressions added, removed or changed
python3 scripts/guardrail_exceptions.py --json --oldest 20
```

The report enforces nothing: the respective checks own each registry's rules,
and the flags are advice for review. The [locking boundary check](git-workflows.md#locking-boundary-check)
validates its own exception inventory independently of this report. It exits nonzero only when a registry, the ref
or the checkout cannot be read. A registry file or list missing at the `--since`
ref counts all its current rows as added. For a page that answers whether
exceptions are under control, use the [review page](#guardrail-exception-review-page).

## Guardrail exception review page

The review page answers one question: are guardrail exceptions under control?
The script measures; the verdict and advice need judgment, so an AI session or
a person writes them in a separate analysis file. Build it in three steps, with
both output paths outside the checkout:

```bash
python3 scripts/guardrail_exceptions.py --facts /tmp/guardrail/facts.json
python3 scripts/guardrail_exceptions.py --html /tmp/guardrail/report.html --analysis /tmp/guardrail/analysis.json
```

1. **Measure.** `--facts` writes the measurements: limits raised and lowered
   since each registry started (from Git history, linking each change), files
   over the production size cap, docs over budget, inline lint exceptions in
   production code by language with their reasons, recorded Python lint
   findings, accepted-by-design counts and the config files to review. Every
   item has an `id`, and the file has a `factsId`.
2. **Analyse.** Read the facts, the linked changes and the config files named
   in `configSources`, then write `analysis.json`:

   ```json
   {
     "schemaVersion": 1,
     "factsId": "<copied from facts>",
     "author": "<model or person>",
     "verdict": { "status": "ok|watch|act", "headline": "≤80 chars", "summary": "≤400 chars" },
     "takeaways": [{ "action": "≤80 chars", "detail": "≤300 chars", "refs": ["<fact id>"] }],
     "notes": { "<fact id>": { "status": "ok|watch|act", "text": "≤240 chars" } },
     "configRelaxations": [
       {
         "language": "TypeScript|Rust|Python",
         "source": "<file>",
         "scope": "<files affected>",
         "relaxed": "<what>",
         "why": "<reason>"
       }
     ]
   }
   ```

   Lead with the decision the reader needs: whether exceptions are growing,
   which items to fix first, and what can be ignored. Use one to seven
   takeaways, most important first, each an action with its evidence. Add
   notes only where an item needs a judgment; unmarked items need none. List
   every rule turned off, downgraded or narrowed in `configSources`, and add
   a row saying nothing is relaxed when a language has none. Facts marked
   `inactive` are annotations that suppress nothing.

3. **Render.** `--html` with `--analysis` draws the page. Without an
   analysis, or when its `factsId` no longer matches the measurements, the
   page shows a banner and the script reports it on stderr. A malformed
   analysis, an unknown fact id or a text over its limit fails with the field
   to fix.
