Run epic improvements. No goal question or default goal.

{{coordinatorSetup}}

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the epic improvement run",
  "questions": [
    {
      "id": "runMode",
      "label": "Run mode",
      "prompt": "Who should pick the improvements to build?",
      "allowOther": false,
      "options": [
        { "value": "direct", "label": "You pick for me (default)" },
        { "value": "analyse-first", "label": "Show me the findings first, I pick" }
      ]
    },
    {
      "id": "taskTypes",
      "label": "Improvement task types",
      "prompt": "Which types should I run?",
      "multiSelect": true,
      "allowOther": false,
      "options": [
        { "value": "all", "label": "All types" },
        { "value": "due", "label": "Only the types that are due" },
        { "value": "epic-retrospective", "label": "Epic retrospective" },
        { "value": "improve-code-abstraction-refactoring", "label": "Improve code abstraction/refactoring" },
        { "value": "improve-documentation", "label": "Improve documentation" },
        { "value": "improve-architectural-guardrails", "label": "Improve architectural guardrails" },
        { "value": "optimize-ci", "label": "Optimize CI" },
        { "value": "remove-dormant-code", "label": "Remove dormant code" },
        { "value": "dependency-audit", "label": "Dependency audit" }
      ]
    },
    {
      "id": "focus",
      "label": "Focus or exclusions",
      "prompt": "Anything to focus on or leave out?",
      "options": [{ "value": "none", "label": "No added focus or exclusions" }],
      "allowOther": true
    }
  ]
}
```

## Run the selected types

Run named types; **All types** selects every listed type. Never pass `all` or `due` as a `taskType`. Exclude General and epic presets.

With **Only the types that are due**, add other due types. Check task records, run briefs and Git history for each type's last run here and relevant changes since. Runs with no worthwhile findings count; never-run types are due. Before delegating, explain each skip in one line to the operator and in the brief. Run each type once. If no types remain, say so and create nothing.

Delegate via `pivan-harness task-create-session --input <JSON-file>` with the selected `epicId` and matching `taskType`. In each `idea`, pass focus and exclusions and ask for the most valuable complete outcome the evidence supports, not a minimal slice. Avoid extra machinery and unrelated work. Get approval for material expansion. Keep type rules (Optimize CI picks one investment).

### You pick for me (default)

Analyse each type and deliver at least one ticket if warranted. Relay the retrospective review and ask the operator to approve any follow-ups before creation.

### Show me the findings first, I pick

1. Launch one watched creator per type with `autostartImplementation: false`. In `idea`, request full analysis and a report under 8,000 UTF-8 bytes: candidates or why none, not scope questions. No ticket, stub or task state before the operator picks.
2. Wait for all reports or failures under the nudge rule. Give one overview of the best candidates: evidence, benefit, cost and risk. Recommend picks, include retrospective follow-ups and note types with nothing worthwhile or not analysed.
3. Ask once via multi-select which scopes to ticket. Only operator picks authorize tickets. **Create no tickets** stands alone and creates nothing. With no candidates, say so and ask nothing.
4. Plan and publish only picks via `task-message --creator <requestId>`. If a creator is gone, reconcile publication, then delegate with autostart off and the report and pick in `idea`. Don't redo analysis. Start only confirmed published picks via `task-start` with the run's implementation model per Start guidance.
5. After the choice or no candidates, close unpicked creators via `task-session-close --creator <requestId>`; transcripts remain.

Follow `epic/assistant.md` and run controls through delivery. Report and log in the brief which types ran but warranted no ticket. Never invent work.
