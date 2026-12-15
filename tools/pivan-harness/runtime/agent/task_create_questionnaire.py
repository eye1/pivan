PLANNING_MODEL = "planning-model"
IMPLEMENTATION_MODEL = "implementation-model"
AUTOSTART = "autostart"
CHOICES = (PLANNING_MODEL, IMPLEMENTATION_MODEL, AUTOSTART)


RECENT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000


def model_options(models, uses, now_ms):
    recent = {(provider, model) for provider, model, stamp in uses if now_ms - RECENT_WINDOW_MS <= stamp <= now_ms}
    options = [{"value": "app-default", "label": "App default"}]
    shown = set()
    for model in models:
        identity = (model["provider"], model["id"])
        if model["id"] != "default" and identity in recent and model["ref"] not in shown:
            shown.add(model["ref"])
            options.append({"value": model["ref"], "label": model["id"]})
    return options


def build_questionnaire(models, uses, now_ms, omitted=()):
    options = model_options(models, uses, now_ms)
    questions = [
        {"id": "planningModel", "label": "Planning model", "prompt": "Model for the planning session?",
         "options": options, "allowOther": True},
        {"id": "implementationModel", "label": "Implementation model",
         "prompt": "Model for implementation (used only if autostart is Yes)?", "options": options, "allowOther": True},
        {"id": "autostart", "label": "Autostart implementation", "prompt": "Start implementation after planning?",
         "options": [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}], "allowOther": False},
    ]
    questions = [question for choice, question in zip(CHOICES, questions) if choice not in omitted]
    return {"type": "pivan-questionnaire", "title": "Choose task launch settings", "questions": questions} if questions else None
