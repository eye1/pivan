"""Fresh REST groups: sequential full readers, bounded latest-only fanout; no authority."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import re
import subprocess
import time
from urllib.parse import unquote, urlsplit

from branch_health_store import require

MAX_BATCH = 6
MAX_RESPONSE = 2 * 1024 * 1024
END = re.compile(rb"\nPIVAN-REST-END (\d{3}) (\S+)\n")


def validate_endpoints(endpoints):
    require(0 < len(endpoints) <= MAX_BATCH and len(set(endpoints)) == len(endpoints),
            'REST acquisition batch exceeds unique finite scope')
    for endpoint in endpoints:
        require(isinstance(endpoint, str) and endpoint.startswith('repos/')
                and not re.search(r'[\s"\\#]', endpoint)
                and not any(part in {'.', '..'} for part in unquote(urlsplit(endpoint).path).split('/')),
                'invalid REST acquisition endpoint')


class RestBatch:
    """One observation's configured credential, never persisted or put in argv."""
    def __init__(self):
        self.credential = None
        self.credential_error = None

    def token(self, deadline):
        if self.credential_error:
            raise ValueError(self.credential_error)
        if self.credential is None:
            remaining = deadline - time.monotonic()
            require(remaining > 0, "REST batch credential budget exhausted")
            try:
                result = subprocess.run(["gh", "auth", "token", "--hostname", "github.com"],
                    capture_output=True, text=True, timeout=min(10, remaining), check=False)
                token = result.stdout.strip()
                require(result.returncode == 0 and token and not re.search(r'[\s"\\]', token),
                        "configured GitHub credential unavailable for fresh REST batch")
                self.credential = token
            except (OSError, ValueError, subprocess.TimeoutExpired):
                # Never include credential-provider stderr or command input in diagnostics.
                self.credential_error = "configured GitHub credential unavailable for fresh REST batch"
                raise ValueError(self.credential_error) from None
        return self.credential

    def read_latest(self, endpoints, timeout):
        """At most three independent latest manifests, within one existing budget.

        Each response keeps its own byte framing/process; the sequential full
        readers are unchanged. The credential is acquired before worker admission.
        """
        validate_endpoints(endpoints)
        deadline = time.monotonic() + min(30, timeout)
        self.token(deadline)
        def one(endpoint):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return {endpoint: ValueError('Latest REST group budget exhausted')}
            return self.read([endpoint], remaining)
        results = {}
        with ThreadPoolExecutor(max_workers=min(3, len(endpoints))) as workers:
            for response in workers.map(one, endpoints):
                results.update(response)
        return results

    def read(self, endpoints, timeout):
        validate_endpoints(endpoints)
        deadline = time.monotonic() + min(30, timeout)
        require(timeout > 0, "REST acquisition budget exhausted")
        token = self.token(deadline)
        remaining = deadline - time.monotonic()
        require(remaining > 0, "REST acquisition budget exhausted")
        configs = []
        for endpoint in endpoints:
            configs.append("\n".join([
                'url = "https://api.github.com/' + endpoint + '"',
                'header = "Authorization: Bearer ' + token + '"',
                'header = "Accept: application/vnd.github+json"',
                'header = "X-GitHub-Api-Version: 2022-11-28"',
                'user-agent = "Pivan-protected-observation"',
                'proto = "=https"', 'globoff', 'path-as-is', 'silent', 'show-error',
                f'max-time = {remaining:.6f}', f'max-filesize = {MAX_RESPONSE}',
                'write-out = "\\nPIVAN-REST-END %{http_code} %{url_effective}\\n"',
            ]))
        try:
            # -q first disables ambient curl config. No redirects, retries, parallelism,
            # shell interpolation or credential-bearing argv/files. The parent bounds
            # the entire group, not merely each socket/transfer's inactivity time.
            result = subprocess.run(["curl", "-q", "--config", "-"], input="\nnext\n".join(configs).encode("utf-8"),
                capture_output=True, timeout=remaining, check=False)
            raw = result.stdout
        except subprocess.TimeoutExpired as error:
            raw = error.stdout or b""
        except OSError:
            raw = b""  # Per-scope unavailable, never a scalar replay or stale fallback.
        if isinstance(raw, str):
            raw = raw.encode("utf-8")  # Additive injected subprocess seam.
        # Frame bytes before decoding: one malformed UTF-8 response must neither
        # discard a complete valid sibling nor become valid through replacement.
        parts = END.split(raw)
        results = {}
        for index, endpoint in enumerate(endpoints):
            offset = index * 3
            try:
                require(len(parts) > offset + 2 and parts[offset + 1] == b"200"
                        and parts[offset + 2] == ("https://api.github.com/" + endpoint).encode("utf-8"),
                        "fresh REST acquisition incomplete, refused or detached")
                require(len(parts[offset]) <= MAX_RESPONSE, "REST response exceeds payload bound")
                value = json.loads(parts[offset].decode("utf-8"))
                require(isinstance(value, (dict, list)), "REST response shape unavailable")
                results[endpoint] = value
            except (ValueError, TypeError) as error:
                results[endpoint] = ValueError(str(error)[:300])
        return results
