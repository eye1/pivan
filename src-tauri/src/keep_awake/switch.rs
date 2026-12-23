#[cfg(any(debug_assertions, test))]
pub(super) mod fake;

use super::macos;
use pivan_domain::keep_awake::lid::PowerSource;
use std::{
    io::{ErrorKind, Write},
    path::PathBuf,
    time::Duration,
};

const CLEAR_ATTEMPTS: u32 = 10;
const CLEAR_PAUSE: Duration = Duration::from_millis(200);

pub(super) fn note(message: impl std::fmt::Display) {
    writeln!(std::io::stderr(), "[keep awake] {message}").ok();
}

pub(super) trait Lever: Sync {
    fn prefix(&self) -> &'static str;
    fn source(&self, switch: &Switch) -> PowerSource;
    fn write(&self, switch: &Switch, disabled: bool) -> Result<(), String>;
}

struct System;

impl Lever for System {
    fn prefix(&self) -> &'static str {
        "keep-awake-lid"
    }

    fn source(&self, _: &Switch) -> PowerSource {
        macos::power_source()
    }

    fn write(&self, _: &Switch, disabled: bool) -> Result<(), String> {
        macos::set_lid_sleep_disabled(disabled)
    }
}

#[derive(Clone)]
pub(super) struct Switch {
    directory: PathBuf,
    lever: &'static dyn Lever,
}

impl Switch {
    #[cfg(any(debug_assertions, test))]
    pub(super) fn configured(directory: PathBuf) -> Option<Self> {
        fake::selected(directory)
    }

    #[cfg(not(any(debug_assertions, test)))]
    pub(super) fn configured(directory: PathBuf) -> Option<Self> {
        Some(Self::system(directory))
    }

    fn system(directory: PathBuf) -> Self {
        Self {
            directory,
            lever: &System,
        }
    }

    pub(super) fn directory(&self) -> &std::path::Path {
        &self.directory
    }

    pub(super) fn file(&self, name: &str) -> PathBuf {
        self.directory
            .join(format!("{}.{name}", self.lever.prefix()))
    }

    pub(super) fn source(&self) -> PowerSource {
        self.lever.source(self)
    }

    pub(super) fn engage(&self) -> Result<(), String> {
        std::fs::create_dir_all(&self.directory)
            .and_then(|()| crate::atomic_file::replace(&self.file("marker"), &[]))
            .map_err(|error| error.to_string())?;
        self.lever.write(self, true)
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
            match self.lever.write(self, false) {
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
