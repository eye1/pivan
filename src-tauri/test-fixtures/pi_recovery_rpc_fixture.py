"""Original raw-Pi events for disposable frontend-reset smoke; no provider or tools."""
import os
import time


def run_recovery(message, root, emit, persist, cancelled, answered, assistant):
    question = "recovery-question" in message
    if "statistics" in message:
        # Optional numeric prelude through real raw receipt ingress, not Redux setup.
        timestamp = time.time_ns() // 1000000
        measured = {"role": "assistant", "timestamp": timestamp,
                    "content": [{"type": "text", "text": "Measured response before UI reset."}],
                    "stopReason": "stop", "usage": {"output": 120}}
        cancelled.wait(2)
        emit({"type": "message_start", "message": {**measured, "content": []}})
        emit({"type": "message_update", "message": measured,
              "assistantMessageEvent": {"type": "text_delta", "delta": "Measured response before UI reset.", "partial": measured}})
        cancelled.wait(1)
        emit({"type": "message_end", "message": measured})
        persist({"type": "message", "message": measured})
        emit({"type": "turn_end", "message": measured, "toolResults": []})
        emit({"type": "turn_start"})
    if question:
        emit({"type": "extension_ui_request", "id": "recovery-question", "method": "confirm", "message": "Recovery question: continue after the frontend reset?"})
    else:
        call = {"role": "assistant", "content": [{"type": "toolCall", "id": "recovery-tool", "name": "bash", "arguments": {"command": "synthetic only; no subprocess"}}], "timestamp": time.time_ns() // 1000000}
        emit({"type": "message_end", "message": call})
        persist({"type": "message", "message": call})
        emit({"type": "tool_execution_start", "toolCallId": "recovery-tool", "toolName": "bash", "args": {"command": "synthetic only; no subprocess"}})
        partial = {"role": "assistant", "content": [{"type": "text", "text": "Still running across frontend reset."}]}
        emit({"type": "message_update", "message": partial, "assistantMessageEvent": {"type": "text_delta", "delta": "Still running across frontend reset.", "partial": partial}})
    deadline = time.monotonic() + 600
    release = root / ("release-recovery-" + str(os.getpid()))
    while time.monotonic() < deadline and not cancelled.is_set():
        if (question and answered.is_set()) or (not question and release.exists()):
            break
        cancelled.wait(0.05)
    if not question:
        result = {"role": "toolResult", "toolCallId": "recovery-tool", "toolName": "bash", "content": [{"type": "text", "text": "Synthetic tool completed after reset."}], "isError": False, "timestamp": time.time_ns() // 1000000}
        emit({"type": "tool_execution_end", "toolCallId": "recovery-tool", "toolName": "bash", "isError": False, "result": {"content": result["content"]}})
        emit({"type": "message_end", "message": result})
        persist({"type": "message", "message": result})
    completed = assistant(None if not cancelled.is_set() and time.monotonic() < deadline else "Recovery fixture interrupted")
    emit({"type": "agent_end", "messages": [completed], "willRetry": False})
