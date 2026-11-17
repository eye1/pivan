"""Controlled raw-JSONL measurement smoke. No provider calls or normalized GUI facts.

Used by pi_error_rpc_driver.py: prompt measurement, release the task-scratch
release-measurement-{wait,stream,tools,retry} files in order. Each wait is bounded.
Prompt measurement-missing for final missing-usage evidence.
"""
import time


def run_measurement(prompt, root, emit, persist, cancelled, emit_batch=None):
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

    def delta(message, text, kind="text_delta", index=0, **extra):
        event = {"type": "message_update",
                 "assistantMessageEvent": {"type": kind, "delta": text, "contentIndex": index, **extra}}
        if prompt != "measurement-recovery" and not prompt.startswith("measurement-claude-"):
            event["message"] = message
        emit(event)

    def finish(message, usage=100):
        if usage is not None:
            message["usage"] = {"output": usage, "input": 9000, "reasoning": 50}
        message["content"] = [{"type": "text", "text": "Measurement protocol fixture output."}]
        emit({"type": "message_end", "message": message})
        emit({"type": "turn_end", "message": message})
        persist({"type": "message", "message": message})

    if prompt.startswith("measurement-claude-"):
        # Exact-pin host observations: message_start identifies the assistant;
        # subsequent serialized updates omit message/partial and delivery metadata.
        message = {"role": "assistant", "timestamp": time.time_ns() // 1000000,
                   "content": [], "stopReason": "stop", "provider": "claude-code",
                   "api": "claude-code-stream-json", "model": "claude-sonnet-5"}
        if prompt == "measurement-claude-unknown":
            del message["provider"]
        if prompt == "measurement-claude-burst":
            assert emit_batch is not None
            updates = [("text_start", ""), ("text_delta", "one"),
                       ("text_delta", " two"), ("text_delta", " three"), ("text_end", "")]
            emit_batch([{"type": "message_start", "message": message}] + [
                {"type": "message_update", "assistantMessageEvent": {
                    "type": kind, "contentIndex": 0, "delta": text}}
                for kind, text in updates
            ])
        else:
            emit({"type": "message_start", "message": message})
            delta(message, "", "text_start")
            if not gate("claude-first"):
                return
            delta(message, "one")
            if not gate("claude-second"):
                return
            delta(message, " two three")
            if not gate("claude-end"):
                return
            delta(message, "", "text_end")
        finish(message, 99999)
        if prompt == "measurement-claude-incremental":
            tool = {"type": "tool_execution_start", "toolCallId": "claude-tool",
                    "toolName": "bash", "args": {"command": "fixture-only; no subprocess"}}
            emit(tool)
            if not gate("claude-tool"):
                return
            emit({"type": "tool_execution_end", "toolCallId": "claude-tool", "toolName": "bash",
                  "isError": False, "result": {"content": [{"type": "text", "text": "Synthetic result"}]}})
        return
    message = start()
    if prompt == "measurement-zero":
        delta(message, "", "text_start")
        delta(message, "a")  # cl100k: one token
        if not gate("zero-second"):
            return
        delta(message, "b")  # ab: still one token; matching positive interval, known zero
        delta(message, "", "text_end")
        finish(message)
        return
    if prompt == "measurement-recovery":
        delta(message, "", "text_start")
        delta(message, "establis")  # cl100k: 3 tokens
        if not gate("recovery-decrease"):
            return
        delta(message, "h")  # establish: 1 token; discard this entire span
        if not gate("recovery-next"):
            return
        delta(message, "", "text_end")
        delta(message, "", "toolcall_start", 1, id="recovery-tool", toolName="bash")
        delta(message, '{"command":"one', "toolcall_delta", 1)
        if not gate("recovery-arguments"):
            return
        delta(message, ' two three"}', "toolcall_delta", 1)
        if not gate("recovery-end"):
            return
        delta(message, "", "toolcall_end", 1, toolCall={"id": "recovery-tool", "name": "bash", "arguments": {"command": "one two three"}})
        delta(message, "", "text_start", 2)
        delta(message, "hello", index=2)
        if not gate("recovery-text"):
            return
        delta(message, " world", index=2)
        if not gate("recovery-text-end"):
            return
        delta(message, "", "text_end", 2)
        finish(message)
        return
    if prompt == "measurement-output":
        delta(message, "", "text_start")
        if not gate("output-first"):
            return
        delta(message, "Observed text 世界🙂.")
        if not gate("output-text"):
            return
        delta(message, " More separated text output.")
        if not gate("output-text-end"):
            return
        delta(message, "", "text_end")
        delta(message, "", "thinking_start", 1)
        delta(message, "Sparse thinking is excluded", "thinking_delta", 1)
        if not gate("output-thinking"):
            return
        delta(message, "", "thinking_end", 1)
        delta(message, "", "toolcall_start", 2, id="output-one", toolName="bash")
        delta(message, '{"command":"fixture-only', "toolcall_delta", 2)
        if not gate("output-arguments"):
            return
        delta(message, ' additional arguments"}', "toolcall_delta", 2)
        if not gate("output-arguments-end"):
            return
        delta(message, "", "toolcall_end", 2, toolCall={"id": "output-one", "name": "bash", "arguments": {"command": "fixture-only additional arguments"}})
        # An unmeasurable span contributes neither numerator nor denominator.
        delta(message, "", "text_start", 3)
        delta(message, "One burst only.", index=3)
        delta(message, "", "text_end", 3)
        finish(message, 99999)
        # Repeat/late envelopes are not new output.
        emit({"type": "turn_end", "message": message})
        emit({"type": "turn_start"})
        second = start()
        delta(second, "", "toolcall_start", id="output-two", toolName="bash")
        delta(second, '{"command":"', "toolcall_delta")
        if not gate("output-second"):
            return
        delta(second, "second argument output " * 20 + '"}', "toolcall_delta")
        if not gate("output-second-end"):
            return
        delta(second, "", "toolcall_end", toolCall={"id": "output-two", "name": "bash", "arguments": {"command": "second argument output " * 20}})
        finish(second, 88888)
        return
    if prompt in {"measurement-text", "measurement-short", "measurement-interrupt"}:
        delta(message, "", "text_start")
        if prompt == "measurement-text" and not gate("text-first"):
            return
        delta(message, "Observed text 世界🙂.")
        if prompt == "measurement-interrupt":
            if gate("interrupt-second"):
                delta(message, " Reliably observed partial output.")
            gate("interrupt")
            return  # no text_end/final: cancellation cannot create a completed rate
        if prompt == "measurement-text" and not gate("text-end"):
            return
        delta(message, "", "text_end")
        if prompt == "measurement-text":
            delta(message, "", "thinking_start", 1)
            delta(message, "Thinking is excluded", "thinking_delta", 1)
            delta(message, "", "thinking_end", 1)
            tool = {"id": "text-fixture-tool", "name": "bash", "arguments": {"command": "fixture-only"}}
            emit({"type": "message_update", "message": message, "assistantMessageEvent": {"type": "toolcall_start", "contentIndex": 2, "id": tool["id"], "toolName": tool["name"]}})
            delta(message, '{"command":"fixture-only"}', "toolcall_delta", 2)
            emit({"type": "message_update", "message": message, "assistantMessageEvent": {"type": "toolcall_end", "contentIndex": 2, "toolCall": tool}})
            delta(message, "", "text_start", 3)
            delta(message, "Second text block.", index=3)
            delta(message, "", "text_end", 3)
        finish(message)
        if prompt == "measurement-text":
            emit({"type": "tool_execution_start", "toolCallId": tool["id"], "toolName": tool["name"], "args": tool["arguments"]})
            emit({"type": "tool_execution_end", "toolCallId": tool["id"], "toolName": tool["name"], "isError": False, "result": {"content": [{"type": "text", "text": "Synthetic result, no subprocess"}]}})
        return
    if prompt == "measurement-missing":
        delta(message, "", "text_start")
        delta(message, "Missing usage is unavailable, not zero.")
        cancelled.wait(0.3)
        delta(message, "", "text_end")
        finish(message, None)
        return
    if not gate("wait"):
        return
    delta(message, "", "text_start")
    delta(message, "Observed output: Unicode 世界 and a bounded BPE estimate. ")
    cancelled.wait(0.2)
    delta(message, "Stream silence must age the live window.")
    if not gate("stream"):
        return
    delta(message, "", "text_end")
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
