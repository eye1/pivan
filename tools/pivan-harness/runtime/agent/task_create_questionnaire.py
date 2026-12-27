PLANNING_MODEL = "planning-model"
AUTOSTART = "autostart"
CHOICES = (PLANNING_MODEL, AUTOSTART)
YES_NO = [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]


def model_options(models):
    options = [{"value": "app-default", "label": "App default"}]
    shown = set()
    for model in models:
        if model["id"] != "default" and model["ref"] not in shown:
            shown.add(model["ref"])
            options.append({"value": model["ref"], "label": model["id"]})
    return options


def build_questionnaire(models, omitted=(), *, duty_on=None):
    questions = [] if PLANNING_MODEL in omitted else [
        {"id": "planningModel", "label": "Planning model", "prompt": "Model for the planning session?",
         "options": model_options(models), "allowOther": True}]
    if duty_on is not False and AUTOSTART not in omitted:
        questions.append({"id": "autostart", "label": "Autostart implementation",
                          "prompt": "May the assistant or Duty start the task after checking the plan?",
                          "options": YES_NO, "allowOther": False})
    return {"type": "pivan-questionnaire", "title": "Choose task launch settings", "questions": questions} if questions else None
