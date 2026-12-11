from __future__ import annotations

from collections.abc import Callable
import re
from typing import Any

PR_URL_RE = re.compile(r"^https://github\.com/[^/\s?#]+/[^/\s?#]+/pull/([0-9]+)$")


def normalize_single_line(value: str | None) -> str:
    return " ".join((value or "").split())


def format_lane(value: str | None) -> str:
    return {"Coding": "Implementation", "QA": "Validation", "Review/PR": "Delivery", "Integrate": "Delivery"}.get(value, value or "Implementation")


def normalize_pull_request(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("pull-request JSON must be an object")
    expected = {"number", "url", "state", "ci", "taskLink"}
    if not expected <= set(raw):
        raise SystemExit(f"pull-request JSON requires keys {sorted(expected)}")
    number = raw["number"]
    if number is not None and (not isinstance(number, int) or number < 1):
        raise SystemExit("pull-request number must be a positive integer or null")
    url = raw["url"]
    if url is not None and (not isinstance(url, str) or not PR_URL_RE.fullmatch(url)):
        raise SystemExit("pull-request URL must be a canonical GitHub PR URL or null")
    return dict(raw)


def repository_machine_value(value: Any, field: str) -> Any:
    sentinels = {"", "none", "n/a", "na", "pending", "not applicable", "unknown"}
    if value is not None and (not isinstance(value, str) or value.strip().lower() in sentinels):
        raise SystemExit(f"repository {field} must be an identifier or JSON null, not a prose sentinel")
    return value


def normalize_repository(raw: Any, *, new_values: bool = False) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("repository JSON must be an object")
    expected = {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}
    if not expected <= set(raw):
        raise SystemExit(f"repository JSON requires keys {sorted(expected)}")
    if not isinstance(raw["name"], str) or not raw["name"].strip():
        raise SystemExit("repository name must be non-empty")
    if not isinstance(raw["pullRequests"], list):
        raise SystemExit("repository pullRequests must be an array")
    if new_values:
        for field in ("baseBranch", "featureBranch", "deployTarget"):
            repository_machine_value(raw[field], field)
    return {
        **raw,
        "pullRequests": [normalize_pull_request(item) for item in raw["pullRequests"]],
    }


def omit_legacy_scheduler_deadline(metadata: dict[str, Any]) -> None:
    scheduler = metadata.get("scheduler")
    if isinstance(scheduler, dict):
        current_scheduler = dict(scheduler)
        current_scheduler.pop("deadline", None)
        metadata["scheduler"] = current_scheduler


def normalize_metadata(raw: Any, *, validate: Callable[..., None], profile: str = "strict", bookkeeping: bool = False) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.get("schemaVersion") != 1:
        raise SystemExit(
            "kanban.json is malformed or not schemaVersion 1; "
            "run pivan-harness kanban-json-validate for diagnostics"
        )
    try:
        validate(raw, profile=profile)
    except (ValueError, TypeError) as error:
        raise SystemExit(f"kanban.json schema validation failed: {error}") from error
    metadata = dict(raw)
    if not bookkeeping:
        omit_legacy_scheduler_deadline(metadata)
    return metadata


def pull_request_identity(pull_request: dict[str, Any]) -> tuple[int, str | None]:
    number, url = pull_request.get("number"), pull_request.get("url")
    if number is not None and (type(number) is not int or number < 1):
        raise SystemExit("pull-request identity number must be a positive integer")
    url_match = PR_URL_RE.fullmatch(url) if isinstance(url, str) else None
    if url is not None and (url_match is None or int(url_match.group(1)) < 1):
        raise SystemExit("pull-request identity URL must be a canonical GitHub PR URL with a positive number")
    url_number = int(url_match.group(1)) if url_match else None
    if number is None and url_number is None:
        raise SystemExit("pull-request identity required: supply --pr-number or --pr-url (number or url in JSON)")
    if number is not None and url_number is not None and number != url_number:
        raise SystemExit("conflicting pull-request identity: number does not agree with URL")
    return number if number is not None else url_number, url


def matching_pull_request_indexes(repository: dict[str, Any], pull_request: dict[str, Any]) -> list[int]:
    number, url = pull_request_identity(pull_request)
    matches = []
    for index, existing in enumerate(repository["pullRequests"]):
        existing_url = existing.get("url")
        url_match = PR_URL_RE.fullmatch(existing_url) if isinstance(existing_url, str) else None
        if (existing.get("number") == number or (url is not None and existing_url == url)
                or (url_match is not None and int(url_match.group(1)) == number)):
            existing_number, _ = pull_request_identity(existing)
            if existing_number != number or (url is not None and existing_url is not None and url != existing_url):
                raise SystemExit("conflicting pull-request identity: supplied identity contradicts the existing PR")
            matches.append(index)
    if len(matches) > 1:
        raise SystemExit("ambiguous pull-request identity: multiple matching PR records in the selected repository")
    return matches


def upsert_pull_request(repository: dict[str, Any], pull_request: dict[str, Any]) -> dict[str, Any]:
    matches = matching_pull_request_indexes(repository, pull_request)
    if matches:
        index = matches[0]
        merged = {**repository["pullRequests"][index], **pull_request}
        repository["pullRequests"][index] = merged
        return merged
    complete = {**dict.fromkeys(("number", "url", "state", "ci", "taskLink")), **pull_request}
    repository["pullRequests"].append(complete)
    return complete
