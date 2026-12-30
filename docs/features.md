# Pivan features

What each part of the app does, screen by screen. For a walkthrough from install to your first finished task, read the [user guide](user-guide.md) first.

## New AI Session

Opened with ⌘⇧N or from the toolbar. It starts one of four kinds of session.

| Mode                    | What it starts                                                         |
| ----------------------- | ---------------------------------------------------------------------- |
| Epic assistant          | A long-lived assistant that shapes ideas and runs one epic             |
| Create task             | An agent that clarifies one idea and writes a task                     |
| Resume existing session | A past session, with its history and its last model and thinking level |
| Plain session           | An agent with nothing attached                                         |

The dialog opens on **Epic assistant** every time. New sessions can take a model and a thinking-level override. Left unset, they use the defaults in App Settings.

### Epic assistant

- **Epic.** The one you used last, otherwise **No epic yet**.
- **No epic yet** starts Coordinator and goes straight to shaping your idea, without an opening questionnaire. It can end with tasks in an existing epic, a new epic (created only when you agree) or nothing. If it joins an epic, the same session continues as its Coordinator: it moves under the epic in the sidebar, shows the epic's trace in the Cockpit and can delegate and watch tasks.
- **Template.** Offered for an existing epic: see [epic assistant templates](epic-task-templates.md#epic-assistant-templates).
- **Friction review.** Ask an epic assistant to [review recent friction](../src-tauri/harness-skills/.agents/skills/epic/assistant.md#reviews-on-request) across sessions.

### Create task

![The New AI Session dialog in Create task mode](images/create-task-dialog.webp)

- **Epic.** An existing epic. To start a new one, use [Epic assistant](#epic-assistant).
- **Task type.** **General task (no template)**, or one of the built-in types that start from a prepared brief:

  | Type                                 | What it looks for                                         |
  | ------------------------------------ | --------------------------------------------------------- |
  | Epic retrospective                   | What worked and what to change in an existing epic        |
  | Improve code abstraction/refactoring | Bounded refactors that do not change behavior             |
  | Improve documentation                | Less documentation within size limits, easier to navigate |
  | Improve architectural guardrails     | Rules that live only in prose, turned into failing checks |
  | Optimize CI                          | One evidence-led change to make CI faster or more stable  |
  | Remove dormant code                  | Unused code, tools and CI jobs worth deleting             |
  | Dependency audit                     | A read-only dependency review and agreed upgrade tasks    |

  An epic can add its own types as Markdown files in its `task-templates` folder. See [epic task templates](epic-task-templates.md).

- **Rough idea.** Optional for built-in types and epic templates. For General task, enter an idea or paste a screenshot.
- **Screenshots.** Paste up to eight images (PNG, JPEG, GIF or WebP, 50 MiB each) into the same box. They are kept locally with the task's temporary files and are not uploaded to GitHub.
- **Planning session overrides.** Model and thinking level for the session that plans the task.
- **Looked after by.** Pick an open assistant for the epic, or leave it to Duty, which opens at once. Either follows the planning, answers the planner questions it can, keeps the others in its brief and closes the planning tab.
- **Autostart implementation.** Let the chosen assistant or Duty check the plan and start the task for you. The choice is remembered; the Create session itself only plans and publishes.

The session asks its questions before it creates anything. An [Epic retrospective](epic-task-templates.md#epic-retrospective) starts with a review and can end without a ticket.

## Kanban board

![The Kanban board with the AI Sessions sidebar](images/board-sessions.webp)

Five columns, in order:

| Column         | Holds                                                                         |
| -------------- | ----------------------------------------------------------------------------- |
| Intake         | Tasks that are written and not yet started                                    |
| Implementation | Tasks being built                                                             |
| Validation     | Tasks being checked against what was agreed                                   |
| Delivery       | Tasks getting their result to where it belongs, such as a merged pull request |
| Done           | Tasks that are accepted, closed or cancelled                                  |

**Cards** show the task, its checklist progress and the state of its session. Badges can flag **blocked**, **QA failed**, **CI failed**, **CI unavailable**, **resume available** or a **metadata warning**. A lock marks a held task. Recently closed cards can show [**Done · PR open** or **Done · PR open?**](kanban-workflows.md#recorded-pr-delivery-feedback). A neutral **friction · N** badge counts unprocessed entries, including on closed tasks, and is hidden at zero. Details shows the same badge. Each card has **Details**, and **Start task** or **Resume task** depending on its state.

**Start task** opens a confirmation dialog for model and thinking overrides, optional approvals, and **Stay in Kanban**. The dialog closes as the launch begins in the background. See [Starting a task and following it](user-guide.md#starting-a-task-and-following-it) for what happens if a launch fails.

![The Start task dialog](images/start-task-dialog.webp)

**Filters** narrow the board by epic, column, assignee and task age. The age filter defaults to the last seven days for finished tasks. Tasks with unprocessed friction pass the age filter; other filters still apply.

**Task details** opens from a card's **Details**. It shows the task brief, status, checklist progress, execution time and [session models, costs and review state](kanban-workflows.md#task-sessions). It also shows the pull request and CI state, task files, Pivan versions, the last outcome and the worktree. Under **Task files**, **Review** opens the saved verdict when the task has a nonblank review.

**Velocity** opens the Kanban analytics dashboard. Choose **Daily**, **Weekly** or **Monthly**, and use the period buttons to move through history. All four charts use the same period. Velocity shows completions by epic and median execution time across the workspace. The cost chart stacks each day's, week's or month's [session cost](kanban-workflows.md#daily-session-cost) across the workspace by **Session type** or **Model**, with the period total, a legend and each amount in the tooltip. The **Epic** picker filters both pie charts and starts at **All epics** each time you open analytics.

**Completed by type** and **Completed by area** use pie charts to show each category’s share of the selected period. Each legend lists counts and percentages for the eight most frequent categories and groups the rest under **Other**. Hover over a slice for its counts and share, or expand **Other** to see its members. Tasks without a classification count as **Unclassified**.

![Completed tasks per day by project and the 7-day rolling median execution time](images/kanban-analytics.webp)

## Cockpit

![The Pivan window: AI Sessions in the sidebar, a session in the Cockpit](images/app-window.webp)

One session and, when it has one, its task. The tabs:

| Tab        | Shows                                                                      |
| ---------- | -------------------------------------------------------------------------- |
| Session    | The conversation: what the agent said and did, and where you answer        |
| Indicators | Cost, time and context for the session                                     |
| Plan       | The approach agreed for the task                                           |
| Tech Spec  | The technical specification, when the task has one                         |
| Checklist  | The task's steps and which are ticked                                      |
| Review     | Saved reviewer verdicts, when the task has them                            |
| Trace      | A dated record of what was done and decided                                |
| Friction   | Avoidable trouble the session ran into                                     |
| Smoke      | Screenshots captured while checking the running result                     |
| Git        | How the task's branch compares with its base, file by file                 |
| Debug      | Every model message and tool call with its input and result, for diagnosis |
| Details    | The same task details as on the board                                      |

Task tabs follow the live session's assignment. See [tab availability](cockpit-projections.md#tab-rail-and-availability) for optional tabs.

The header shows the epic, task, activity, board column and checklist progress. Its leading info icon opens the Details brief without file links. Click or press Enter or Space to open it; Escape or an outside click closes it. Sessions without a task or a brief beyond the name have no icon. Checklist, Friction and Smoke show counts for ticked items, unprocessed entries and screenshots.

### Session

The feed shows messages and tool calls. Open a call to see its input, result or file diff. Use **Like message** beside Copy to [give feedback without starting a turn](session-interaction.md#like-assistant-messages).

The input box:

| Key or action   | Effect                                                    |
| --------------- | --------------------------------------------------------- |
| Enter           | Send                                                      |
| Shift+Enter     | New line                                                  |
| Escape          | Stop the running turn                                     |
| Ctrl+C          | Stop the running turn, or clear the box when nothing runs |
| Up / Down arrow | Recall earlier messages                                   |
| Paste an image  | Attach it to the message                                  |

Typing `/` offers commands:

| Command             | Effect                                               |
| ------------------- | ---------------------------------------------------- |
| `/model`            | Choose another model for this session                |
| `/compact`          | Summarise the conversation so far to free up context |
| `/new`              | Start a fresh conversation in this session           |
| `/fork`             | Branch the conversation from an earlier point        |
| `/resume`           | Switch to a past session                             |
| `/name <name>`      | Rename the session                                   |
| `/login`, `/logout` | Sign in to or out of a model provider                |
| `/settings`         | Open App Settings                                    |

The status bar shows state, model, thinking level, context use, turns, cost and elapsed time. Click the model or thinking level to change it.

Feed links open web pages in your browser and files in the editor.

Questionnaires show options, often a recommendation, and **Other** for your own answer. **Additional comments** is optional. Use **Send answers to Pi** once you answer every question.

![Three questions from a planning session, each with options and a free-text answer](images/session-questions.webp)

![A session's closing summary in the Cockpit](images/session-handoff.webp)

### Indicators

![Session totals, timing, context, and tool and file lists](images/indicators-summary.webp)

- **Totals.** Cost, calls, cache hit rate, average time to first response, compactions and replies. When shown, Nohup calls opens the latest match in AI Trace.
- **Timing.** Time spent waiting for the model, receiving output, running tools and waiting for you.
- **Context.** What fills the model’s context.
- **Lists.** Longest calls, largest results, wasted calls, largest files read and guidance files read.

Click a tool row to open AI Trace or a file to open the editor.

### Git

The **Git** tab shows how the task's branch differs from its base as a whole, file by file. Each `edit` and `write` in the Session feed also shows its own diff inline, under the tool call.

### Friction

The [friction capture rules](../src-tauri/harness-skills/.agents/skills/task/task-state.md#0-friction--learning-scan-mandatory) explain which problems and ideas sessions record. Friction shows each finding's state and outcome. Epic assistants and Duty can [open a read-only Friction session](task-successors.md#friction-launch) for findings that need a closer look.

### Tool boundary guard

A checkbox at the right of the Cockpit header, set per session and on when a session starts. It blocks access to macOS-protected locations such as Documents, Mail and Photos, and recursive scans of broad parents such as your home folder. Targeted app data, bundled skills and other non-protected paths are allowed. Shell operands are parsed; patterns, display text and ordinary heredoc data are not mistaken for paths. It is not an operating-system sandbox. See the [guard contract](tool-boundary-guard.md) for protected locations, fallback behavior and developer modes.

## Sidebar

- **AI Sessions** (⌘1). **Open** lists live tabs by epic, with their state and task progress. Select a tab to show it in the Cockpit; the cross closes it. **Pinned** keeps shortcuts to [epic assistants and plain sessions](user-guide.md#keep-sessions-handy-with-pins), even after you close them.
- **Files** (⌘2). The workspace, source repositories, task worktrees, retained artifacts and the files bundled with Pivan. Search by filename. Right-click for new files and folders, copying a path, opening in another app or on GitHub, and removing a worktree. A footer estimates storage use.
- **Diff** (⌘3). Uncommitted changes in every repository, file by file.
- **Epics** (⌘4). Epics grouped as Ongoing, Initiatives and Completed initiatives, each with its tasks.

A fresh start selects **AI Sessions → Open** and retains the saved sidebar visibility.

## Editor

Files open in tabs. Changes are saved automatically shortly after you stop typing. Markdown has a preview, with find (⌘F). ⌘E opens recent files. Files bundled with Pivan, such as its skills, open read-only.

Pivan has no embedded terminal and no debugger.

## Toolbar indicators

- **Remote CI.** The state of CI on your protected branches. A failed run offers [**Repair**](monitoring-workflows.md#explicit-remote-ci-repair), which creates and starts a task to fix it in the epic you choose.
- **Background task starts.** A spinner and [count of task starts](user-guide.md#starting-a-task-and-following-it) in progress, including CI repairs.
- **Local checks.** The result of a periodic check of the workspace's own files. When it needs attention, clicking it opens a session to diagnose it.
- **Memory.** Optional; the app's memory use.
- **Keep Mac awake.** Use the sun beside the memory indicator to [keep the Mac awake while sessions work](preferences-diagnostics.md#keep-mac-awake-while-sessions-run). A filled center shows that Pivan is currently holding it awake. On AC power the hold also covers a closed lid, with [known limits](preferences-diagnostics.md#keep-mac-awake-while-sessions-run); if the Mac will not sleep, restart it.

## Scheduler

A read-only list of the app's recurring background jobs and when each last ran. The ones that matter to you:

- validating workspace state;
- [automatic workspace Git sync](watcher-native-sync.md#native-git-sync);
- watching remote CI;
- cleaning up closed-task worktrees, scratch and eligible remote feature branches, plus old Pivan temporary items and Node compile-cache files.

## App Settings

| Section                      | Settings                                                                                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace                    | Shows the selected workspace and task worktree location. **Reset workspace** forgets the selection and restarts Pivan without deleting files. **Pivan source available for changes** tells new AI sessions whether this workspace can change Pivan’s own source. Off by default. |
| Scheduled cleanup expiration | How long to keep closed-task resources and supported items in the system temp folder. The [hourly cleanup periods](task-scratch.md#current-closure-policy) apply across workspaces                                                                                               |
| Claude Code                  | Run sessions on a Claude subscription, and give sessions of any model web search through it. Both off by default. See [Claude Code subscription](claude-code-subscription.md)                                                                                                    |
| AI sessions                  | Default model and default thinking level                                                                                                                                                                                                                                         |
| Pi configuration             | Settings of the agent runtime. Changes apply to new sessions                                                                                                                                                                                                                     |

## Skills

Sessions do not rely on the model's habits alone. Pivan ships written guidance, called skills, which a session reads when the work calls for it: how to run a task, how to write shell commands safely, clean code, delivery, pragmatic engineering and smoke testing. They are readable under **Files → Built-ins**.

A workspace can add its own skills and its own rules. They are plain Markdown, and the next session reads them.
