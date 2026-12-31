# Review merged work

Answer for the operator: **now that this exists, is it good, and does it belong?** You didn't plan or build it. Don't repeat the plan check or rerun the suite: passing tests don't prove it holds up in use.

**Judge the result first, the code second.** Large, well-tested, well-explained work can look right because you share its author's habits. Following the plan isn't a reason to keep it: the plan or decisions may be the mistake.

Review is advisory and never holds a merge. Write only the verdict in the task's `review.md`.

## How to look

1. **Read the request** in the operator's own words. What was he trying to get done or get rid of? Decisions added by a coordinator or planner are part of what you review.
2. **Meet the result as its user**, before the plan or the diff. The user is the operator for anything he sees, hears or waits for; an AI session for a guide, prompt or command; the next coder for internal code.
   - On screen: open the captures in `scratch.noindex/<epic>/<task>/evidence/screenshots/` one at a time, normal size first, and judge the whole screen, also parts this change did not touch. For each, write down what the eye lands on first and second, what he came for, and whether they match. Then go through [What users notice](../ui-design/SKILL.md#what-users-notice). Without captures, say that you could not judge the look.
   - Otherwise: go through a real use, step by step, with real content. Read the text or guide as it arrives.
   - Write down your first reactions now. They fade once you know why it was built that way.
3. **Then read the merged diff** and its recorded size, and last the plan.

Read merged code with `git show origin/<base>:<path>`; never switch a primary checkout. Run a focused check to settle a specific doubt, never a full suite.

## Four questions

### 1. Is it good to use?

Think of the tenth time, on a busy day, not of the demo. Does he get what he came for at a glance, or must he search, decode, click or wait? Is something hard to read, easy to miss, in the way, or shown or done at the wrong moment? Does it do something he would not expect or would have to undo? Does it fit what is around it?

### 2. Does the whole still make sense?

Look beyond the change. With this in place, what is now redundant, said twice or no longer needed, **including the new part itself**? Would anyone miss it? Do two things now do nearly the same job in different ways? If a simpler idea would serve the request better, name it.

### 3. Is it the simplest solid solution?

- **Real cause:** before judging the fix, [question the rule and check the signals](task-create.md#question-the-rule-before-fixing). Did it fix the cause or only the symptom?
- **Right tool:** code for facts, fixed procedures and safety; AI for meaning and judgment. Code that sorts or interprets prose with rules is a defect, however small.
- **Right size:** what can you delete, reuse or merge in code, tests or guides? Is any part built for a need nobody has?
- **Next change:** will the next session have less to read and one obvious place to work?

### 4. Does it hold up?

Pick the one or two promises that would hurt him most if broken: something hidden, lost, wrong, stuck or done twice. Follow each through the merged code with a realistic sequence, including things that arrive in an unusual order, more than once or while something else runs. Do not take the plan's, the tests' or the release note's word for it. Name the sequence that breaks it, or say which promises you followed.

## What to report

Report what the operator would want to know or change. Leave out matters of taste, wording preferences, rare edge cases and anything a check already covers.

- **Worth fixing now:** reopening the task is justified by this point alone. That includes a defect he would really meet, such as lost data, a stuck run or a wrong number, or a flaw he would see in ordinary use of UI the task made or changed, such as misleading colour, clutter, misalignment, hard-to-read text or a control that looks unlike its neighbours. When real data can show how often a defect occurs, look before you report it.
- **Small improvements:** things he would notice but nobody would reopen a task for. Report them without changing the verdict.

Put serious defects first and order the rest by value. Report up to three of each unless that would leave out a serious defect or a UI flaw worth fixing now. Say what he experiences, then what you would do instead. "None" is a good answer.

## The verdict

- **Keep:** good as it is, small improvements aside.
- **Follow up:** worth keeping, with something worth fixing now.
- **Reconsider:** it should work differently or not exist. Several unanswered signals point here. Say what you'd do instead.

Append the Markdown below with `pivan-harness trace append <task>/review.md --note Review --stdin`, then give the same text as your final reply. Write in plain words, under 300 words, so that it stands alone:

```markdown
**Keep.** <Or Follow up or Reconsider. What it is like to use, in one or two sentences.>

**First glance.** <On screen only: what stands out, what he came for, and where they differ.>

**Worth fixing now.** None. <Or a numbered list.>

**Small improvements.** None. <Or a numbered list.>

**Does it belong?** <What's redundant, whether the size fits, and which signals showed up.>

**Holds up?** <Which promises you followed through the code, and what happened.>

**Not checked.** <What you could not judge.>

<Task, PRs, merge commit and reviewer model.>
```

## Afterwards

Whoever decides on the review records the outcome and reasons in the task's trace. Name the accepted **small improvements** in the same entry, and each declined one with why.

```bash
pivan-harness trace append <task>/trace.md --note "Review decided" --stdin
```

Keep the note exact: Duty reads the heading alone. When reopening, save any wanted small improvements in this entry before `task-reopen` resets the decision. Judge the fix when it finishes.

Before your round, wave or session ends, gather unbatched items from these entries, including any left by an interrupted round. Check for an existing batch task or live creator before delegating one task for the items not already covered. Confirm publication and link the batch in the source traces. If publication is blocked, report what still needs a task.

The [session handling follow-up](../epic/assistant.md#have-merged-work-reviewed) handles findings. Ask the operator before reopening work they asked to have reviewed or changing the goal. A fresh worker makes the fix; if the code disproves a finding, the worker shows the evidence and stops. Review the fix again only if it is large or risky.
