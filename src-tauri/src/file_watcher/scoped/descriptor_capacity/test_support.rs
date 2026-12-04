use super::*;

pub(in crate::file_watcher) fn fixture_ceiling(hard: libc::rlim_t) -> libc::rlim_t {
    hard.min(kernel_ceiling().unwrap())
}

pub(in crate::file_watcher) fn expects_high_vnodes(ceiling: libc::rlim_t) -> bool {
    ceiling > SPAWN_DESCRIPTOR_BOUNDARY as libc::rlim_t + DESCRIPTOR_HEADROOM
}

pub(in crate::file_watcher::scoped) fn representative_path_count() -> usize {
    let ceiling = fixture_ceiling(limits().unwrap().rlim_max);
    let reserve = required_capacity(0, vnode_floor().unwrap()).unwrap();
    let paths = ceiling.saturating_sub(reserve).min(11_001);
    assert!(
        paths >= 401,
        "insufficient capacity for a representative fixture: {ceiling}"
    );
    paths as usize
}
