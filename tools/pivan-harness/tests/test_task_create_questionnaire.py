import pytest
from task_create_questionnaire import build_questionnaire, newest_variants


def catalog(refs):
    return [dict(provider=provider, id=model, ref=f"{provider}/{model}")
            for provider, model in (ref.split("/", 1) for ref in refs.split())]


def test_catalog_keeps_eight_latest_variants_in_winner_order():
    models = catalog("""
        openai-codex/gpt-5.6-luna openai-codex/gpt-5.6-sol openai-codex/gpt-5.6-terra
        openai-codex/gpt-6-astra openai-codex/gpt-6-luna openai-codex/gpt-6-sol
        openai-codex/gpt-6.1-sol openai-codex/gpt-6.1-terra openai-codex/gpt-6.2-astra openai-codex/gpt-6.2-sol
        claude-code/default claude-code/claude-opus-5-5 claude-code/claude-fable-5-1 claude-code/claude-sonnet-5
        claude-code/claude-haiku-4-5-20251001 claude-code/claude-fable-5-2 claude-code/claude-sonnet-5-5
        claude-code/claude-haiku-5-5 claude-code/claude-opus-5 claude-code/claude-fable-5 claude-code/claude-opus-4-8
        claude-code/claude-opus-4-7 claude-code/claude-opus-4-6 claude-code/claude-sonnet-4-6
    """)
    block = build_questionnaire(models)
    planning, implementation, autostart = block["questions"]
    assert block["type"] == "pivan-questionnaire"
    assert [q["id"] for q in block["questions"]] == ["planningModel", "implementationModel", "autostart"]
    expected = catalog("""
        openai-codex/gpt-6-luna openai-codex/gpt-6.1-terra openai-codex/gpt-6.2-astra openai-codex/gpt-6.2-sol
        claude-code/claude-opus-5-5 claude-code/claude-fable-5-2 claude-code/claude-sonnet-5-5 claude-code/claude-haiku-5-5
    """)
    for question in (planning, implementation):
        assert question["allowOther"] is True
        assert question["options"] == [
            {"value": "app-default", "label": "App default"},
            *({"value": model["ref"], "label": model["id"]} for model in expected),
        ]
    assert autostart["allowOther"] is False
    assert autostart["options"] == [{"value": "yes", "label": "Yes"}, {"value": "no", "label": "No"}]


@pytest.mark.parametrize(("refs", "expected"), [
    pytest.param("a/model-2 a/model-10 a/model-9", "a/model-10", id="numeric-not-lexical"),
    pytest.param("a/model-2-20251001 a/model-2-20251002 a/model-2", "a/model-2-20251002", id="dated-suffix"),
    pytest.param("a/model-2 a/model-1 b/model-1", "a/model-2 b/model-1", id="provider-is-part-of-family"),
    pytest.param("a/model a/model-1 a/model-latest a/default", "a/model a/model-1 a/model-latest", id="unversioned-ids-and-default"),
    pytest.param("a/model-2.1 a/model-2-1", "a/model-2.1", id="equal-version-keeps-first"),
])
def test_variant_selection(refs, expected):
    assert [model["ref"] for model in newest_variants(catalog(refs))] == expected.split()
