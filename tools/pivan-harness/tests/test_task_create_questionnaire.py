from task_create_questionnaire import build_questionnaire


def ids(block):
    return [question["id"] for question in block["questions"]] if block else []


def test_model_choices_offer_default_and_distinct_live_refs():
    block = build_questionnaire([
        {"id": "default", "ref": "fixture/default"},
        {"id": "planner", "ref": "fixture/planner"},
        {"id": "planner", "ref": "fixture/planner"},
    ], omitted=["autostart"])
    assert ids(block) == ["planningModel"]
    assert block["questions"][0]["options"] == [
        {"value": "app-default", "label": "App default"},
        {"value": "fixture/planner", "label": "planner"},
    ]


def test_stated_choices_do_not_repeat():
    assert build_questionnaire([], omitted=["planning-model", "autostart"]) is None
    row, = build_questionnaire([], omitted=["planning-model"])["questions"]
    assert row["id"] == "autostart"
    assert [option["value"] for option in row["options"]] == ["yes", "no"]
