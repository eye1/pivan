PLANNING_MODEL = "planning-model"
IMPLEMENTATION_MODEL = "implementation-model"
AUTOSTART = "autostart"
CHOICES = (PLANNING_MODEL, IMPLEMENTATION_MODEL, AUTOSTART)


def build_questionnaire(models, omitted=()):
    options = [{"value": "app-default", "label": "App default"}]
    shown = set()
    for model in models:
        if model["id"] != "default" and model["ref"] not in shown:
            shown.add(model["ref"])
            options.append({"value": model["ref"], "label": model["id"]})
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
