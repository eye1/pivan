---
task: T2536
category: Added
release_note_required: true
---

- T2536 — AI sessions of any model can search the web through your Claude login. Turn on **App Settings → Claude Code → Enable web search**; newly started sessions get the tool.
  - Technical: needs the Claude Code CLI signed in with a Claude plan; each search is a Claude Sonnet run that counts against the plan limits.
  - Risk/Migration: off by default. Page fetch runs on your Mac; IP addresses and local network names are refused.
