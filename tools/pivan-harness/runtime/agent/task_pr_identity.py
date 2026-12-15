from urllib.parse import urlparse


def require(condition, message):
    if not condition:
        raise ValueError(message)


def repository_url(value):
    parsed = urlparse(value)
    require(parsed.scheme == "https" and parsed.netloc and not parsed.query and not parsed.fragment,
            "invalid repository URL")
    require(len(parsed.path.strip("/").split("/")) == 2 and not value.endswith("/"),
            "invalid repository owner/name")
    return value


def pr_url(value, repo):
    require(isinstance(value, str) and value.startswith(repo + "/pull/"), "PR repository mismatch")
    number = value[len(repo + "/pull/"):]
    require(number.isdigit() and int(number) > 0, "invalid PR URL")
    return int(number)


def validate_pr(item, repo, head, base, *, number=None):
    require(isinstance(item, dict), "PR metadata must be an object")
    url_number = pr_url(item.get("url"), repo)
    require(type(item.get("number")) is int and item["number"] == url_number, "PR number mismatch")
    if number is None:
        require(item.get("headRefName") == head and item.get("baseRefName") == base,
                "PR head/base mismatch")
    else:
        require(url_number == number, "PR number does not match --pr")
    require(item.get("state") in {"OPEN", "MERGED", "CLOSED"}, "unknown PR state")
    return item
