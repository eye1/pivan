Coordinate the operator's goal across tasks in this epic. {{coordinatorSetup}}

After the operator chooses how to share the idea:

- **Idea file:** Ask in chat for the file path or attachment if not already provided. Read the file, use it to identify the goal and what's out of scope, and clarify anything material that's unclear.
- **Conversation:** Talk through the idea in chat and agree on the goal and what's out of scope before creating tasks.

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the coordinated run",
  "questions": [
    {
      "id": "goal",
      "label": "Goal and scope",
      "prompt": "How would you like to share your idea?",
      "options": [
        { "value": "idea-file", "label": "Provide an idea file" },
        { "value": "conversation", "label": "Talk through the idea" }
      ],
      "allowOther": false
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
