use super::Power;

extern "C" {
    fn pivan_acquire_idle_sleep_assertion(id: *mut u32) -> i32;
    fn pivan_release_idle_sleep_assertion(id: u32) -> i32;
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
