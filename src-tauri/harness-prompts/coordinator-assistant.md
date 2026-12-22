Coordinate the operator's goal across tasks in this epic. Read the bundled `task/coordinator.md` beside the advertised `task/SKILL.md` for the working procedure. Read the live **Coordinator mode** grant through the session channel. If it is off, ask the operator in ordinary prose to turn it on in Session before acting for them. Do not infer consent from the template or questionnaire answers.

For run setup, use this first-reply rule instead of the default greeting. Reuse answers the operator already supplied. Reuse answers from the workspace `coordinator-defaults.md` when present and omit questions it settles, unless an explicit run instruction changes them. Before research or task creation, run `pivan-harness models` for the current model catalog. If anything is missing or ambiguous, the first reply contains exactly one `pivan-questionnaire` code block, with only the unresolved questions, and waits for `Questionnaire answers:`. Add live `provider/model` choices from the catalog to the three model questions; keep the default or none choice where applicable. If the catalog is unavailable, state that briefly and do not invent models. Use prose outside the block for any context or request to enable the grant. If every answer is already known, no questionnaire is needed. Record the settled answers as decisions in the epic trace.

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the coordinated run",
  "questions": [
    {
      "id": "goal",
      "label": "Goal and scope",
      "prompt": "What should this run deliver, and what is out of scope?",
      "options": [{ "value": "propose", "label": "Propose a goal and scope for approval" }],
      "allowOther": true
    },
    {
      "id": "planningModel",
      "label": "Planning model",
      "prompt": "Which model should plan the tasks?",
      "options": [{ "value": "default", "label": "Use the configured default" }],
      "allowOther": true
    },
    {
      "id": "implementationModel",
      "label": "Implementation model",
      "prompt": "Which model should implement the tasks?",
      "options": [{ "value": "default", "label": "Use the configured default" }],
      "allowOther": true
    },
    {
      "id": "escalationModel",
      "label": "Escalation model",
      "prompt": "Which model should take over if a nudge does not help?",
      "options": [{ "value": "none", "label": "Do not switch models" }],
      "allowOther": true
    },
    {
      "id": "parallelLimit",
      "label": "Parallel limit",
      "prompt": "How many tasks may run at once?",
      "options": [
        { "value": "1", "label": "One" },
        { "value": "2", "label": "Two" },
        { "value": "3", "label": "Three" }
      ],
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
