MODEL_FIELDS = {"provider", "id", "ref", "reasoning", "thinkingLevels"}


def valid_result(result):
    if not isinstance(result, dict):
        return False
    if result.get("status") in ("unavailable", "rejected"):
        return set(result) == {"status", "message"} and isinstance(result["message"], str)
    if set(result) != {"status", "models", "warnings"} or result["status"] != "ok":
        return False
    if not isinstance(result["warnings"], list) or not all(isinstance(s, str) for s in result["warnings"]):
        return False
    return isinstance(result["models"], list) and all(
        isinstance(model, dict) and set(model) == MODEL_FIELDS
        and all(isinstance(model[key], str) for key in ("provider", "id", "ref"))
        and model["ref"] == f'{model["provider"]}/{model["id"]}'
        and type(model["reasoning"]) is bool
        and isinstance(model["thinkingLevels"], list)
        and all(isinstance(level, str) for level in model["thinkingLevels"])
        for model in result["models"]
    )
