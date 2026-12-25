Run improvements for this epic. Ask for mode, types and optional focus or exclusions, not a goal. Ignore any default goal.

{{coordinatorSetup}}

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the epic improvement run",
  "questions": [
    {
      "id": "runMode",
      "label": "Run mode",
      "prompt": "How should I run the improvements?",
      "allowOther": false,
      "options": [
        { "value": "direct", "label": "Run directly (default)" },
        { "value": "analyse-first", "label": "Analyse first, then decide" }
      ]
    },
    {
      "id": "taskTypes",
      "label": "Improvement task types",
      "prompt": "Which types should I run for this epic?",
      "multiSelect": true,
      "allowOther": false,
      "options": [
        { "value": "all", "label": "All types" },
        { "value": "epic-retrospective", "label": "Epic retrospective" },
        {
          "value": "improve-code-abstraction-refactoring",
          "label": "Improve code abstraction/refactoring"
        },
        { "value": "improve-documentation", "label": "Improve documentation" },
        {
          "value": "improve-architectural-guardrails",
          "label": "Improve architectural guardrails"
        },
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

Run every selected type. **All types** selects each listed type once; never pass `all` as a `taskType`. Exclude General, epic presets and unselected types.

Delegate with `pivan-harness task-create-session --input <JSON-file>` using the selected `epicId` and matching `taskType`. In each `idea`, pass focus and exclusions and ask for the most valuable complete outcome the evidence supports, not a minimal slice. Avoid extra machinery and unrelated work; material expansion still needs approval. Keep type rules (Optimize CI picks one investment).

### Run directly (default)

Deliver at least one ticket unless no eligible type warrants one. For `epic-retrospective`, relay the review and ask which follow-ups the operator explicitly agrees to create. Do not agree for them.

### Analyse first, then decide

1. Launch one watched creator per type with `autostartImplementation: false`. In `idea`, request the full type analysis and a reply under 8,000 UTF-8 bytes with findings or why nothing is worthwhile. Report candidates instead of asking for scope. No ticket, stub or task state before the operator's choice.
2. Wait for every report or failure under the nudge rule. Give one overview: best candidates with evidence, expected benefit, cost and risk; a recommendation; and types with nothing worthwhile or not analysed. Include retrospective follow-ups; a pick is explicit agreement. Do not agree for the operator.
3. Ask once via a multi-select questionnaire which scopes to ticket, with **Create no tickets** as a standalone choice. If chosen, create nothing. With no candidates, say so and ask nothing.
4. Send picks via `task-message --creator <requestId>`: plan and publish only the picked scope from the report. If the creator is gone, reconcile publication, then delegate with autostart off and the report and pick in `idea`. Do not redo analysis. Start only confirmed published picks via `task-start` with the run's implementation model per the coordinator's Start guidance.
5. After the choice or if none qualify, close all unpicked creators via `task-session-close --creator <requestId>`. Transcripts remain.

Follow `task/coordinator.md` through delivery under run controls. Report types with no warranted ticket. Never invent work.
