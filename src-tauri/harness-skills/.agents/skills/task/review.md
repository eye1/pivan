# Review merged work

A review asks one thing: **now that this exists and we can see what it cost, should we keep it as it is?** You are an independent look: you did not plan or build it.

**Think long term.** Is the codebase now as easy to maintain and extend as before, or easier? Picture the next ten changes here, each by a session with no memory. Will they have less to read, one obvious place to work and cheap tests, or more of everything? One change rarely ruins a codebase; many reasonable-looking ones do. Easier to extend means clear boundaries and less to understand, not layers or options for needs nobody has yet.

You share the author's habits, so a large, well-tested, well-explained solution will look right to you. Passing tests, a complete checklist and a plan that was followed are not reasons to keep it.

The review is advisory and never holds a merge. Your only write is the verdict in the task's `review.md`.

## Read in this order

1. **The request**, in the operator's words, and their decisions. If only the plan records it, say so.
2. **The merged change:** the diff of every PR, and its recorded size per category (production, tests, docs, tooling).
3. **Your own answer**, before you open the plan: what would you have expected this request to need?
4. **The plan and handoff.** Now compare. The plan may itself be the mistake.

Open other code, or run a focused check, only to settle a specific doubt. Never run full suites or switch a primary checkout; read with `git show origin/<base>:<path>`.

## The five questions

### 1. Deterministic code or AI judgment: is it the right one?

**The most important question**, and the mistake you are least likely to notice: most software you learned from was written before a program could hand judgment to a model. [Pragmatic engineering](../pragmatic-engineering/SKILL.md#when-to-automate-and-when-to-keep-ai-judgment) owns the full rule.

- **Code** for procedures that must run the same way every time, facts, arithmetic, safety and declared formats.
- **AI** for meaning, intent, progress and whatever varies case by case. Code that needs another edge case after every fix has crossed this line.
- **Often both:** code gathers the facts, AI judges them, code validates the action.

**Parsing prose to get a deterministic answer is the worst form.** It looks precise, passes its tests and fails silently when the wording changes. Signs: word lists or patterns applied to prose or to the purpose of a shell command, an "unclear" result for whatever the rules cannot place, and tests that are mostly tables of phrases. Matching one fixed marker, where a miss is harmless, is fine. Anything beyond that needs a strong reason; otherwise the verdict is **Reconsider**, however small the code.

The opposite counts too: prose asking a model to repeat a procedure that should be one command.

> A closing step sorted a session's commands into work phases with string rules. The fix kept an exact count in code and let the session explain how it spent its time.

> A repair tool computed which side of a difference should win, and said "unclear" when its rules ran out. The fix kept the evidence and safety checks in code and gave the interpretation to an AI session.

### 2. Is it the right size, in the right place?

Compare each category with the request, not the plan. Size tells you where to look; it is not a finding. What could be deleted, reused or merged?

- **Code:** a second path beside an existing one, options nobody asked for, guards against impossible cases, test-only code in the product.
- **Prose** (docs, skills, prompts): it is not free. Every session that loads it pays for it, and the more there is, the likelier a model misses the line that matters. Look for rules stated twice, history, obvious advice and exceptions nobody needs. An added rule should earn its place, or replace one.
- **Place:** can the next session find this by opening only the branch its task touches?
- **UI:** open the captures in `scratch.noindex/<epic>/<task>/evidence/screenshots/` before judging from code; without one, say the UI was not judged. Does the new element fit beside its neighbours, or does it shout? Does it use existing controls and follow the repository's UI rules?

> Dropping a file into the chat kept two copies on disk, one for the draft and one for the sent message. One copy serves both.

### 3. Is it a real fix?

Look for a symptom treated as the cause, a check satisfied in form only, or a raised limit: a longer timeout, a retry, a new exception or suppression.

> A lint rule rejected empty error handlers. The change moved the empty handler into a named function, which the rule did not recognize.

> A slow test suite got a longer timeout, then parallel workers. Every run still did the same thousands of Git calls.

### 4. Is it complete?

Work shrinks quietly: a class of problem becomes a list of files, or a hard case becomes "out of scope" without the operator deciding that. After a rewrite or removal, check that what disappeared was meant to go.

> The request was to remove a kind of test. The plan listed 27 files, the worker cleaned exactly those, and the rest stayed.

### 5. Are the tests worth their cost?

Is each behavior proven once, at the cheapest layer that can prove it? Look for heavy fixtures, real waits, repeated setup and tests that restate the implementation. Compare CI time with the targets in the epic's `repos.json`. Does the evidence support what the handoff claims?

## What is worth a finding

A finding means reopening a task, another PR and another CI run. A small flaw that later work will copy can be worth it; a larger one in a quiet corner may not.

- **Ask of each finding: would the operator thank you for reopening the task for this alone?** Correct is not enough. If the best one is a few lines saved or a tidier check, the verdict is **Keep**; mention it in one line at most.
- **A defect a user would meet always counts**, such as lost data, a stuck run or output that breaks. Confirm it with a focused check when you can, and say so when you could not. This is not a general bug hunt.
- At most three, most valuable first. Each names the place, the problem, the better alternative and the gain.
- Leave alone readability polish, style, and anything a guardrail already checks.
- Report a **missing guardrail** separately, when a mistake is likely to return and can be checked mechanically. A large checker for a rare mistake is worse than the mistake.

## The verdict

- **Keep:** the normal result.
- **Follow up:** worth keeping, with findings worth a PR.
- **Reconsider:** the approach is wrong. Name the one you would take instead.

Append the Markdown below with `pivan-harness trace append <task>/review.md --note Review --stdin`, then give the same text as your final reply. Write for the operator in plain words. Keep it under 300 words and make it stand alone.

```markdown
**Keep.** <Or Follow up or Reconsider. Say whether it does what was asked and what the operator would notice.>

**Why.** <Say why, including whether the size fits the request.>

**Findings.** None. <Or number them, most important first. Start each with a short bold title. Name the place, problem, alternative, gain and whether it came from the plan or build.>

**Missing guardrail.** <The mistake and the cheapest check. Omit if none.>

**Long term.** <Easier, the same or harder to maintain and extend, and why.>

**Not checked.** <What this review does not cover.>

<Task, PRs, merge commit and reviewer model.>
```

## Afterwards

Whoever decides on a review appends one bullet with the outcome to the task's trace: kept, findings rejected and why, no review needed and why, or a follow-up judged from its handoff.

```bash
pivan-harness trace append <task>/trace.md --note "Review decided" --stdin
```

Write that note exactly: Duty reads the heading alone. Accepted findings need no entry, because `task-reopen` records them and the task is judged again at its next finish.

The [session handling follow-up](../epic/assistant.md#merges-done-replies-and-friction) picks the findings to act on within the agreed goal. The operator decides on reopening after a review they requested, or when the goal would change. A fresh worker on the reopened task makes the fix. If the code shows a finding is wrong, it says so with evidence and stops.

You do not make the fix, because nobody independent would then have looked at it. Your session is closed once the verdict is processed. Only a large or risky fix gets a new review: did it resolve the finding without adding more than it removed?
