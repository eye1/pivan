use super::Power;
use pivan_domain::keep_awake::lid::PowerSource;
use std::time::Duration;

extern "C" {
    fn clock_gettime_nsec_np(clock_id: libc::clockid_t) -> u64;
    fn pivan_acquire_idle_sleep_assertion(id: *mut u32) -> i32;
    fn pivan_release_idle_sleep_assertion(id: u32) -> i32;
    fn pivan_set_lid_sleep_disabled(disabled: bool) -> i32;
    fn pivan_power_source() -> i32;
    fn pivan_lid_watch(parent: i32, event: extern "C" fn(i32));
}

pub(super) const WATCH_READY: i32 = 0;
pub(super) const WATCH_STOP: i32 = 1;
pub(super) const WATCH_POWER: i32 = 2;
pub(super) const WATCH_DISTURBED: i32 = 3;
pub(super) const WATCH_SLEPT: i32 = 4;

pub(super) fn set_lid_sleep_disabled(disabled: bool) -> Result<(), String> {
    let result = unsafe { pivan_set_lid_sleep_disabled(disabled) };
    if result != 0 {
        return Err(format!(
            "macOS refused the lid-closed sleep switch ({result:#x})."
        ));
    }
    Ok(())
}

pub(super) fn power_source() -> PowerSource {
    match unsafe { pivan_power_source() } {
        1 => PowerSource::Ac,
        2 => PowerSource::Battery,
        3 => PowerSource::Ups,
        _ => PowerSource::Unknown,
    }
}

pub(super) fn watch(parent: u32, event: extern "C" fn(i32)) {
    if let Ok(parent) = i32::try_from(parent) {
        unsafe { pivan_lid_watch(parent, event) }
    }
}

pub(super) fn elapsed_including_sleep(_awake: Duration) -> Duration {
    Duration::from_nanos(unsafe { clock_gettime_nsec_np(libc::CLOCK_MONOTONIC_RAW) })
}

#[derive(Default)]
pub(super) struct Assertion(Option<u32>);

impl Power for Assertion {
    fn acquire(&mut self) -> Result<(), String> {
        if self.0.is_none() {
            let mut id = 0;
            let result = unsafe { pivan_acquire_idle_sleep_assertion(&mut id) };
            if result != 0 {
                return Err(format!("macOS could not keep the Mac awake ({result:#x})."));
            }
            self.0 = Some(id);
        }
        Ok(())
    }

    fn release(&mut self) -> Result<(), String> {
        if let Some(id) = self.0 {
            let result = unsafe { pivan_release_idle_sleep_assertion(id) };
            if result != 0 {
                return Err(format!(
                    "macOS could not release the keep-awake hold ({result:#x})."
                ));
            }
            self.0 = None;
        }
        Ok(())
    }
}

impl Drop for Assertion {
    fn drop(&mut self) {
        if let Err(error) = self.release() {
            eprintln!("[keep awake] {error}");
        }
    }
}
