use super::{Lever, Switch};
use pivan_domain::keep_awake::lid::PowerSource;
use std::{io::Write, path::PathBuf};

pub(in super::super) const SELECTION: &str = "PIVAN_KEEP_AWAKE_LID";

struct Fake;

impl Lever for Fake {
    fn prefix(&self) -> &'static str {
        "keep-awake-lid-fake"
    }

    fn source(&self, switch: &Switch) -> PowerSource {
        match std::fs::read_to_string(switch.file("power")).as_deref() {
            Ok("battery") => PowerSource::Battery,
            Ok("ups") => PowerSource::Ups,
            Ok("unknown") => PowerSource::Unknown,
            _ => PowerSource::Ac,
        }
    }

    fn write(&self, switch: &Switch, disabled: bool) -> Result<(), String> {
        let action = if disabled { "set" } else { "clear" };
        if switch.file(&format!("refuse-{action}")).exists() {
            return Err(format!("the fake switch refused to {action}"));
        }
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(switch.file("log"))
            .and_then(|mut log| writeln!(log, "{action}"))
            .map_err(|error| error.to_string())?;
        if disabled && switch.file("power-after-set").exists() {
            std::fs::rename(switch.file("power-after-set"), switch.file("power"))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

impl Switch {
    pub(in super::super) fn fake(directory: PathBuf) -> Self {
        Self {
            directory,
            lever: &Fake,
        }
    }
}

pub(super) fn selected(directory: PathBuf) -> Option<Switch> {
    match std::env::var(SELECTION).ok().as_deref() {
        Some("fake") => Some(Switch::fake(directory)),
        Some("real") => Some(Switch::system(directory)),
        _ => None,
    }
}
