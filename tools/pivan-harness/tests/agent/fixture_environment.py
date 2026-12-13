SHELL_STARTUP_ENV_KEYS = frozenset({"BASH_ENV", "ENV"})


def ambient_session_env_keys(environment) -> list[str]:
    return [key for key in environment if key.startswith("PIVAN_") or key in SHELL_STARTUP_ENV_KEYS]
