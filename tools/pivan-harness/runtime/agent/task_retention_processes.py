import os


def file_use(probe, paths, *, own_pins=()):
    prefixes = [str(path) for path in paths]
    pins = {str(path) for path in own_pins}
    files = probe(["lsof", "-nP", "-F", "fn" if pins else "n"]).splitlines()
    if f"p{os.getpid()}" not in files:
        raise ValueError("incomplete open-file ownership probe")
    pid, descriptor = None, ""
    for line in files:
        if line.startswith("p"):
            pid, descriptor = line[1:], ""
        elif line.startswith("f"):
            descriptor = line[1:]
        elif line.startswith("n/"):
            path = line[1:]
            if pid == str(os.getpid()) and descriptor.isdigit() and path in pins:
                continue
            if any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes):
                return "live process file/cwd use"
    return None
