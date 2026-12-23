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
    },
    {
      "id": "planningModel", "label": "Planning model", "prompt": "Which model should plan the tasks?",
      "options": [{ "value": "default", "label": "Use the configured default" }],
      "allowOther": true
    },
    {
      "id": "implementationModel", "label": "Implementation model", "prompt": "Which model should implement the tasks?",
      "options": [{ "value": "default", "label": "Use the configured default" }],
      "allowOther": true
    },
    {
      "id": "escalationModel", "label": "Escalation model", "prompt": "Which model should take over if a nudge does not help?",
      "options": [{ "value": "none", "label": "Do not switch models" }],
      "allowOther": true
    },
    {
      "id": "friction",
      "label": "Friction handling",
      "prompt": "How should I handle useful improvement findings?",
      "options": [
        { "value": "autostart", "label": "Create tasks with autostart" },
        { "value": "approval", "label": "Propose tasks for approval" },
        { "value": "wrench", "label": "Leave them to the Friction wrench" }
      ],
      "allowOther": true
    },
    {
      "id": "stopConditions",
      "label": "Extra stop conditions",
      "prompt": "What else should stop work for your decision?",
      "options": [{ "value": "none", "label": "No extra conditions" }],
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
