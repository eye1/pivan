//! Live session use cases. Adapters own processes, scheduling, locks and wire I/O.
//! Opaque admission is held across preparation and installation, then transferred
//! to the registered session at the existing native lifetime boundary.
use pivan_domain::pi_live::{CommandIntent, PiRpcEvent};

pub trait CommandChannel {
    fn cancel_successor(&mut self) -> Result<(), String>;
    fn invalidate_start(&mut self) -> Result<(), String>;
    fn invalidate_creation(&mut self) -> Result<(), String>;
    fn write(&mut self) -> Result<(), String>;
}

/// Broken successor evidence cannot block cancellation/recovery. Start/creation
/// invalidation failures still reject identity-changing commands before write.
/// A successful write means acceptance by transport, not completion of a run.
pub fn send(intent: CommandIntent, channel: &mut impl CommandChannel) -> Result<(), String> {
    if intent != CommandIntent::Continue {
        let _ = channel.cancel_successor();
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

/// Pipe capture errors preserve the existing adapter's partial effects. A failed
/// registration explicitly kills/waits the owned process before returning.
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

/// Publication is best effort, as before. A failed UI delivery is not a new
/// process/authority failure and must not suppress later facts or settlement.
pub trait EventSink {
    fn publish(&mut self, event: PiRpcEvent);
    fn status(&mut self, status: &str);
}

/// Only authoritative settlement and explicit transport errors settle native
/// channels. Command responses (including rejected prompts), assistant failures,
/// agent_end, retry and compaction remain nonterminal facts. Pi/frontend retain
/// their existing acceptance and current-run reconciliation authority.
pub fn project(event: PiRpcEvent, sink: &mut impl EventSink) -> Option<bool> {
    let status = match &event {
        PiRpcEvent::AgentStart | PiRpcEvent::TurnStart => Some("running"),
        PiRpcEvent::AgentSettled { .. } => Some("idle"),
        PiRpcEvent::Error { .. } => Some("error"),
        _ => None,
    };
    let boundary = match &event {
        PiRpcEvent::AgentSettled { aborted } => Some(*aborted == Some(true)),
        PiRpcEvent::Error { .. } => Some(true),
        _ => None,
    };
    sink.publish(event);
    if let Some(status) = status {
        sink.status(status);
    }
    boundary
}

/// A decoded stream observation. Framing, skipped records and I/O errors remain
/// adapter concerns; a blank/skipped record is not EOF.
pub enum StreamItem {
    Event(PiRpcEvent),
    Skip,
    Eof,
}

pub trait LiveStream: EventSink {
    fn next(&mut self) -> Result<StreamItem, String>;
    /// None when explicitly removed or the process exited successfully; otherwise
    /// the adapter supplies the existing unexpected-exit diagnostic.
    fn eof_failure(&mut self) -> Option<String>;
    fn settle_start(&mut self, cancelled: bool) -> Result<(), String>;
    fn settle_successor(&mut self, cancelled: bool) -> Result<(), String>;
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
                if let Some(cancelled) = project(event, stream) {
                    if stream.settle_start(cancelled).is_err() {
                        error(stream, "Automatic chain completion could not be verified; inspect retained evidence before manual recovery".into());
                    }
                    if stream.settle_successor(cancelled).is_err() {
                        error(stream, "Successor release could not be verified; inspect retained handoff evidence before manual recovery".into());
                    }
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
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests;
