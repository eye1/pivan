use pivan_domain::pi_live::{CommandIntent, PiRpcEvent};

pub trait CommandChannel {
    fn cancel_successor(&mut self) -> Result<(), String>;
    fn invalidate_start(&mut self) -> Result<(), String>;
    fn invalidate_creation(&mut self) -> Result<(), String>;
    fn write(&mut self) -> Result<(), String>;
}

pub fn send(intent: CommandIntent, channel: &mut impl CommandChannel) -> Result<(), String> {
    if intent != CommandIntent::Continue {
        drop(channel.cancel_successor());
    }
    if intent == CommandIntent::ChangeSession {
        channel.invalidate_start()?;
        channel.invalidate_creation()?;
    }
    channel.write()
}

pub trait Startup {
    type Lease;
    type Prepared;
    type Process;

    fn admit(&mut self) -> Result<Self::Lease, String>;
    fn prepare(&mut self) -> Result<Self::Prepared, String>;
    fn launch(
        &mut self,
        lease: &Self::Lease,
        prepared: &mut Self::Prepared,
    ) -> Result<Self::Process, String>;
    fn install(&mut self, process: Self::Process, prepared: &Self::Prepared) -> Result<(), String>;
    fn retain(&mut self, lease: Self::Lease, prepared: Self::Prepared) -> Result<(), String>;
}

pub fn start(runtime: &mut impl Startup) -> Result<(), String> {
    let lease = runtime.admit()?;
    let mut prepared = runtime.prepare()?;
    let process = runtime.launch(&lease, &mut prepared)?;
    runtime.install(process, &prepared)?;
    runtime.retain(lease, prepared)
}

pub trait ProcessInstallation: Sized {
    fn capture(&mut self) -> Result<(), String>;
    fn register(&mut self) -> Result<(), String>;
    fn stop(&mut self);
    fn start_workers(self);
}

pub fn install(mut process: impl ProcessInstallation) -> Result<(), String> {
    process.capture()?;
    if let Err(error) = process.register() {
        process.stop();
        return Err(error);
    }
    process.start_workers();
    Ok(())
}

pub trait EventSink {
    fn publish(&mut self, event: PiRpcEvent);
    fn status(&mut self, status: &str);
}

pub fn project(event: PiRpcEvent, sink: &mut impl EventSink) -> Option<bool> {
    let (status, boundary) = match &event {
        PiRpcEvent::AgentStart | PiRpcEvent::TurnStart => (Some("running"), None),
        PiRpcEvent::AgentSettled { aborted } => (Some("idle"), Some(*aborted == Some(true))),
        PiRpcEvent::Error { .. } => (Some("error"), Some(true)),
        PiRpcEvent::TextDelta(_)
        | PiRpcEvent::ThinkingDelta(_)
        | PiRpcEvent::ThinkingEnd
        | PiRpcEvent::MessageEnd { .. }
        | PiRpcEvent::AssistantBoundary { .. }
        | PiRpcEvent::ToolUse { .. }
        | PiRpcEvent::ToolResult { .. }
        | PiRpcEvent::ToolCallStart { .. }
        | PiRpcEvent::ToolCallDelta { .. }
        | PiRpcEvent::ToolCallEnd { .. }
        | PiRpcEvent::Question { .. }
        | PiRpcEvent::AgentEnd { .. }
        | PiRpcEvent::TurnEnd
        | PiRpcEvent::QueueUpdate { .. }
        | PiRpcEvent::ToolExecutionUpdate { .. }
        | PiRpcEvent::Progress { .. }
        | PiRpcEvent::Response { .. }
        | PiRpcEvent::CompactionStart { .. }
        | PiRpcEvent::CompactionEnd { .. }
        | PiRpcEvent::Skipped(_) => (None, None),
    };
    sink.publish(event);
    if let Some(status) = status {
        sink.status(status);
    }
    boundary
}

pub enum StreamItem {
    Event(PiRpcEvent),
    Skip,
    Eof,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Settlement {
    Normal,
    Stop,
    Error,
}

pub trait LiveStream: EventSink {
    fn next(&mut self) -> Result<StreamItem, String>;
    fn eof_failure(&mut self) -> Option<String>;
    fn settle_start(&mut self, cancelled: bool) -> Result<(), String>;
    fn settle_successor(&mut self, cancelled: bool) -> Result<(), String>;
    fn settled(&mut self, _outcome: Settlement) {}
    fn remove_session(&mut self);
    fn stop_process(&mut self);
}

fn error(stream: &mut impl EventSink, message: String) {
    project(
        PiRpcEvent::Error {
            message,
            is_context_overflow: false,
        },
        stream,
    );
}

pub fn run(stream: &mut impl LiveStream) {
    stream.status("connecting");
    stream.status("connected");
    loop {
        match stream.next() {
            Ok(StreamItem::Skip) => {}
            Ok(StreamItem::Event(event)) => {
                let error_boundary = matches!(&event, PiRpcEvent::Error { .. });
                if let Some(cancelled) = project(event, stream) {
                    if stream.settle_start(cancelled).is_err() {
                        error(stream, "Automatic chain completion could not be verified; inspect retained evidence before manual recovery".into());
                    }
                    if stream.settle_successor(cancelled).is_err() {
                        error(stream, "Successor release could not be verified; inspect retained handoff evidence before manual recovery".into());
                    }
                    stream.settled(if error_boundary {
                        Settlement::Error
                    } else if cancelled {
                        Settlement::Stop
                    } else {
                        Settlement::Normal
                    });
                }
            }
            Ok(StreamItem::Eof) => {
                if let Some(message) = stream.eof_failure() {
                    error(stream, message);
                }
                stream.status("disconnected");
                stream.remove_session();
                stream.stop_process();
                break;
            }
            Err(message) => {
                error(stream, format!("Event loop error: {message}"));
                stream.remove_session();
                stream.stop_process();
                stream.status("disconnected");
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests;
