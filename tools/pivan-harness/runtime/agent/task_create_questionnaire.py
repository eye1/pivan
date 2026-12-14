import re

PLANNING_MODEL = "planning-model"
IMPLEMENTATION_MODEL = "implementation-model"
AUTOSTART = "autostart"
CHOICES = (PLANNING_MODEL, IMPLEMENTATION_MODEL, AUTOSTART)


def newest_variants(models):
    winners = {}
    for index, model in enumerate(models):
        if model["id"] == "default":
            continue
        family, version = [], []
        for token in model["id"].split("-"):
            if re.fullmatch(r"[0-9]+(?:\.[0-9]+)*", token):
                version.extend(int(part) for part in token.split("."))
            else:
                family.append(token)
        variant = (model["provider"], tuple(family), bool(version))
        if variant not in winners or tuple(version) > winners[variant][0]:
            winners[variant] = (tuple(version), index, model)
    return [model for _, _, model in sorted(winners.values(), key=lambda entry: entry[1])]


def build_questionnaire(models, omitted=()):
    options = [{"value": "app-default", "label": "App default"}]
    options.extend({"value": model["ref"], "label": model["id"]} for model in newest_variants(models))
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
