use super::events::{PendingFileEditMap, ToolCallAccumulator};
use super::stream_read::decoded_stream_item;
use super::*;
use pivan_application::pi_live::{EventSink, StreamItem};
use pivan_domain::pi_live::PiRpcEvent;
use tauri::Runtime;

pub(super) fn handle_stdout_line<R: Runtime>(
    line: &str,
    emitter: &EventLoopEmitter<R>,
    tool_call_acc: &mut ToolCallAccumulator,
    pending_file_edits: &mut PendingFileEditMap,
) -> Option<bool> {
    struct Projection<'a, R: Runtime> {
        emitter: &'a EventLoopEmitter<R>,
        tools: &'a mut ToolCallAccumulator,
        edits: &'a mut PendingFileEditMap,
    }
    impl<R: Runtime> EventSink for Projection<'_, R> {
        fn publish(&mut self, event: PiRpcEvent) {
            self.emitter.handle_event(event, self.tools, self.edits);
        }
        fn status(&mut self, status: &str) {
            self.emitter.emit_status(status);
        }
    }
    match decoded_stream_item(line) {
        StreamItem::Event(event) => pi_live::project(
            event,
            &mut Projection {
                emitter,
                tools: tool_call_acc,
                edits: pending_file_edits,
            },
        ),
        StreamItem::Skip | StreamItem::Eof => None,
    }
}
