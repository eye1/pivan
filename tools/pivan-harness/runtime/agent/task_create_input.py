import json
import re

LIMIT = 32768
EPIC_ERROR = "epicId must identify an existing, unambiguous epic by ID (e.g. E0005) or exact folder name (e.g. E0005-pivan)"
BRIEF_ERROR = "brief must be nonblank, on one line without control characters, and at most 320 UTF-8 bytes"
FIELDS = {"epicId", "idea", "brief", "slug", "taskType", "frictionLookbackSessions", "planningOverrides", "autostartImplementation", "implementationOverrides"}
OVERRIDES = ("planningOverrides", "implementationOverrides")


class LocalError(ValueError):
    pass


def validate_model(model, key):
    if not isinstance(model, dict) or set(model) != {"provider", "id"}:
        raise ValueError(f"Invalid {key} model")
    for field, size in (("provider", 128), ("id", 256)):
        if not isinstance(model[field], str) or not re.fullmatch(r"[A-Za-z0-9._\-/:@+]{1," + str(size) + "}", model[field]):
            raise ValueError(f"Invalid {key} model identifier")


def model_refs(value):
    for key in OVERRIDES:
        model = (value.get(key) or {}).get("model")
        if isinstance(model, str):
            yield key, model


def resolve_model_refs(value, refs, models):
    normalized = dict(value)
    for key, ref in refs.items():
        match = max((model for model in models if model["ref"] == ref),
                    key=lambda model: len(model["provider"]), default=None)
        if match is None:
            raise LocalError(f"Local input validation failed: {key} model ref is not in the live catalog; choose a listed provider/id.")
        model = {"provider": match["provider"], "id": match["id"]}
        try:
            validate_model(model, key)
        except ValueError as error:
            raise LocalError("Local input validation failed: " + str(error)) from None
        normalized[key] = {**value[key], "model": model}
    return normalized


def validate_brief(brief: object) -> None:
    if brief is not None and (not isinstance(brief, str) or not brief.strip() or
                              re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]", brief) or len(brief.encode()) > 320):
        raise ValueError(BRIEF_ERROR)


def epic_id(selection):
    match = re.fullmatch(r"(E[0-9]{4})(?:-[A-Za-z0-9_.-]+)?", selection) if isinstance(selection, str) else None
    return match[1] if match else None


def validate(value, *, valid_slug, slug_error):
    if not isinstance(value, dict) or set(value) - FIELDS:
        raise ValueError("Expected a creation input object with only documented fields")
    selected = epic_id(value.get("epicId"))
    if selected is None:
        raise ValueError(EPIC_ERROR)
    if not isinstance(value.get("idea"), str) or not value["idea"].strip() or len(value["idea"].encode()) > 24000:
        raise ValueError("idea must be nonblank and at most 24000 UTF-8 bytes")
    validate_brief(value.get("brief"))
    slug = value.get("slug")
    if slug is not None and not valid_slug(slug):
        raise ValueError(slug_error)
    if "taskType" in value and (not isinstance(value["taskType"], str) or not 1 <= len(value["taskType"]) <= 128):
        raise ValueError("taskType must be a supported creator type or epic preset ID")
    if "autostartImplementation" in value and type(value["autostartImplementation"]) is not bool:
        raise ValueError("autostartImplementation must be Boolean")
    if "frictionLookbackSessions" in value and (type(value["frictionLookbackSessions"]) is not int or value["frictionLookbackSessions"] not in (5, 10, 20)):
        raise ValueError("frictionLookbackSessions must be 5, 10 or 20")
    if value.get("taskType") == "friction-scan" and "frictionLookbackSessions" not in value:
        raise ValueError("friction-scan requires frictionLookbackSessions")
    for key in OVERRIDES:
        selection = value.get(key)
        if selection is None:
            continue
        if not isinstance(selection, dict) or set(selection) - {"model", "thinkingLevel"}:
            raise ValueError(f"Invalid {key} shape")
        model = selection.get("model")
        if isinstance(model, str):
            if not re.fullmatch(r"[A-Za-z0-9._\-/:@+]{3,385}", model) or "/" not in model[1:-1]:
                raise ValueError(f"Invalid {key} model ref; expected provider/id")
        elif model is not None:
            validate_model(model, key)
        level = selection.get("thinkingLevel")
        if level is not None and (not isinstance(level, str) or not re.fullmatch(r"[A-Za-z0-9._\-/:@+]{1,64}", level)):
            raise ValueError(f"Invalid {key} thinkingLevel")
    if value.get("implementationOverrides") is not None and value.get("autostartImplementation") is not True:
        raise ValueError("implementationOverrides requires explicit autostartImplementation: true")
    return {**value, "epicId": selected}


def validate_request_input(value, request_id, *, valid_slug, slug_error):
    try:
        value = validate(value, valid_slug=valid_slug, slug_error=slug_error)
    except UnicodeError:
        raise LocalError("Local input validation failed: text must be valid UTF-8") from None
    except ValueError as error:
        raise LocalError("Local input validation failed: " + str(error)) from None
    for optional_hint in ("slug", "brief"):
        if value.get(optional_hint) is None:
            value.pop(optional_hint, None)
    if not re.fullmatch(r"[a-f0-9]{32}", request_id):
        raise LocalError("Local input validation failed: request-id must be 32 lowercase hex characters")
    return value


def request_payload(value, request_id, no_subscribe=False):
    payload = {"version": 1, "id": request_id, "input": value}
    if no_subscribe:
        payload["noSubscribe"] = True
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    if len(encoded) > LIMIT:
        raise LocalError("Local input validation failed: Creation request exceeds 32768 UTF-8 bytes")
    return payload


def decode_input(raw):
    if len(raw) > LIMIT:
        raise LocalError("Local input size error: Input exceeds 32768 bytes; no request published by this invocation")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeError:
        raise LocalError("Local input encoding error: expected UTF-8 JSON; no request published by this invocation") from None
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        reasons = {
            "Expecting value", "Extra data", "Expecting property name enclosed in double quotes",
            "Expecting ':' delimiter", "Expecting ',' delimiter", "Invalid \\uXXXX escape",
        }
        reason = error.msg if error.msg in reasons else "invalid JSON syntax"
        if error.msg.startswith("Invalid control character"):
            reason = "unescaped control character (such as a literal newline) in a string"
        elif error.msg.startswith("Unterminated string"):
            reason = "unterminated string"
        raise LocalError(
            f"Local input error: invalid input JSON: {reason}; line {error.lineno}, column {error.colno}. "
            "Serialize/escape strings (including newlines) with a JSON serializer such as Python json.dumps, "
            "then validate the file. No request published by this invocation."
        ) from None
    except (ValueError, RecursionError):
        raise LocalError("Local input JSON decoding limit exceeded; simplify nesting or numeric values and validate the file. No request published by this invocation.") from None
