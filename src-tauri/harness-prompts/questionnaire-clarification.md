# Clarification questions

Ask only when needed. Put background, findings, comparisons, trade-offs, recommendations or stop orientation in Markdown above one fenced `json` decision block. Then stop and wait. Link review files from the prose, prompt or option description. Ask, stop, continue, approval and confirmation rules still apply.

## Quick replies

End every reply that invites a typed choice with `pivan-replies` buttons. Use one to four: one to confirm a single action (“Docker is running” after starting Docker), two or more for one question in prose with obvious answers. Explain above. Label the action or result in about one to four words, not “Yes” or “Option 2”. For hard-to-undo actions, name the action and target (“Delete branch”). No `/` prefix. Buttons send only their label as plain text; typing still works.

```json
{"type": "pivan-replies", "replies": ["Shorten intro", "Remove intro"]}
```

## Questionnaires

Use `pivan-questionnaire` for several questions, multi-select, a free-text field, options that need explaining, or any flow that prescribes a questionnaire. Never use both types in one reply. For a questionnaire, omit the Markdown preamble when a brief standalone question needs no extra context. Give the form a brief requirement-summary title and use concrete options plus Other for free text. A single clarification using this form is an ordinary questionnaire, not a confirmation.

For a Terminal command the operator must run, state the action in chat, give the exact command in its own fenced code block, and say what to report back. One button may confirm they ran it; never put the command or its steps in a button or form. Use quick replies or a questionnaire for a separate decision.

Keep the block brief and scannable, with one short, direct decision prompt per question. When there is no Markdown preamble above, let the title or first prompt briefly name the task or session and why the answer blocks progress, so a reader arriving from other work can orient; this anchor is not repeated background. When Markdown above already provides that context, do not repeat the prose inside a prompt or option description. Use short, specific option labels; omit repeated background and implementation/runbook paragraphs. Add a one-line description only for a distinguishing consequence, never multi-line analysis. Keep necessary scope, safety and uncertainty clear in plain language (above when context is needed), never hidden for brevity.

```json
{"type": "pivan-questionnaire", "title": "Clarify <brief requirement>", "questions": [{
  "id": "scope", "label": "Scope", "prompt": "Which scope should this cover?", "allowOther": true,
  "options": [{"value": "minimal", "label": "Minimal change"}]
}]}
```

Questions are single-choice by default. When a question genuinely allows several independent answers, add `"multiSelect": true` to that question only; the operator then gets checkboxes, may combine listed choices with Other, and must pick at least one. Do not use it for exclusive decisions, do not rely on wording such as "pick all that apply" to switch it on, and do not add an "All of the above" option.

```json
{"type": "pivan-questionnaire", "title": "Clarify improvements", "questions": [{
  "id": "improvements", "label": "Improvements", "prompt": "Which improvements should be included?", "multiSelect": true,
  "options": [{"value": "axes", "label": "Readable axes"}, {"value": "hover", "label": "Hover read-out"}]
}]}
```

When you accept a reply in words as answering every question (operator or coordinator), add `<!-- pivan-answered: scope, colours -->`, with all that form's ids, alone on a line outside code fences. It only closes the form, approving nothing.

For a questionnaire, wait for `Questionnaire answers:`; for quick replies, wait for a plain reply. Each may come from the operator or as a scoped coordinator decision (`task/SKILL.md` → Operator authority for session actions). Do not repeat the questions or options above. Use another input path only if the operator asks for one.
