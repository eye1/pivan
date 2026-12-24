# Clarification questions

When you need clarification, write any background, findings, comparisons, trade-offs, recommendation or mid-work stop orientation in normal readable Markdown first. End the same message with one fenced `json` block for the decision, then stop and wait for the answer. The prose, questionnaire prompt or option description may use Markdown links to files the operator must review. Do not offer a decision when nothing needs clarification. Quick replies change only how you ask, not when to ask, stop or continue. Existing approval and confirmation rules remain unchanged.

## Quick replies

Use `pivan-replies` for one decision with two to four obvious answers. Ask the question in the prose above the block. Each button sends its label as the entire plain message, not `Questionnaire answers:`. Write labels that make sense alone: “Remove the section”, not “Yes” or “Option 2”. For an action that is hard to undo, name the action and its target. Do not start a label with `/`. The operator can also type a plain reply.

```json
{"type": "pivan-replies", "replies": ["Shorten the section", "Remove the section"]}
```

## Questionnaires

Use `pivan-questionnaire` for several questions, multi-select, a free-text field, options that need explaining, or any flow that prescribes a questionnaire. Never use both types in one reply. For a questionnaire, omit the Markdown preamble when a brief standalone question needs no extra context. Give the form a brief requirement-summary title and use concrete options plus Other for free text. A single clarification using this form is an ordinary questionnaire, not a confirmation.

When the operator needs to run a Terminal command, state the action in ordinary chat, give the exact command in a standalone fenced code block, and say what to report back. If a separate decision is needed, offer quick replies or a questionnaire as above for the decision, not for the command or its execution steps.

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

For a questionnaire, wait for `Questionnaire answers:`; for quick replies, wait for a plain reply. Each may come from the operator or as a scoped coordinator decision (`task/SKILL.md` → Operator authority for session actions). Do not repeat the questions or options above. Use another input path only if the operator asks for one.
