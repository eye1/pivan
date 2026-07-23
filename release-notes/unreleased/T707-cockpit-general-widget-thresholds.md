---
task: T707
pr: pending
category: Changed
release_note_required: true
---
# Cockpit General widget thresholds

The Cockpit General tab now applies fixed thresholds to its largest/longest diagnostic widgets so only meaningful outliers qualify:

- **Longest lasting tool calls**: only tool calls lasting 5s or longer are shown.
- **Largest tool results**: only non-read tool results 2 KiB or larger with exact result-size data are shown.
- **Largest files read**: only files with 2 KiB or more of aggregate exact read bytes are shown.

Counts, totals, and top-10 labels describe qualifying rows only. When completed activity exists but all entries fall below threshold, each widget shows a clear threshold hint instead of implying no activity exists. `Skills & commands read` and `Failed tool calls` behavior is unchanged.
