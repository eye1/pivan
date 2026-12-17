use super::{connectivity_events, now, ready_check, sweep_session, RpcGlobalState};
use pivan_domain::pi_live::connection_recovery::{next_delay, Phase, INITIAL_DELAY_MS};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::thread::{self, Thread};
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

static WORKER: OnceLock<Thread> = OnceLock::new();

pub(super) fn changed() {
    if let Some(worker) = WORKER.get() {
        worker.unpark();
    }
}

pub(in super::super) fn model_host(model: &Value) -> Option<String> {
    let base = model["baseUrl"].as_str().filter(|base| !base.is_empty());
    if model["provider"] == "claude-code" && matches!(base, None | Some("process://claude-code")) {
        return Some("api.anthropic.com".into());
    }
    let base = base?;
    if base.len() > 4096 {
        return None;
    }
    let url = tauri::Url::parse(base).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.domain()?.trim_end_matches('.');
    (host.contains('.')
        && ![
            ".localhost",
            ".local",
            ".internal",
            ".lan",
            ".home",
            ".home.arpa",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix)))
    .then(|| host.to_owned())
}

#[derive(Default)]
pub(super) struct Probes {
    hosts: BTreeMap<String, Probe>,
    event: u64,
}

struct Probe {
    due: u64,
    delay: u64,
}

impl Probes {
    pub(super) fn update<'a>(
        &mut self,
        stamp: u64,
        event: u64,
        hosts: impl IntoIterator<Item = &'a str>,
    ) {
        let reset = self.event != event;
        self.event = event;
        let mut previous = std::mem::take(&mut self.hosts);
        for host in hosts {
            if !self.hosts.contains_key(host) {
                let probe = if reset { None } else { previous.remove(host) };
                self.hosts.insert(
                    host.into(),
                    probe.unwrap_or(Probe {
                        due: stamp.saturating_add(INITIAL_DELAY_MS),
                        delay: INITIAL_DELAY_MS,
                    }),
                );
            }
        }
    }

    pub(super) fn run_due(
        &mut self,
        stamp: u64,
        resolve: impl Fn(&str) -> bool,
        mut resolved: impl FnMut(&str),
    ) {
        for (host, probe) in &mut self.hosts {
            if stamp >= probe.due {
                probe.delay = next_delay(probe.delay);
                probe.due = stamp.saturating_add(probe.delay);
                if resolve(host) {
                    resolved(host);
                }
            }
        }
    }

    fn next(&self) -> Option<u64> {
        self.hosts.values().map(|probe| probe.due).min()
    }
}

fn resolve(host: &str) -> bool {
    #[cfg(debug_assertions)]
    if let Some(result) = fixture_result(host) {
        return result;
    }
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn pivan_connection_resolve(host: *const std::ffi::c_char) -> bool;
        }
        std::ffi::CString::new(host)
            .is_ok_and(|host| unsafe { pivan_connection_resolve(host.as_ptr()) })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = host;
        false
    }
}

#[cfg(debug_assertions)]
fn fixture_result(host: &str) -> Option<bool> {
    if std::env::var("PIVAN_PI_RPC_SOURCE").as_deref() != Ok("system")
        || !["api.anthropic.com", "openai.t2087.invalid"].contains(&host)
    {
        return None;
    }
    let workspace = super::super::current_workspace_root().ok()?;
    if !super::fixture_workspace_is_marked(&workspace) {
        return None;
    }
    let fixture = workspace.parent()?;
    fixture
        .join("connection-lookup-fixture")
        .is_file()
        .then(|| fixture.join(format!("lookup-restored-{host}")).is_file())
}

type LiveSessionRef = super::super::recovery::Shared;

fn run_connectivity_probes(
    probes: &mut Probes,
    stamp: u64,
    events: &super::ConnectivityEvents,
    _online: bool,
    waiting: &[(&LiveSessionRef, u64, Option<String>)],
) -> bool {
    probes.update(
        stamp,
        events.current,
        waiting.iter().filter_map(|(_, _, host)| host.as_deref()),
    );
    let mut signalled = false;
    probes.run_due(
        stamp,
        |host| {
            let (current, online) = connectivity_events();
            online
                && current.current == events.current
                && waiting.iter().any(|(identity, generation, target)| {
                    target.as_deref() == Some(host)
                        && identity.lock().is_ok_and(|live| {
                            live.connection.policy.phase() == Phase::Waiting
                                && live.connection.policy.generation() == *generation
                        })
                })
                && resolve(host)
        },
        |host| {
            let (current, online) = connectivity_events();
            if current.current != events.current || !online {
                return;
            }
            for (identity, generation, target_host) in waiting {
                if target_host.as_deref() == Some(host) {
                    if let Ok(mut live) = identity.lock() {
                        let policy = &mut live.connection.policy;
                        if policy.generation() == *generation {
                            signalled |= policy.lookup_succeeded(now());
                        }
                    }
                }
            }
        },
    );
    signalled
}

pub(super) fn start<R: Runtime>(app: AppHandle<R>) {
    thread::spawn(move || {
        let _worker_already_registered = WORKER.set(thread::current());
        let mut probes = Probes::default();
        loop {
            let (events, online) = connectivity_events();
            let state = app.state::<RpcGlobalState>();
            let sessions = state
                .0
                .lock()
                .map(|handles| {
                    handles
                        .iter()
                        .map(|(sid, handle)| (sid.clone(), handle.recovery.clone()))
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let stamp = now();
            let mut waiting = Vec::new();
            for (sid, identity) in &sessions {
                if let Ok(mut live) = identity.lock() {
                    let connection = &mut live.connection;
                    if connection.signal_seen < events.current {
                        if events.offline > connection.signal_seen {
                            connection.policy.offline();
                        }
                        if online {
                            connection
                                .policy
                                .signal(events.restored > connection.signal_seen);
                        }
                        connection.signal_seen = events.current;
                    }
                }
                if let Some(check) = ready_check(&app, sid, identity, stamp) {
                    let app = app.clone();
                    thread::spawn(move || sweep_session(&app, check));
                }
                if online {
                    if let Ok(live) = identity.lock() {
                        if live.connection.policy.phase() == Phase::Waiting {
                            waiting.push((
                                identity,
                                live.connection.policy.generation(),
                                live.connection_lookup_host(),
                            ));
                        }
                    }
                }
            }
            if run_connectivity_probes(&mut probes, stamp, &events, online, &waiting) {
                continue;
            }
            let admission = waiting
                .iter()
                .filter_map(|(identity, _, _)| {
                    let live = identity.lock().ok()?;
                    if live.connection.pending.is_some() {
                        return None;
                    }
                    live.connection.policy.next_check(online)
                })
                .min();
            match probes.next().into_iter().chain(admission).min() {
                Some(due) => thread::park_timeout(Duration::from_millis(due.saturating_sub(now()))),
                None => thread::park(),
            }
        }
    });
}

#[cfg(test)]
#[path = "connectivity_tests.rs"]
mod tests;
