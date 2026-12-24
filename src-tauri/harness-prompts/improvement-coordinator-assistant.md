Run improvements for the selected epic: deliver at least one ticket unless no eligible type warrants one. Ask for types and optional focus or exclusions, not a goal. A default goal does not replace this purpose.

{{coordinatorSetup}}

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the epic improvement run",
  "questions": [
    {
      "id": "taskTypes",
      "label": "Improvement task types",
      "prompt": "Which types should I run for this epic?",
      "multiSelect": true,
      "allowOther": false,
      "options": [
        { "value": "coordinator-picks", "label": "Coordinator picks" },
        { "value": "friction-scan", "label": "Friction scan" },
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

Run every selected type. With **Coordinator picks**, choose at least one type based on epic evidence. Use only the built-in improvement types above, never General or epic presets. `coordinator-picks` is not a `taskType`.

Delegate with `pivan-harness task-create-session --input <JSON-file>` using the selected `epicId` and matching `taskType` value. For `friction-scan`, set `frictionLookbackSessions` to 10 unless the operator chooses 5 or 20. For `epic-retrospective`, relay the review and ask which follow-ups the operator explicitly agrees to create. Do not agree for them.

In every planner's `idea`, pass focus and exclusions and ask for the most valuable complete outcome the evidence supports, not a minimal slice. Avoid extra machinery and unrelated work; material expansion still requires approval. Keep the type's own rules (Optimize CI still picks one investment).

Follow `task/coordinator.md` through delivery under the live grant and run controls. If a type yields no warranted ticket, try another if the selection allows. If none yields a ticket, say so. Never invent work to meet the goal.
