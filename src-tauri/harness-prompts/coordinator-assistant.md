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
    }
  ]
}
```
