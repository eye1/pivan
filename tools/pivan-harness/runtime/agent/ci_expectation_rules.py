import re

REPOSITORY = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
ACTION = "Save explicit CI setup in the selected epic repos.json through a reviewed task; refresh only on operator request."


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason + "; " + ACTION)


def validate_document(document, repository=None, base=None):
    require(isinstance(document, dict) and set(document) == {"schemaVersion", "repositories"}
            and type(document["schemaVersion"]) is int and document["schemaVersion"] == 2
            and isinstance(document["repositories"], list) and len(document["repositories"]) <= 100,
            "unsupported CI setup schema")
    seen, selected = set(), None
    fields = {"repository", "base", "hostedCi", "checks", "origin"}
    for record in document["repositories"]:
        require(isinstance(record, dict) and set(record) == fields, "unsupported CI setup record")
        require(isinstance(record["repository"], str) and REPOSITORY.fullmatch(record["repository"])
                and isinstance(record["base"], str) and record["base"] and not record["base"].startswith("-")
                and not any(c.isspace() for c in record["base"]), "invalid CI setup target")
        key = record["repository"].lower(), record["base"]
        require(key not in seen, "duplicate CI setup repository/base")
        seen.add(key)
        require(type(record["hostedCi"]) is bool and isinstance(record["checks"], list)
                and len(record["checks"]) <= 100 and bool(record["checks"]) == record["hostedCi"],
                "CI yes requires nonempty checks; CI no requires explicit false and empty checks")
        require(isinstance(record["origin"], str) and record["origin"] in {"operator-declared", "provider-discovered"},
                "CI setup provenance unavailable")
        contexts = set()
        for check in record["checks"]:
            require(isinstance(check, dict) and set(check) in (
                {"context", "appId"}, {"context", "statusCreatorId"}), "unsupported CI check/source shape")
            context = check["context"]
            require(isinstance(context, str) and context.strip() and context not in contexts,
                    "invalid/duplicate CI completion context")
            contexts.add(context)
            field = "appId" if "appId" in check else "statusCreatorId"
            producer = check[field]
            require((type(producer) is int and producer > 0) or
                    (field == "appId" and producer is None and record["origin"] == "provider-discovered"),
                    "CI completion check needs trusted producer binding")
        if repository is not None and key == (repository.lower(), base):
            selected = record
    require(repository is None or selected is not None, "saved CI setup absent for exact repository/base")
    return selected
