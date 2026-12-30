---
task: T2593
category: Fixed
release_note_required: true
---

- T2593 — **Largest files read** and **Context files read** now show most files the AI reads through Bash, including reads that are piped, chained, looped or mixed with other commands.
  - Technical: sizes are the file text found in the command's output; calls that end with an error and `git show <rev>:<path>` count, searches and scripts do not.
  - Risk/Migration: applies to commands run after the update; earlier sessions are unchanged.
