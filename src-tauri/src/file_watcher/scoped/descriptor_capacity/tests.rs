use super::*;

#[test]
fn finder_budget_reserves_high_vnodes_and_nonwatcher_headroom() {
    let limit = libc::rlimit {
        rlim_cur: 256,
        rlim_max: libc::RLIM_INFINITY,
    };
    assert_eq!(
        admitted_soft_limit(400, SPAWN_DESCRIPTOR_BOUNDARY, &limit, 65_536).unwrap(),
        10_896
    );
}

#[test]
fn adequate_capacity_is_never_lowered() {
    let limit = libc::rlimit {
        rlim_cur: 1_048_575,
        rlim_max: libc::RLIM_INFINITY,
    };
    assert_eq!(
        admitted_soft_limit(400, SPAWN_DESCRIPTOR_BOUNDARY, &limit, 65_536).unwrap(),
        limit.rlim_cur
    );
}

#[test]
fn hard_and_kernel_ceilings_both_bind_admission() {
    let limit = libc::rlimit {
        rlim_cur: 256,
        rlim_max: 512,
    };
    assert!(admitted_soft_limit(400, 3, &limit, 65_536).is_err());
    assert_eq!(admitted_soft_limit(8, 3, &limit, 65_536).unwrap(), 267);
    let unlimited_hard = libc::rlimit {
        rlim_cur: 256,
        rlim_max: libc::RLIM_INFINITY,
    };
    assert!(admitted_soft_limit(400, SPAWN_DESCRIPTOR_BOUNDARY, &unlimited_hard, 1024).is_err());
}

#[test]
fn overflow_is_refused_before_any_limit_change() {
    assert!(required_capacity(usize::MAX, SPAWN_DESCRIPTOR_BOUNDARY).is_err());
}
