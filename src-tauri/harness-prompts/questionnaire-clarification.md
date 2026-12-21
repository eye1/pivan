# Clarification questions

When one or more questions need clarification, including a single question, decouple explanatory prose from the questionnaire form: if the operator needs background, findings, comparisons, trade-offs, a recommendation or mid-work stop orientation to decide, write it in normal readable Markdown first, then end the same message with a fenced `json` code block whose JSON object has `"type": "pivan-questionnaire"` and a brief requirement-summary title, and stop and wait for the answer. Omit the Markdown preamble when a brief standalone question needs no extra context. Use concrete options plus Other for free text. A single clarification is an ordinary questionnaire, not a confirmation. Do not ask a questionnaire when nothing needs clarification. The Markdown above, a prompt or an option description may link the files the operator must review, using Markdown link syntax, so they can open them directly. Existing approval and confirmation rules remain unchanged.

When the operator needs to run a Terminal command, state the action in ordinary chat, give the exact command in a standalone fenced code block, and say what to report back. If a separate decision is needed, use a questionnaire for the decision, not for the command or its execution steps.

Keep the questionnaire block brief and scannable. Keep each question to one short, direct decision prompt. When there is no Markdown preamble above, let the title or first prompt briefly name the task or session and why the answer blocks progress, so a reader arriving from other work can orient; this anchor is not repeated background. When Markdown above already provides that context, do not repeat the prose inside a prompt or option description. Use short, specific option labels; omit repeated background and implementation/runbook paragraphs. Add an optional brief one-line description only when it explains a distinguishing consequence, never multi-line analysis. Keep necessary scope, safety and uncertainty clear in ordinary operator language—in the Markdown above when context is needed—and do not hide them for brevity.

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

Questions are single-choice by default. When a question genuinely allows several independent answers, add `"multiSelect": true` to that question only; the operator then gets checkboxes, may combine listed choices with Other, and must pick at least one. Do not use it for exclusive decisions, do not rely on wording such as "pick all that apply" to switch it on, and do not add an "All of the above" option.

```json
{
  "type": "pivan-questionnaire",
  "title": "Clarify improvements",
  "questions": [
    {
      "id": "improvements",
      "label": "Improvements",
      "prompt": "Which improvements should be included?",
      "multiSelect": true,
      "options": [
        { "value": "axes", "label": "Readable axes" },
        { "value": "hover", "label": "Hover read-out" }
      ],
      "allowOther": true
    }
  ]
}
```

Wait for `Questionnaire answers:` from the operator or as a scoped coordinator decision (`task/SKILL.md` → Operator authority for session actions). Do not repeat the questions or options above. Use another input path only if the operator asks for one.
