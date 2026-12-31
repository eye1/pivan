# Pivan user guide

This guide takes you from a fresh install to your first finished task, then covers day-to-day use. It assumes Pivan is installed ([SETUP](../SETUP.md)) and that you have read what it is for ([product overview](product-overview.md)). For a description of every screen, see [Features](features.md).

## The idea in one minute

You do not chat with Pivan the way you chat with a coding assistant. You work in **tasks**:

1. You describe what you want. An agent asks questions and writes a plan. That is a task.
2. You start the task. An agent implements it in its own copy of the code and validates it.
3. The result is delivered and the task is closed. With GitHub, that means a pull request that is merged once CI is green.

Tasks belong to **epics**. An epic is one project or one long-running line of work, with its own repositories and its own rules. Everything Pivan knows about epics and tasks is in Markdown files in your **workspace**, a Git repository you own.

A few words you will see in the app:

| Word      | Meaning                                                                                 |
| --------- | --------------------------------------------------------------------------------------- |
| Workspace | The Git repository that holds your epics and tasks as files                             |
| Epic      | A project: its goal, its repositories, its rules and its tasks                          |
| Task      | One piece of work, with a plan, a checklist and a trace of what was done                |
| Session   | One conversation between an agent and a model. A task usually has two: plan, then build |
| Worktree  | A separate working copy of your code that a task works in, so tasks do not collide      |
| Operator  | You                                                                                     |
| Pi        | The agent runtime Pivan uses to run sessions                                            |

## First launch

Startup setup asks for three things, in this order:

1. **A workspace.** Choose **Select existing**, **Clone workspace** or **Create new workspace**. If this is your first time, create a new one in an empty folder. Pivan shows what it will create before it writes anything. For now, plan on giving the workspace a GitHub repository; your project's code does not need one.
2. **Readiness.** Pivan checks what it needs, such as Git and access to your Git host. Each failed check has a **Copy fix** action with the command to run. You can continue past warnings; blockers have to be fixed.
3. **A model provider.** Use **Open Pi login** and sign in to the provider you want to use. You can change the provider later by typing `/login` in any session.

In **App Settings → AI sessions**, set a **Model** and **Thinking level** for **Planner** (plain sessions and Create task), **Implementation** (Kanban workers, task reviews and friction checks), **Epic assistant** (any template), and **Repair & cleanup** (storage cleanup and repairs for harness sync, Local Check and the workspace template). **Same as Planner** inherits that field; **Use Pi default** lets Pi choose. These settings don't change open sessions; start dialogs still let you override them.

## Finding your way around

![The Pivan window: AI Sessions in the sidebar, a session in the Cockpit](images/app-window.webp)

The **sidebar** on the left has four tabs, shown as four icons at its top:

| Tab         | Shortcut | Shows                                                           |
| ----------- | -------- | --------------------------------------------------------------- |
| AI Sessions | ⌘1       | Open sessions and sessions you've pinned                        |
| Files       | ⌘2       | The workspace, source repositories, worktrees and bundled files |
| Diff        | ⌘3       | Uncommitted changes in every repository                         |
| Epics       | ⌘4       | Your epics and the tasks in each                                |

A fresh start selects **AI Sessions → Open** while preserving whether the sidebar was collapsed. From **Pinned**, press ⌘1 to return to **Open**.

The **main area** shows one of three things, switched from the toolbar:

| Surface | Shortcut | Use it to                               |
| ------- | -------- | --------------------------------------- |
| Cockpit | ⌘5       | Follow and talk to one task's session   |
| Kanban  | ⌘6       | See all tasks, start them and open them |
| Editor  | ⌘7       | Read and edit files                     |

**New AI Session** (⌘⇧N), the first button in the toolbar, is how everything starts. The three icons at the right of the toolbar open App Settings, the Scheduler and About.

In the picture, the sidebar shows three open sessions grouped by epic: an epic assistant, a session creating a task, and a session working on a task.

## Your first project

A task needs an epic to live in, and an epic needs to know which repository it works on.

1. Press ⌘⇧N. **Epic assistant** is already selected.
2. In **Epic**, keep or pick **No epic yet**.
3. Choose **Start epic assistant**.
4. Say what the project is. Two or three sentences are enough. If the code already exists, say where its repository is.

Coordinator discusses the idea with you: its goal, what is in and out of scope, which repositories it uses and how work should be validated. Answer in plain words. When you agree, it creates the epic. The epic then appears in the **Epics** tab, and the same session moves under it and stays its Coordinator, so you can keep planning there.

**About the repository.** You do not have to set anything up beforehand. If a session needs a repository it will ask for it, here or when you create the first task, and set it up with you. Two things are worth knowing:

- **Git is required.** Each task works in its own Git worktree, which is what lets several tasks run at once.
- **GitHub is preferred for your code, not enforced.** Pull requests and hosted CI are the default way to deliver. A project, new or existing, can also live in a local Git repository only; the session then delivers by merging locally.
- **The workspace is different.** For now, the workspace repository in practice needs to be on GitHub.

What you agree here is written to files in the epic's folder. Later sessions read them, so this is where a project's own rules belong: which checks must pass, what must never be touched, when to ask you first.

## Your first task

1. Press ⌘⇧N and choose **Create task**.
2. Pick the epic.
3. Leave **Task type** on **General task (no template)**.
4. Describe what you want under **Rough idea**. One sentence is enough to start. You can paste screenshots into the same box.
5. Choose **Proceed**.

![The New AI Session dialog in Create task mode](images/create-task-dialog.webp)

The session reads the relevant code and asks questions. They usually arrive as a form: several questions at once, each with a few options and often a recommended one.

![Three questions from a planning session, each with options and a free-text answer](images/session-questions.webp)

Pick an option for each question, or choose **Other** and type your own answer. Use **Additional comments** for anything the questions missed. **Send answers to Pi** becomes available once every question is answered.

Take these seriously. This is the cheapest point to correct a misunderstanding.

When the questions are answered, the session writes the task: a plan, a checklist and, when the change needs a technical contract, a technical specification. A card appears in the **Intake** column of the board. Read the plan before you start the task. If it is wrong, say so in the same session and it will be revised.

**Looked after by** defaults to Duty. If an epic assistant other than Duty is open, you can choose it instead. Whoever it is follows the planning from the start: it answers the planner's settled and ordinary questions, leaves the rest to you in its brief, and closes the planning tab when done. You can always answer in the Create tab yourself: what you are typing there is never replaced, and your answer wins. If theirs is waiting on your unsent input, the tab says so and lets you use theirs instead.

**Autostart implementation** lets the chosen assistant or Duty check the plan and start the task. Leave it off to read the plan before you start.

## Starting a task and following it

1. Open **Kanban** (⌘6) and find the card in **Intake**.
2. Choose **Start task** on the card.
3. A dialog opens. For a normal run, change nothing.
4. Choose **Start task**. Once the dialog's checks pass, it closes and the session starts in the background. If a chain check fails, the dialog stays open so you can review it.

![The Start task dialog](images/start-task-dialog.webp)

What the dialog offers:

- **Optional AI session overrides.** A different model for this run. Thinking level can be set once a model is chosen. Left unset, the run uses your **Implementation** defaults.
- **Approval options.** To choose where a run stops and waits for you, turn on **Show approval options at task start** in App Settings → Kanban. The choices start unchecked on tasks without saved approvals. When the setting is off, the dialog lists any saved approvals without letting you edit them; they still apply.
- **Stay in Kanban.** Keeps you on the board. Untick it to open the Cockpit when the session starts, unless you switch tabs or views first.

While task starts are in progress in this workspace, the editor toolbar shows a spinner and a count. Hover over it or focus it to see which tasks are starting. It disappears when the starts finish.

The session appears in **AI Sessions** either way. If the launch fails, a dialog shows the reason wherever you are in Pivan. Choose **Close**, or **Open Start again** if the task can still start. Reopening won't launch anything until you confirm again.

Once the session starts, the agent works on its own: it creates a worktree, writes the code and runs the checks. With GitHub it then opens a pull request, waits for CI and merges. The card moves across the board as it goes: **Implementation**, **Validation**, **Delivery**, **Done**.

You do not have to watch. Three places tell you where things stand:

![The Kanban board with the AI Sessions sidebar](images/board-sessions.webp)

- **The board.** Each card shows its checklist progress and whether its session is running.
- **AI Sessions → Open** (⌘1). See open sessions and whether anything is waiting for you.
- **The Cockpit.** The **Checklist** tab shows what is ticked. The **Trace** tab is the record of what was done and why.

## When a session needs you

A session stops and asks when it meets something it should not decide alone. A well-behaved stop explains what the task is, what is done, what the problem is and what it needs from you.

To hear what a notification is about without looking, turn on **App Settings → AI sessions → Speak notifications**. See [notification settings](preferences-diagnostics.md#needs-you-notifications) for what gets read aloud.

![A session's closing summary in the Cockpit](images/session-handoff.webp)

- **Answer** in the box at the bottom of the Session tab and press Enter. Shift+Enter adds a new line.
- **Stop** a running session with Escape while the cursor is in the box.
- **Redirect** it by typing what you want instead. You are talking to a model; plain language works.
- **Paste a screenshot** into the box when a picture explains it faster.

If a session ends before the task is done, or you closed it, there are two ways back in. A session whose process is gone reads **ended**, its message box names the way back or says the conversation continues in another tab, and you do not need to close it first. Both ways reopen the session with its history and continue:

- **Resume task** on the task's card.
- ⌘⇧N → **Resume existing session**, then pick the session from the list.

Quitting with ⌘Q, Quit Pivan in the app menu, Dock → Quit or the main window’s close button asks for confirmation; choose Cancel to keep working, or Quit (also Enter or a second ⌘Q) to close Pivan.

When you quit and reopen Pivan, the sessions that were open in that workspace come back with their history. Done and Cancelled task sessions reopen without sending a message. Other sessions that were running get one “Continue from where you left off.” message unless they were waiting for your reply. If history is missing or an unfinished task cannot resume, a short notice explains why the session was skipped. Turn this off in App Settings → AI sessions → **Reopen AI sessions on launch**.

### Let sessions finish before the Mac sleeps

Click the sun beside the memory indicator to [keep the Mac awake while AI sessions work](preferences-diagnostics.md#keep-mac-awake-while-sessions-run). When no session is working, Pivan notifies you before it lets the Mac sleep. On AC power you can close the lid while sessions work; on battery, closing it lets the Mac sleep. This has [known limits](preferences-diagnostics.md#keep-mac-awake-while-sessions-run); if the Mac will not sleep with the lid closed, restart it.

### Keep sessions handy with pins

In **AI Sessions → Open**, click the pin beside an epic assistant (including Duty) or plain session to save it for later. The **×** still closes the session; it does not remove the pin. In **Pinned**, choose a session to select its open tab or reopen its saved history without sending a message. Click the filled pin in either list to unpin it. Pins are saved on this Mac for the current workspace, including after a restart. Closed pins don't reopen just because you launch Pivan. If a history file is unavailable, you can still unpin it.

## Checking the result

Pivan does not decide that the work is good. You do. Before you rely on a finished task:

- Read the session's closing summary. It names the pull request and says what was and was not verified.
- Open the **Git** tab in the Cockpit to see which files the task changed. If you need a closer look, each `edit` and `write` in the Session feed shows its diff under the tool call.
- If the project uses GitHub, open the pull request for its change summary and CI results.
- Look at the **Smoke** tab if the task produced screenshots of the running result.
- Open the card's **Details** for the summary: status, what it cost, how long it took and the state of the pull request.

A task marked Done means the agent judged it complete. It is not a certificate.

## Working day to day

Once the first task has merged, the routine is short.

- **Queue ideas as they come.** Create tasks whenever you think of something and leave them in Intake. Start them when you are ready.
- **Run several at once.** Each task has its own worktree, so tasks in the same repository do not collide while they work. Two tasks that edit the same lines will still conflict when the second one merges.
- **Keep an epic assistant open.** ⌘⇧N → **Epic assistant** starts a long-lived session for one epic, or with **No epic yet** to shape a new idea. Use it to discuss a design, ask what is in flight, or shape an idea before it becomes a task. An existing epic starts with [Coordinator selected](epic-task-templates.md#epic-assistant-templates); you can choose Improvement coordinator or one of the epic's own templates instead.
- **Come back to old conversations.** ⌘⇧N → **Resume existing session** lists past sessions and searches them.
- **Use a plain session for anything else.** ⌘⇧N → **Plain session** is an agent with no task attached.

For **Epic assistant** and **Plain session**, fill in **Name (optional)** to choose the saved session name shown in AI Sessions. Leave it blank to keep the default.

### Let Duty pick up what nobody coordinates

An epic assistant follows up on finished tasks it watches, even without a Coordinator template: it decides whether to review the work and handles recorded friction. **Duty** covers the rest: if no live epic assistant watches the task, Pivan starts a session for that epic, marked **Duty** in AI Sessions. It is an epic assistant with the same rights, so it can start, resume and message tasks and pass on your decisions. It stays open for later work until you close it, and the same conversation comes back after a restart or Resume. It also picks up a failed CI run on a protected branch: it starts one repair task, or says why none is needed, which Remote CI shows at that run. Remote CI itself has no repair button; to repair a declined run that is still failing, tell Duty in its tab. What it asks you or decides for you goes on one page per epic, in the Duty tab's **Brief** tab. Its sidebar row and that tab show how many questions wait for you; select the number on the row to open the brief. Only work finished or failed after Pivan first opened the workspace counts.

Each Mac runs its own Duty and they do not coordinate: two Macs, or two people, on one shared workspace can both handle the same finished task and create two repair tasks for one failed run. [How Duty works](session-event-workflows.md#duty).

## Keeping an eye on cost

![Indicators with session totals, timing, context and lists of tool calls and files read](images/indicators-summary.webp)

Every session shows its model, context use and cost in the bar under the input box. The **Indicators** tab breaks a session down: cost, calls, cache hits, where the time went, and which tool calls took the longest and which results and file reads were largest. For the whole task, open [**Details** → **Sessions**](kanban-workflows.md#task-sessions).

Three settings change cost the most:

- **Model.** A stronger model for planning and a cheaper one for implementation is a common split. You choose both when you create or start a task.
- **Thinking level.** Higher levels cost more and are slower. Mechanical work rarely needs them.
- **Task size.** Small, well-described tasks finish in one session without the context filling up.

Pivan shows cost. It does not cap it.

## When something goes wrong

| What you see                                    | What to do                                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A session stopped with a question               | Answer it in the Session tab                                                                           |
| A session ended and the task is not done        | Choose **Resume task** on the card, or ⌘⇧N → **Resume existing session**                               |
| A session is going the wrong way                | Press Escape, then tell it what you want instead                                                       |
| A card shows **CI failed**                      | Resume the task the same way and ask the session to fix it                                             |
| The CI indicator in the toolbar shows a failure | [Duty](#let-duty-pick-up-what-nobody-coordinates) picks up the failed run: it starts a repair task or writes on the run why none is needed. To repair a declined run anyway, tell Duty in its tab. For a failure older than Duty, or in a repository only finished epics list, create a task |
| The local checks indicator needs attention      | Click it. It opens a session that diagnoses the workspace                                              |
| A session refuses to read a folder              | That is the tool boundary guard. See [Features](features.md#tool-boundary-guard)                       |

For installation and startup problems see [SETUP](../SETUP.md#if-something-goes-wrong).

## Habits that pay off

- **Read the plan.** Ten seconds on the plan saves an hour of the wrong implementation.
- **Say what "done" means.** A task that names how it will be checked gets checked that way.
- **Write project rules down once.** If you correct the same thing twice, ask the epic assistant to add it to the epic's rules.
- **Keep tasks small.** Split work into changes that can be checked and rolled back independently.
- **Let the board hold the state.** You do not need to remember what is in flight.
