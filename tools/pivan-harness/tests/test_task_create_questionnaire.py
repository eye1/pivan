from task_create_questionnaire import build_questionnaire


def test_filtered_catalog_keeps_order_and_both_fallback_choices():
    refs = "a/model-1 a/default b/model-1 a/model-1 b/fresh"
    models = [dict(provider=provider, id=model, ref=f"{provider}/{model}")
              for provider, model in (ref.split("/", 1) for ref in refs.split())]
    block = build_questionnaire(models)
    planning, implementation, autostart = block["questions"]
    assert block["type"] == "pivan-questionnaire"
    assert [q["id"] for q in block["questions"]] == ["planningModel", "implementationModel", "autostart"]
    for question in (planning, implementation):
        assert question["allowOther"] is True
        assert question["options"] == [
            {"value": "app-default", "label": "App default"},
            {"value": "a/model-1", "label": "model-1"},
            {"value": "b/model-1", "label": "model-1"},
            {"value": "b/fresh", "label": "fresh"},
        ]
    assert autostart["allowOther"] is False
    assert autostart["options"] == [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]
