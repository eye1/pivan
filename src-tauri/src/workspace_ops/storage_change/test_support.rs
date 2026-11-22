use super::*;

type DeleteEffect = fn(&Path) -> std::io::Result<()>;

thread_local! {
    pub(super) static DELETE_EFFECT: std::cell::Cell<Option<DeleteEffect>> = const { std::cell::Cell::new(None) };
}

pub(crate) fn with_delete_effect<R>(effect: DeleteEffect, run: impl FnOnce() -> R) -> R {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            DELETE_EFFECT.set(None);
        }
    }
    assert!(DELETE_EFFECT.replace(Some(effect)).is_none());
    let _reset = Reset;
    run()
}
