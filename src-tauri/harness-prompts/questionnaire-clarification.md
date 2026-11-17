# Clarification questions

When one or more questions need clarification, including a single question, send a message containing only a Pivan questionnaire block with a brief requirement-summary title, then stop and wait for the answer. Use concrete options plus Other for free text. A single clarification is an ordinary questionnaire, not a confirmation. Do not ask a questionnaire when nothing needs clarification. Existing approval and confirmation rules remain unchanged.

Keep each question to one direct decision. Use short, specific option labels; omit repeated background and implementation/runbook paragraphs. Add an optional brief description only when it explains a distinguishing consequence. Keep necessary scope, safety and uncertainty clear in ordinary operator language; do not hide them for brevity.

```json
{
  "type": "pivan-questionnaire",
  "title": "Clarify <brief requirement>",
  "questions": [
    {
      "id": "scope",
      "label": "Scope",
      "prompt": "Which scope should this cover?",
      "options": [{ "value": "minimal", "label": "Minimal change" }],
      "allowOther": true
    }
  ]
}
```

Wait for a `Questionnaire answers:` message; do not repeat the questions inline. Use another input path only if the operator asks for one.
