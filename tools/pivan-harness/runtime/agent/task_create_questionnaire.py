PLANNING_MODEL = "planning-model"
IMPLEMENTATION_MODEL = "implementation-model"
AUTOSTART = "autostart"
CHOICES = (PLANNING_MODEL, IMPLEMENTATION_MODEL, AUTOSTART)
NO_START = "no-start"
YES_NO = [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]


def model_options(models):
    options = [{"value": "app-default", "label": "App default"}]
    shown = set()
    for model in models:
        if model["id"] != "default" and model["ref"] not in shown:
            shown.add(model["ref"])
            options.append({"value": model["ref"], "label": model["id"]})
    return options


def implementation_questions(options, omitted):
    if IMPLEMENTATION_MODEL in omitted and AUTOSTART in omitted:
        return []
    if IMPLEMENTATION_MODEL in omitted:
        return [{"id": "autostart", "label": "Autostart implementation",
                 "prompt": "Start implementation after planning with the stated model?", "options": YES_NO, "allowOther": False}]
    if AUTOSTART in omitted:
        return [{"id": "implementationModel", "label": "Implementation model",
                 "prompt": "Model for implementation after planning?", "options": options, "allowOther": True}]
    return [{"id": "implementation", "label": "Start implementation",
             "prompt": "Start implementation after planning? Choosing a model or App default starts it once the finalized ticket is eligible.",
             "options": [{"value": NO_START, "label": "Don't start"}, *options], "allowOther": True}]


def build_questionnaire(models, omitted=()):
    omitted = set(omitted)
    options = model_options(models)
    questions = [] if PLANNING_MODEL in omitted else [
        {"id": "planningModel", "label": "Planning model", "prompt": "Model for the planning session?",
         "options": options, "allowOther": True}]
    questions.extend(implementation_questions(options, omitted))
    return {"type": "pivan-questionnaire", "title": "Choose task launch settings", "questions": questions} if questions else None
