//! Admit explicit vnode capacity inside this process's existing hard/kernel bounds.
// Darwin sys/syslimits.h OPEN_MAX bounds posix_spawn stdio file actions, not
// RLIMIT_NOFILE. Keep long-lived watcher descriptors above its low stdio range.
pub(super) const SPAWN_DESCRIPTOR_BOUNDARY: libc::c_int = 10_240;
const DESCRIPTOR_HEADROOM: libc::rlim_t = 256;

fn limits() -> Result<libc::rlimit, String> {
    let mut limit = unsafe { std::mem::zeroed() };
    // SAFETY: valid initialized output pointer; read-only process query.
    if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) } != 0 {
        return Err(format!(
            "Failed to read native descriptor capacity: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(limit)
}

fn kernel_ceiling() -> Result<libc::rlim_t, String> {
    let mut maximum: libc::c_int = 0;
    let mut length = std::mem::size_of_val(&maximum);
    // SAFETY: constant NUL-terminated name, valid output/size pointers; null new
    // value makes this a read-only query, never a system-wide limit mutation.
    let result = unsafe {
        libc::sysctlbyname(
            c"kern.maxfilesperproc".as_ptr(),
            (&mut maximum as *mut libc::c_int).cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    if result != 0 {
        return Err(format!(
            "Failed to read kernel descriptor capacity: {}",
            std::io::Error::last_os_error()
        ));
    }
    if length != std::mem::size_of_val(&maximum) || maximum <= 0 {
        return Err("Invalid kernel descriptor capacity".into());
    }
    Ok(maximum as libc::rlim_t)
}

pub(super) fn vnode_floor() -> Result<libc::c_int, String> {
    let ceiling = limits()?.rlim_max.min(kernel_ceiling()?);
    Ok(
        if ceiling > SPAWN_DESCRIPTOR_BOUNDARY as libc::rlim_t + DESCRIPTOR_HEADROOM {
            SPAWN_DESCRIPTOR_BOUNDARY
        } else {
            3
        },
    )
}

fn required_capacity(paths: usize, floor: libc::c_int) -> Result<libc::rlim_t, String> {
    libc::rlim_t::try_from(paths)
        .ok()
        .and_then(|count| count.checked_add(floor as libc::rlim_t))
        .and_then(|count| count.checked_add(DESCRIPTOR_HEADROOM))
        .ok_or_else(|| "Native descriptor capacity budget overflow".into())
}

fn admitted_soft_limit(
    paths: usize,
    floor: libc::c_int,
    limit: &libc::rlimit,
    kernel: libc::rlim_t,
) -> Result<libc::rlim_t, String> {
    let required = required_capacity(paths, floor)?;
    let ceiling = limit.rlim_max.min(kernel);
    if required > ceiling {
        return Err(format!(
            "Insufficient native descriptor capacity for {paths} watch paths: need {required}, hard/kernel ceiling {ceiling}"
        ));
    }
    Ok(required.max(limit.rlim_cur))
}

pub(super) fn ensure_capacity(paths: usize, floor: libc::c_int) -> Result<(), String> {
    let current = limits()?;
    let target = admitted_soft_limit(paths, floor, &current, kernel_ceiling()?)?;
    if target == current.rlim_cur {
        return Ok(());
    }
    let next = libc::rlimit {
        rlim_cur: target,
        rlim_max: current.rlim_max,
    };
    // SAFETY: valid input; increase only this process's insufficient soft limit
    // within its unchanged hard limit and the read-only kernel ceiling.
    if unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &next) } != 0 {
        return Err(format!(
            "Failed to admit native descriptor capacity {target}: {}",
            std::io::Error::last_os_error()
        ));
    }
    eprintln!(
        "[file_watcher] process descriptor capacity: soft={} -> {target} watch_paths={paths} vnode_floor={floor} hard_unchanged=true",
        current.rlim_cur
    );
    Ok(())
}

#[cfg(test)]
mod tests {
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
        assert!(
            admitted_soft_limit(400, SPAWN_DESCRIPTOR_BOUNDARY, &unlimited_hard, 1024).is_err()
        );
    }

    #[test]
    fn overflow_is_refused_before_any_limit_change() {
        assert!(required_capacity(usize::MAX, SPAWN_DESCRIPTOR_BOUNDARY).is_err());
    }
}
