use super::macos;
use pivan_domain::keep_awake::lid::PowerSource;
use std::{
    io::{ErrorKind, Write},
    path::PathBuf,
    time::Duration,
};

pub(super) const SELECTION: &str = "PIVAN_KEEP_AWAKE_LID";
const CLEAR_ATTEMPTS: u32 = 10;
const CLEAR_PAUSE: Duration = Duration::from_millis(200);

pub(super) fn note(message: impl std::fmt::Display) {
    writeln!(std::io::stderr(), "[keep awake] {message}").ok();
}

#[derive(Clone)]
pub(super) struct Switch {
    directory: PathBuf,
    fake: bool,
}

impl Switch {
    pub(super) fn configured(directory: PathBuf) -> Option<Self> {
        let development = cfg!(any(debug_assertions, test));
        match std::env::var(SELECTION).ok().as_deref() {
            Some("fake") if development => Some(Self::fake(directory)),
            selection if selection == Some("real") || !development => Some(Self {
                directory,
                fake: false,
            }),
            _ => None,
        }
    }

    pub(super) fn fake(directory: PathBuf) -> Self {
        Self {
            directory,
            fake: true,
        }
    }

    pub(super) fn directory(&self) -> &std::path::Path {
        &self.directory
    }

    pub(super) fn file(&self, name: &str) -> PathBuf {
        let prefix = if self.fake {
            "keep-awake-lid-fake"
        } else {
            "keep-awake-lid"
        };
        self.directory.join(format!("{prefix}.{name}"))
    }

    pub(super) fn source(&self) -> PowerSource {
        if !self.fake {
            return macos::power_source();
        }
        match std::fs::read_to_string(self.file("power")).as_deref() {
            Ok("battery") => PowerSource::Battery,
            Ok("ups") => PowerSource::Ups,
            Ok("unknown") => PowerSource::Unknown,
            _ => PowerSource::Ac,
        }
    }

    fn write(&self, disabled: bool) -> Result<(), String> {
        if !self.fake {
            return macos::set_lid_sleep_disabled(disabled);
        }
        let action = if disabled { "set" } else { "clear" };
        if self.file(&format!("refuse-{action}")).exists() {
            return Err(format!("the fake switch refused to {action}"));
        }
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.file("log"))
            .and_then(|mut log| writeln!(log, "{action}"))
            .map_err(|error| error.to_string())?;
        if disabled && self.file("power-after-set").exists() {
            std::fs::rename(self.file("power-after-set"), self.file("power"))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    pub(super) fn engage(&self) -> Result<(), String> {
        std::fs::create_dir_all(&self.directory)
            .and_then(|()| crate::atomic_file::replace(&self.file("marker"), &[]))
            .map_err(|error| error.to_string())?;
        self.write(true)
    }

    fn marked(&self) -> bool {
        !matches!(
            std::fs::symlink_metadata(self.file("marker")),
            Err(error) if error.kind() == ErrorKind::NotFound
        )
    }

    pub(super) fn disengage(&self) -> bool {
        if !self.marked() {
            return true;
        }
        for attempt in 1..=CLEAR_ATTEMPTS {
            match self.write(false) {
                Ok(()) => {
                    if let Err(error) = std::fs::remove_file(self.file("marker")) {
                        note(format_args!("Could not remove the lid marker: {error}"));
                    }
                    return true;
                }
                Err(error) if attempt == CLEAR_ATTEMPTS => note(error),
                Err(_) => std::thread::sleep(CLEAR_PAUSE),
            }
        }
        false
    }
}
