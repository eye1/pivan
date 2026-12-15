from task_create_questionnaire import build_questionnaire

MODELS = [dict(provider=provider, id=model, ref=f"{provider}/{model}")
          for provider, model in (ref.split("/", 1) for ref in "a/model-1 a/default b/model-1 a/model-1 b/fresh".split())]
MODEL_OPTIONS = [
    {"value": "app-default", "label": "App default"},
    {"value": "a/model-1", "label": "model-1"},
    {"value": "b/model-1", "label": "model-1"},
    {"value": "b/fresh", "label": "fresh"},
]
START_OPTIONS = [{"value": "no-start", "label": "Don't start"}, *MODEL_OPTIONS]


def ids(block):
    return [question["id"] for question in block["questions"]]


def test_neither_implementation_choice_is_one_group_after_planning():
    block = build_questionnaire(MODELS)
    planning, implementation = block["questions"]
    assert block["type"] == "pivan-questionnaire"
    assert ids(block) == ["planningModel", "implementation"]
    assert planning["options"] == MODEL_OPTIONS and planning["allowOther"] is True
    assert implementation["options"] == START_OPTIONS
    assert implementation["allowOther"] is True
    assert "Start implementation after planning?" in implementation["prompt"]
    assert "finalized ticket is eligible" in implementation["prompt"]


def test_empty_catalog_keeps_dont_start_app_default_and_other():
    block = build_questionnaire([])
    implementation = block["questions"][1]
    assert implementation["options"] == [{"value": "no-start", "label": "Don't start"},
                                         {"value": "app-default", "label": "App default"}]
    assert implementation["allowOther"] is True


def test_stated_start_asks_only_for_the_model():
    block = build_questionnaire(MODELS, omitted={"autostart"})
    assert ids(block) == ["planningModel", "implementationModel"]
    implementation = block["questions"][1]
    assert implementation["options"] == MODEL_OPTIONS
    assert implementation["allowOther"] is True


def test_stated_model_asks_yes_or_no_without_model_options():
    block = build_questionnaire(MODELS, omitted={"implementation-model"})
    assert ids(block) == ["planningModel", "autostart"]
    autostart = block["questions"][1]
    assert autostart["options"] == [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]
    assert autostart["allowOther"] is False


def test_both_implementation_choices_stated_leave_no_implementation_question():
    block = build_questionnaire(MODELS, omitted={"implementation-model", "autostart"})
    assert ids(block) == ["planningModel"]


def test_planning_omitted_keeps_only_the_implementation_group():
    block = build_questionnaire(MODELS, omitted={"planning-model"})
    assert ids(block) == ["implementation"]
    assert block["questions"][0]["options"] == START_OPTIONS


def test_all_choices_stated_returns_no_block():
    assert build_questionnaire(MODELS, omitted={"planning-model", "implementation-model", "autostart"}) is None
