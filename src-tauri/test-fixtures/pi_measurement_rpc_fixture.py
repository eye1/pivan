"""Controlled raw-JSONL measurement smoke. No provider calls or normalized GUI facts.

Used by pi_error_rpc_driver.py: prompt measurement, release the task-scratch
release-measurement-{wait,stream,tools,retry} files in order. Each wait is bounded.
Prompt measurement-missing for final missing-usage evidence.
"""
import time


def run_measurement(prompt, root, emit, persist, cancelled):
    def gate(name):
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if (root / f"release-measurement-{name}").exists():
                return True
            if cancelled.wait(0.05):
                return False
        return False

    def start():
        message = {"role": "assistant", "timestamp": time.time_ns() // 1000000,
                   "content": [], "stopReason": "stop", "provider": "fixture", "model": "smoke"}
        emit({"type": "message_start", "message": message})
        return message

    def delta(message, text, kind="text_delta"):
        emit({"type": "message_update", "message": message,
              "assistantMessageEvent": {"type": kind, "delta": text, "contentIndex": 0}})

    def finish(message, usage=100):
        if usage is not None:
            message["usage"] = {"output": usage, "input": 9000, "reasoning": 50}
        message["content"] = [{"type": "text", "text": "Measurement protocol fixture output."}]
        emit({"type": "message_end", "message": message})
        emit({"type": "turn_end", "message": message})
        persist({"type": "message", "message": message})

    message = start()
    if prompt == "measurement-missing":
        delta(message, "Missing usage is unavailable, not zero.")
        cancelled.wait(0.3)
        finish(message, None)
        return
    if not gate("wait"):
        return
    delta(message, "Observed output: Unicode 世界 and a bounded BPE estimate. ")
    cancelled.wait(0.2)
    delta(message, "Stream silence must age the live window.")
    if not gate("stream"):
        return
    finish(message)
    emit({"type": "tool_execution_start", "toolCallId": "measurement-tool", "toolName": "bash", "args": {"command": "fixture-only"}})
    if not gate("tools"):
        return
    emit({"type": "tool_execution_end", "toolCallId": "measurement-tool", "toolName": "bash", "isError": False, "result": {"content": [{"type": "text", "text": "Tool output does not count as model output"}]}})
    emit({"type": "turn_start"})
    failed = start()
    failed["stopReason"] = "error"
    failed["errorMessage"] = "HTTP 429 rate limit (synthetic fixture)"
    finish(failed, None)
    emit({"type": "auto_retry_start", "attempt": 2, "delayMs": 2000, "errorMessage": failed["errorMessage"]})
    if not gate("retry"):
        return
    emit({"type": "turn_start"})
    recovered = start()
    delta(recovered, "Recovery output", "thinking_delta")
    cancelled.wait(0.3)
    delta(recovered, "{\"path\":\"fixture\"}", "toolcall_delta")
    finish(recovered)
    emit({"type": "auto_retry_end", "success": True, "attempt": 2})
