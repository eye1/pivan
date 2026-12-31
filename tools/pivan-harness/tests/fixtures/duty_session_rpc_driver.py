#!/usr/bin/env python3
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
import uuid

MARKERS = ("# Disposable duty-session smoke\n", "# Disposable task-created smoke workspace\n")
MODEL = {"id": "smoke", "provider": "fixture", "name": "No provider", "contextWindow": 200000}


def assistant_message(text):
    usage = {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0,
             "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
    return {"role": "assistant", "content": [{"type": "text", "text": text}], "api": "fixture", "provider": "fixture",
            "model": "smoke", "stopReason": "stop", "timestamp": int(time.time() * 1000), "usage": usage}


class Session:
    def __init__(self, workspace, path):
        self.workspace = workspace
        self.root = workspace.parent
        self.path = path
        self.lock = threading.Lock()
        self.history_lock = threading.Lock()
        self.name = None
        self.duty = False
        if path.exists():
            with path.open() as file:
                self.identity = json.loads(file.readline())["id"]
            for entry in self.entries():
                if entry["type"] == "session_info":
                    self.name = entry["name"]
            self.resume_duty()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.identity = str(uuid.uuid4())
            self.persist({"type": "session", "version": 3, "id": self.identity,
                          "timestamp": "2026-12-24T10:00:00Z", "cwd": str(workspace)})

    def entries(self):
        return [json.loads(line) for line in self.path.read_text().splitlines()[1:]]

    def resume_duty(self):
        for entry in self.entries():
            content = entry.get("message", {}).get("content") or [{}]
            text = content[0].get("text", "")
            if text.startswith("You are the duty session for"):
                self.enter_duty(text)
                return

    def enter_duty(self, prompt):
        self.duty = True
        self.epic = Path(next(line for line in prompt.splitlines() if line.startswith("Epic: ")).removeprefix("Epic: "))

    def persist(self, entry):
        with self.path.open("a") as file:
            file.write(json.dumps(entry) + "\n")

    def emit(self, event):
        with self.lock:
            print(json.dumps(event), flush=True)

    def record(self, kind, **fields):
        with self.history_lock:
            entries = self.entries()
            self.persist({"type": kind, "id": uuid.uuid4().hex,
                          "parentId": entries[-1].get("id") if entries else None,
                          "timestamp": "2026-12-24T10:00:00Z", **fields})

    def say(self, message):
        self.record("message", message=message)

    def harness(self, *args, text=None, timeout=45):
        result = subprocess.run(["pivan-harness", *args], cwd=self.workspace, input=text,
                                capture_output=True, text=True, timeout=timeout)
        with (self.root / "duty-commands.jsonl").open("a") as log:
            log.write(json.dumps({"args": args, "exit": result.returncode, "output": result.stdout,
                                  "error": result.stderr}) + "\n")
        return result.stdout

    def decide(self, task):
        self.harness("trace", "append", str(task / "trace.md"), "--note", "Review decided",
                     "--bullet", "Kept (fixture duty session).")
        friction = task / "friction.md"
        if friction.exists() and "- Processed: " not in friction.read_text():
            with friction.open("a") as file:
                file.write("- Processed: 2026-12-24 · nothing to do: fixture\n")

    def hold(self, name):
        while (self.root / name).exists():
            time.sleep(0.2)

    def report(self, text):
        message = assistant_message(text)
        self.emit({"type": "message_start", "message": message})
        self.emit({"type": "message_end", "message": message})
        self.say(message)

    def failed_runs(self, runs):
        for run in runs:
            label = f"Run {run['runId']}, {run['workflow']} on {run['branch']}"
            if run["workflow"] == "CI":
                reason = "A one-off runner timeout; the next run of main needs no change"
                self.harness("duty", "decline", str(run["runId"]), "--reason", reason)
                self.report(f"{label}: no repair needed. {reason}.")
            else:
                repair = json.loads(self.harness("duty", "repair", str(run["runId"]), timeout=430))
                started = self.harness("task-start", repair["task"], timeout=120)
                self.report(f"{label}: repair task {Path(repair['task']).name} created and started. {started}")

    def link(self, page, waiting):
        self.harness("session-brief", str(page), "--open-questions", str(waiting))

    def page(self, questions, decided="Nothing yet", progress="Nothing yet", waiting=1):
        page = self.epic / "briefs/duty.md"
        page.parent.mkdir(parents=True, exist_ok=True)
        page.write_text(f"# Duty — fixture brief\n\n## Questions for you\n\n{questions}\n\n"
                        f"## Decided for you\n\n{decided}\n\n## In progress\n\n{progress}\n")
        self.link(page, waiting)

    def brief(self):
        if not (self.epic / "briefs/duty.md").exists():
            self.page("1. Fixture question: keep the current wording? Recommended: yes.")
        else:
            self.link(self.epic / "briefs/duty.md", 1)

    def follow(self, event):
        source, reply = event["source"], event["payload"]["lastResponse"]
        request = source.get("creatorRequestId")
        decided = ("| When | Task | Decision | Why |\n| --- | --- | --- | --- |\n"
                   "| 30 Dec 10:00 | New fixture task | Scope: the minimal change | An ordinary choice. |")
        if '"id": "scope"' in reply and request:
            self.hold("hold-duty-answer")
            self.page("1. Which colour should the label use? Recommended: keep the current one.", decided)
            sent = json.loads(self.harness(
                "task-message", "--creator", request, "--stdin",
                text="Questionnaire answers:\n- Scope (scope): Minimal change\n\nColour is the operator's question.\n"))
            if sent["status"] != "ok":
                return f"Scope answer not sent: {sent['message']}"
            self.harness("notify", "--stdin", text="Duty has one question about the new task.")
            return f"Scope answer {sent['delivery']}; the colour is left for you in my brief."
        if reply.startswith("Plan ready. Autostart: on"):
            return self.duty_round()
        if reply.startswith("Plan ready") and source["task"]:
            self.hold("hold-duty-close")
            self.page("Nothing needs an answer.", decided, f"{source['taskId']}: planned, waiting for Start.", 0)
            closed = json.loads(self.harness("task-session-close", str(self.workspace / source["task"]),
                                             "--role", "planning"))
            return f"Read the finished plan. Planning tab: {closed['status']}."
        return "Read the planner's reply; the open question stays in my brief."

    def tell(self, task, text):
        args = ("task-message", str(self.workspace / task), "--role", "implementation", "--stdin")
        sent = self.harness(*args, text=text)
        if "outside this coordinator" in sent:
            self.harness("task-subscribe", str(self.workspace / task))
            return f"Refused while unwatched, then watched: {self.harness(*args, text=text)}"
        return sent

    def copy_image(self, task, prompt):
        manifest = prompt.split("Pivan local image sources", 1)[1].split("\n", 2)[1]
        copied = self.harness("task-scratch", "import-input-images", str(self.workspace / task),
                              "--image", json.loads(manifest)[0]["sourcePath"], "--json")
        path = re.search(r'"(/[^"]*/input-images/[^"]+)"', copied)
        if not path:
            return f"Image not copied: {copied}"
        return self.tell(task, f"Change the label as in the screenshot at {path[1]}\n")

    def receive(self, prompt):
        heading = next((line for line in prompt.splitlines() if "decision via" in line), "No decision header")
        image = re.search(r"/[^\"]*/input-images/[^\"\\]+", prompt)
        read = ""
        if image:
            data = Path(image[0]).read_bytes()
            read = f" I read the copied screenshot: {len(data)} bytes, starting {data[:4]!r}."
        return f"Received under: {heading}{read}"

    def planner_turns(self, prompt):
        lines = prompt.splitlines()
        return [json.loads(lines[index + 1]) for index, line in enumerate(lines)
                if line.startswith("Session event from ") and "(planning," in line]

    def duty_round(self):
        listed = json.loads(self.harness("duty", "list"))
        self.failed_runs(listed["failedRuns"])
        summaries = []
        for item in listed["toStart"]:
            task = Path(item["path"])
            if json.loads((task / "kanban.json").read_text()).get("successor"):
                approval = json.loads(self.harness("task-start", str(task), "--approve-chain"))
                if approval["status"] != "applied":
                    raise ValueError(f"Chain approval refused: {approval}")
            outcome = json.loads(self.harness("task-start", str(task), "--model", "fixture/worker", timeout=120))
            summaries.append(f"Autostart {task.name}: {outcome['status']}.")
            if outcome["status"] == "started":
                self.harness("task-message", str(task), "--role", "implementation", "--stdin",
                             text="Keep the agreed scope.\n")
        for item in listed["items"]:
            path = Path(item["path"])
            if any(session["role"] == "review" for session in item["sessions"]):
                closed = json.loads(self.harness("task-session-close", item["path"], "--role", "review"))
                if closed["status"] == "closed":
                    self.decide(path)
                    summaries.append(f"Reviewed {path.name}.")
                else:
                    summaries.append(f"Review still open for {path.name}.")
            else:
                self.harness("task-start", item["path"], "--review", "--stdin", text="Original fixture request.")
                summaries.append(f"Requested a review for {path.name}.")
        return " ".join([*summaries, "Duty is waiting for new work."])

    def handle(self, prompt):
        if prompt.startswith("You are the duty session for"):
            self.enter_duty(prompt)
            self.brief()
            return self.duty_round()
        if self.duty:
            self.hold("hold-duty-turn")
        if self.duty and prompt.startswith("[Pivan session delivery]"):
            turns = self.planner_turns(prompt)
            if not turns and "was not delivered" in prompt:
                return "You answered first, so my answer was dropped. I did not resend it."
            return " ".join(self.follow(event) for event in turns) if turns else self.duty_round()
        named = re.fullmatch(r"Start (\S+)(?: with model (\S+))?", prompt.strip())
        if self.duty and named:
            model = ["--model", named[2]] if named[2] else []
            return self.harness("task-start", str(self.workspace / named[1]),
                                "--operator-message", "latest", *model, timeout=120)
        anyway = re.fullmatch(r"Repair run (\d+) anyway", prompt.strip())
        if self.duty and anyway:
            repair = json.loads(self.harness("duty", "repair", anyway[1], timeout=430))
            return f"Repair task {Path(repair['task']).name} created; not started."
        told = re.fullmatch(r"Tell (\S+): (.+)", prompt.strip())
        if self.duty and told:
            return self.tell(told[1], told[2] + "\n")
        image = re.match(r"Copy image to (\S+)", prompt)
        if self.duty and image:
            return self.copy_image(image[1], prompt)
        if prompt.startswith("[Pivan session delivery]"):
            return self.receive(prompt)
        lines = [line for line in prompt.splitlines() if line.startswith("Task path: ")]
        if lines:
            self.hold("hold-review-verdict")
            self.harness("trace", "append", str(Path(lines[0].removeprefix("Task path: ")) / "review.md"),
                         "--note", "Review", "--stdin", text="- Verdict: Keep (fixture reviewer).\n")
            self.hold("hold-review-reply")
            return "Verdict: Keep (fixture reviewer)."
        return "Fixture reply."

    def turn(self, prompt):
        self.emit({"type": "agent_start"})
        user = {"role": "user", "content": [{"type": "text", "text": prompt}], "timestamp": int(time.time() * 1000)}
        self.emit({"type": "message_start", "message": user})
        self.say(user)
        try:
            text = self.handle(prompt)
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            text = f"Fixture failed: {error}"
        message = assistant_message(text)
        self.emit({"type": "message_end", "message": message})
        self.say(message)
        self.emit({"type": "agent_end", "messages": []})
        self.emit({"type": "agent_settled"})

    def data(self, kind):
        identity = {"sessionId": self.identity, "sessionFile": str(self.path)}
        if kind == "get_state":
            return {**identity, "isStreaming": False, "isCompacting": False, "pendingMessageCount": 0,
                    "model": MODEL, "thinkingLevel": "off", "sessionName": self.name}
        if kind == "get_session_stats":
            return {**identity, "cost": 0, "assistantMessages": 0,
                    "tokens": {"input": 0, "cacheRead": 0, "cacheWrite": 0}}
        if kind in ("get_entries", "get_messages"):
            with self.history_lock:
                entries = self.entries()
            if kind == "get_messages":
                return {"messages": [entry["message"] for entry in entries if entry["type"] == "message"]}
            return {"entries": entries, "leafId": entries[-1].get("id") if entries else None}
        return {"get_available_models": {"models": [MODEL]}, "get_available_thinking_levels": {"levels": ["off"]},
                "get_commands": {"commands": []}}.get(kind, {})


def main():
    if "--version" in sys.argv:
        print("0.87.1")
        return
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    if (workspace / "AGENTS.md").read_text() not in MARKERS:
        raise ValueError("duty-session fixture requires its disposable workspace")
    args = sys.argv[1:]
    path = (Path(args[args.index("--session") + 1]) if "--session" in args
            else Path.home() / ".pi/agent/sessions" / f"{uuid.uuid4()}.jsonl")
    session = Session(workspace, path)
    for line in sys.stdin:
        request = json.loads(line)
        kind = request.get("type")
        refused = kind == "set_model" and request.get("modelId") == "refused"
        if kind == "set_session_name":
            session.name = request["name"]
            session.record("session_info", name=session.name)
        session.emit({"type": "response", "command": kind, "id": request.get("id"), "success": not refused,
                      "data": session.data(kind), **({"error": "Model not found"} if refused else {})})
        if kind == "prompt":
            threading.Thread(target=session.turn, args=(request.get("message", ""),), daemon=True).start()


if __name__ == "__main__":
    main()
