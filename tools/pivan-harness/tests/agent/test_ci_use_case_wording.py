import json
from pathlib import Path

import pytest

from change_size_rules import MeasureError, apply_script_output, default_rules, parse_rules_file
from repo_catalog_rules import verify


def rules_file_refusal(raw):
    with pytest.raises(MeasureError) as refused:
        parse_rules_file(raw)
    return str(refused.value)


def script_refusal(raw):
    return apply_script_output(default_rules(), ['a.ts'], raw)


def catalog_evidence_refusal():
    raw = (Path(__file__).parents[1] / 'fixtures/repo_catalogs/E0005.json').read_text()
    document = json.loads(raw)
    document['ciTargets'][0]['evidence'] = []
    return verify(json.dumps(document), 'repos.json')


@pytest.mark.parametrize('operation, expected', [
    pytest.param(lambda: rules_file_refusal(b'not json'), 'rules file is not valid JSON: Expecting value: line 1 column 1 (char 0)', id='rules-json'),
    pytest.param(lambda: rules_file_refusal(b'{}'), 'rules file schemaVersion is unknown', id='rules-version'),
    pytest.param(lambda: rules_file_refusal(b'{"schemaVersion":1,"rules":[{}]}'),
                 'rules file has an invalid rule entry', id='rule-entry'),
    pytest.param(lambda: rules_file_refusal(b'{"schemaVersion":1,"exclude":"*"}'),
                 'rules file exclude must be a list of globs', id='excludes'),
    pytest.param(lambda: rules_file_refusal(b'{"schemaVersion":1,"script":"/abs/run.py"}'),
                 'rules file script must be a repo-relative .py or .sh path', id='script-path'),
    pytest.param(lambda: script_refusal(b'not json'), 'rules script: output is not valid JSON in the documented format', id='script-json'),
    pytest.param(lambda: script_refusal(b'{"schemaVersion":7,"files":[]}'), 'rules script: unknown output schemaVersion', id='script-version'),
    pytest.param(lambda: script_refusal(b'{"schemaVersion":1,"files":[{}]}'), 'rules script: malformed file entry', id='script-entry'),
    pytest.param(lambda: script_refusal(b'x' * (1024 * 1024 + 1)), 'rules script: output too large', id='script-size'),
    pytest.param(lambda: verify('{', 'repos.json'), ['repos.json:1: invalid repository catalog: malformed JSON'], id='catalog-json'),
    pytest.param(lambda: verify('{}', 'repos.json'), ['repos.json:1: invalid repository catalog: unsupported schema or fields'], id='catalog-schema'),
    pytest.param(lambda: verify('{"schemaVersion":1,"schemaVersion":1,"repositories":[]}', 'repos.json'),
                 ['repos.json:1: invalid repository catalog: duplicate JSON key'], id='catalog-duplicate-key'),
    pytest.param(catalog_evidence_refusal, ['repos.json:1: invalid repository catalog: target evidence field is no longer supported; remove it'],
                 id='catalog-retired-evidence'),
])
def test_operator_wording(operation, expected):
    assert operation() == expected
