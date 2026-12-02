use pivan_domain::pi_auth::{
    self, PiAuthListResult, PiAuthOperationResult, PiAuthProviderOption, PiAuthStartResult,
};
use serde_json::Value;

pub struct Login<'a> {
    pub provider_id: &'a str,
    pub method: &'a str,
    pub secret: Option<&'a str>,
}

pub enum Request<'a> {
    List,
    Login(Login<'a>),
    Logout(&'a str),
}

pub struct Reply {
    pub ok: bool,
    pub provider_id: Option<String>,
    pub provider_name: Option<String>,
    pub message: Option<String>,
    pub error: Option<String>,
    pub events: Vec<Value>,
    pub providers: Result<Vec<PiAuthProviderOption>, String>,
}

pub trait Transport {
    fn execute(&self, request: Request<'_>) -> Result<Reply, String>;
}

pub fn list(transport: &impl Transport) -> Result<PiAuthListResult, String> {
    Ok(PiAuthListResult {
        providers: transport.execute(Request::List)?.providers?,
    })
}

pub fn login(
    transport: &impl Transport,
    input: Login<'_>,
) -> Result<PiAuthOperationResult, String> {
    Ok(operation_result(
        transport.execute(Request::Login(input))?,
        "Login",
    ))
}

pub fn logout(
    transport: &impl Transport,
    provider_id: &str,
) -> Result<PiAuthOperationResult, String> {
    Ok(operation_result(
        transport.execute(Request::Logout(provider_id))?,
        "Logout",
    ))
}

fn operation_result(reply: Reply, action: &str) -> PiAuthOperationResult {
    if !reply.ok {
        return PiAuthOperationResult {
            ok: false,
            provider_id: None,
            provider_name: None,
            message: reply.error.unwrap_or_else(|| format!("{action} failed")),
            events: reply.events,
            providers: Vec::new(),
        };
    }
    PiAuthOperationResult {
        ok: true,
        provider_id: reply.provider_id,
        provider_name: reply.provider_name,
        message: reply
            .message
            .unwrap_or_else(|| format!("{action} complete")),
        events: reply.events,
        providers: reply.providers.unwrap_or_default(),
    }
}

pub trait Launch {
    fn fresh_id(&self) -> String;
    fn start(&self, operation_id: &str, input: Login<'_>) -> Result<(), String>;
}

pub fn start_login(
    launch: &impl Launch,
    requested_id: Option<String>,
    input: Login<'_>,
) -> Result<PiAuthStartResult, String> {
    let operation_id =
        pi_auth::requested_operation_id(requested_id).unwrap_or_else(|| launch.fresh_id());
    launch.start(&operation_id, input)?;
    Ok(PiAuthStartResult { operation_id })
}

pub trait RunningOperation {
    fn respond(&self, prompt_id: &str, value: &str) -> Result<(), String>;
    fn cancel(&self);
}

pub trait Registry {
    type Operation: RunningOperation;
    fn get(&self, operation_id: &str) -> Result<Option<Self::Operation>, String>;
    fn remove(&self, operation_id: &str) -> Result<Option<Self::Operation>, String>;
}

pub trait Events {
    fn emit(&self, operation_id: &str, event: Value);
}

pub fn respond_prompt(
    registry: &impl Registry,
    operation_id: &str,
    prompt_id: &str,
    value: &str,
) -> Result<(), String> {
    registry
        .get(operation_id)?
        .ok_or_else(|| "Pi auth operation is no longer running.".to_string())?
        .respond(prompt_id, value)
}

pub fn cancel(
    registry: &impl Registry,
    events: &impl Events,
    operation_id: &str,
) -> Result<(), String> {
    if let Some(operation) = registry.remove(operation_id)? {
        operation.cancel();
    }
    events.emit(
        operation_id,
        serde_json::json!({ "type": "cancelled", "message": "Login cancelled." }),
    );
    Ok(())
}

pub enum Record {
    Event(Value),
    Result(Value),
}

pub trait Stream {
    fn next(&mut self) -> Option<Record>;
    fn wait(&mut self);
    fn remove(&mut self, operation_id: &str);
    fn failure_detail(&self) -> String;
}

pub fn run(stream: &mut impl Stream, events: &impl Events, operation_id: &str) {
    let mut saw_result = false;
    while let Some(record) = stream.next() {
        let event = match record {
            Record::Event(event) => event,
            Record::Result(event) => {
                saw_result = true;
                event
            }
        };
        events.emit(operation_id, event);
    }
    stream.wait();
    stream.remove(operation_id);
    if !saw_result {
        events.emit(
            operation_id,
            serde_json::json!({ "type": "failed", "message": stream.failure_detail() }),
        );
    }
}

#[cfg(test)]
mod tests;
