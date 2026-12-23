Coordinate the operator's goal across tasks in this epic. {{coordinatorSetup}}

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
