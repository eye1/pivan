---
task: T2072
category: Changed
release_note_required: true
---

- T2072 — Questionnaire questions and option descriptions can link the files to review, so a mockup opens from the questionnaire without a follow-up question. Clicking a link does not select an option or send answers.
  - Technical: `QuestionnaireToolWidget` renders prompts and option descriptions through the exported `renderInlineMarkdown` with the session link handler and file-reference resolver, threaded from `ActivityFeed` through the questionnaire entries; option labels stay plain. `questionnaire-clarification.md` gains one sentence about linking files.
  - Risk/Migration: none. Older prompts containing `[text](target)` now show links.
