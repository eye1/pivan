import pytest
from task_create_questionnaire import build_questionnaire, model_options

NOW = 1_800_000_000_000
CUTOFF = NOW - 14 * 24 * 60 * 60 * 1000


def catalog(refs):
    return [dict(provider=provider, id=model, ref=f"{provider}/{model}")
            for provider, model in (ref.split("/", 1) for ref in refs.split())]


def test_both_model_questions_keep_recent_catalog_matches_in_catalog_order():
    models = catalog("a/model-1 a/model-2 a/default b/model-1 a/model-1 b/fresh")
    uses = [("b", "fresh", NOW), ("a", "model-1", CUTOFF), ("a", "model-1", NOW),
            ("a", "default", NOW), ("c", "model-2", NOW), ("a", "removed", NOW)]
    block = build_questionnaire(models, uses, NOW)
    planning, implementation, autostart = block["questions"]
    assert block["type"] == "pivan-questionnaire"
    assert [q["id"] for q in block["questions"]] == ["planningModel", "implementationModel", "autostart"]
    for question in (planning, implementation):
        assert question["allowOther"] is True
        assert question["options"] == [
            {"value": "app-default", "label": "App default"},
            {"value": "a/model-1", "label": "model-1"},
            {"value": "b/fresh", "label": "fresh"},
        ]
    assert autostart["allowOther"] is False
    assert autostart["options"] == [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]


@pytest.mark.parametrize(("stamp", "visible"), [
    pytest.param(CUTOFF - 1, False, id="before-window"),
    pytest.param(CUTOFF, True, id="inclusive-cutoff"),
    pytest.param(NOW, True, id="now"),
    pytest.param(NOW + 1, False, id="future"),
])
def test_rolling_window(stamp, visible):
    options = model_options(catalog("a/model"), [("a", "model", stamp)], NOW)
    assert [option["value"] for option in options] == ["app-default"] + (["a/model"] if visible else [])
