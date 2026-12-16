pub(super) const SPAWN_DESCRIPTOR_BOUNDARY: libc::c_int = 10_240;
const DESCRIPTOR_HEADROOM: libc::rlim_t = 256;

fn limits() -> Result<libc::rlimit, String> {
    let mut limit = unsafe { std::mem::zeroed() };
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
    libc::rlim_t::try_from(maximum).or(Err("Invalid kernel descriptor capacity".into()))
}

pub(super) fn vnode_floor() -> Result<libc::c_int, String> {
    let ceiling = limits()?.rlim_max.min(kernel_ceiling()?);
    Ok(
        if ceiling
            > libc::rlim_t::from(SPAWN_DESCRIPTOR_BOUNDARY.unsigned_abs()) + DESCRIPTOR_HEADROOM
        {
            SPAWN_DESCRIPTOR_BOUNDARY
        } else {
            3
        },
    )
}

fn required_capacity(paths: usize, floor: libc::c_int) -> Result<libc::rlim_t, String> {
    let overflow = "Native descriptor capacity budget overflow";
    let floor = libc::rlim_t::try_from(floor).or(Err(overflow))?;
    libc::rlim_t::try_from(paths)
        .ok()
        .and_then(|count| count.checked_add(floor))
        .and_then(|count| count.checked_add(DESCRIPTOR_HEADROOM))
        .ok_or_else(|| overflow.into())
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
pub(super) mod test_support;
#[cfg(test)]
mod tests;
