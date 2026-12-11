import pytest

from ci_expectation_rules import validate_document
from saved_ci_fixtures import record


@pytest.mark.parametrize('check,origin,valid', [
    (dict(context='CI', appId=1), 'operator-declared', True),
    (dict(context='CI', statusCreatorId=7), 'operator-declared', True),
    (dict(context='CI', appId=None), 'provider-discovered', True),
    (dict(context='CI', appId=None), 'operator-declared', False),
    (dict(context='CI', statusCreatorId=None), 'provider-discovered', False),
    (dict(context='CI', appId=True), 'provider-discovered', False),
    (dict(context='CI', appId=0), 'provider-discovered', False),
])
def test_compact_producer_contract(check, origin, valid):
    value = record(checks=[check], origin=origin)
    value = {key: value[key] for key in ('repository', 'base', 'hostedCi', 'checks', 'origin')}
    document = {"schemaVersion": 2, "repositories": [value]}
    if valid:
        assert validate_document(document, 'example/fixture', 'main') == value
    else:
        with pytest.raises(RuntimeError):
            validate_document(document, 'example/fixture', 'main')
