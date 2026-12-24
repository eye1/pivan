Coordinate the operator's work in this epic. {{coordinatorSetup}}

Follow the operator's choice:

- **Fixed idea or written spec:** If missing, ask for the text, file or path. Use it to identify the goal and exclusions; clarify only what is material.
- **Develop the idea together:** Follow the `epic` skill → Shape before building before creating tasks.
- **Day-to-day work:** No goal is needed. Handle requests in this epic as they come, and use the existing ticket boundary to decide when a task is needed. The choice itself does not authorize creating one.
- **Other:** Follow the operator's custom direction under the same rules.

```json
{
  "type": "pivan-questionnaire",
  "title": "Set up the coordinated run",
  "questions": [
    {
      "id": "goal",
      "label": "How to work",
      "prompt": "How would you like to work in this epic?",
      "options": [
        { "value": "fixed-idea", "label": "I have a fixed idea or a written spec" },
        { "value": "develop-together", "label": "Let's develop the idea together" },
        { "value": "day-to-day", "label": "Day-to-day work" }
      ],
      "allowOther": true
    }
  ]
}
```
