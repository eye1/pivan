import json
from pathlib import Path

import pytest

from change_size_rules import (
    MAX_RENAMES, MeasureError, PatchTally, Rules, aggregate, apply_script_output, default_classify,
    default_rules, empty_counts, format_character_delta, glob_match, parse_raw, parse_rules_file, render_markdown,
)


VECTORS = json.loads((Path(__file__).resolve().parents[4] / 'test-fixtures/change-size-format.json').read_text())


@pytest.mark.parametrize('case', VECTORS, ids=lambda case: case['name'])
def test_compact_character_format(case):
    assert format_character_delta({'charsAdded': case['added'], 'charsRemoved': case['removed']}) == case['text']


@pytest.mark.parametrize('pattern, path, matches', [
    ('**/package-lock.json', 'package-lock.json', True),
    ('**/package-lock.json', 'nested/a/package-lock.json', True),
    ('src/*.ts', 'src/nested/x.ts', False),
    ('src/**/*.ts', 'src/nested/x.ts', True),
    ('src/?.ts', 'src/x.ts', True),
    ('src/?.ts', 'src/xy.ts', False),
    ('docs/[spec].md', 'docs/[spec].md', True),
    ('docs/x.md', 'docs/x.md\n', False),
])
def test_glob(pattern, path, matches):
    assert glob_match(pattern, path) is matches


@pytest.mark.parametrize('path, category, language', [
    ('src/app.tsx', 'production', 'TypeScript'), ('src-tauri/src/lib.rs', 'production', 'Rust'),
    ('src-tauri/src/test_support.rs', 'test', 'Rust'),
    ('src-tauri/crates/pivan-domain/src/test_support/mod.rs', 'test', 'Rust'),
    ('src-tauri/src/test_support/nested/setup.rs', 'test', 'Rust'),
    ('src-tauri/src/test_supporting.rs', 'production', 'Rust'),
    ('tools/pivan-harness/runtime/agent/x.py', 'production', 'Python'),
    ('src/__tests__/app.test.ts', 'test', 'TypeScript'), ('tools/pivan-harness/tests/test_x.py', 'test', 'Python'),
    ('docs/guide.md', 'docs', 'Markdown'), ('release-notes/unreleased/T1-x.md', 'release-notes', 'Markdown'),
    ('src-tauri/harness-skills/.agents/skills/a/SKILL.md', 'shipped-guidance', 'Markdown'),
    ('src-tauri/harness-prompts/p.md', 'shipped-guidance', 'Markdown'),
    ('package-lock.json', 'generated', 'JSON'), ('src-tauri/Cargo.lock', 'generated', 'Lockfile'),
    ('.github/workflows/ci.yml', 'supporting', 'YAML'), ('scripts/run.sh', 'supporting', 'Shell'),
    ('odd/file.zzz', 'supporting', 'other'), ('Dockerfile', 'supporting', 'Dockerfile'),
    ('nested/Makefile', 'supporting', 'Makefile'), ('.py', 'supporting', 'other'),
    ('src/upper.TS', 'production', 'TypeScript'),
])
def test_default_path_classification(path, category, language):
    assert default_classify(path) == (category, language)


def repo_rules():
    raw = b'{"schemaVersion":1,"rules":[{"glob":"**/*.ts","category":"test"},{"glob":"src/a.ts","category":"docs","language":"X"}],"exclude":["src/gen/**"],"script":"tools/script.py"}'
    overrides, excludes, script = parse_rules_file(raw)
    assert (overrides, excludes, script) == ([('**/*.ts', 'test', None), ('src/a.ts', 'docs', 'X')],
                                             ['src/gen/**'], 'tools/script.py')
    return Rules('repo', '1', overrides, excludes, script, {'used': False, 'reason': None})


@pytest.mark.parametrize('path, expected', [
    ('src/gen/d.ts', ('generated', 'TypeScript')), ('src/a.ts', ('test', 'TypeScript')),
    ('src/b.rs', ('production', 'Rust')), ('src/gen/from-script.ts', ('docs', 'Script')),
])
def test_classification_precedence(path, expected):
    rules = repo_rules()
    scripted = 'src/gen/from-script.ts'
    payload = {'schemaVersion': 1, 'files': [
        {'path': scripted, 'category': 'docs', 'language': 'Script'}, {'path': 'unlisted.ts', 'category': 'test'},
    ]}
    assert apply_script_output(rules, [scripted], json.dumps(payload).encode()) is None
    assert rules.overrides == {scripted: ('docs', 'Script')}
    assert rules.classify(path) == expected


@pytest.mark.parametrize('raw', [b'not json', b'[]', b'{"schemaVersion":99}',
    b'{"schemaVersion":1,"rules":[{"glob":"a","category":"bogus"}]}', b'{"schemaVersion":1,"exclude":"*"}',
    b'{"schemaVersion":1,"script":"/abs/run.py"}', b'{"schemaVersion":1,"script":"../run.py"}',
    b'{"schemaVersion":1,"script":"tools/run.rs"}'])
def test_rules_file_refusal(raw):
    with pytest.raises(MeasureError):
        parse_rules_file(raw)


@pytest.mark.parametrize('kind, paths, old_mode, new_mode, old, new', [
    ('A', b'new\0', '000000', '100644', 'new', 'new'),
    ('D', b'old\0', '100644', '000000', 'old', 'old'),
    ('M', b'a\tfile\n\xff\0', '100644', '100755', 'a\tfile\n�', 'a\tfile\n�'),
    ('R090', b'old\0new\0', '100644', '100644', 'old', 'new'),
    ('C100', b'old\0copy\0', '100644', '100644', 'old', 'copy'),
    ('M', b'vendor/mod\0', '160000', '160000', 'vendor/mod', 'vendor/mod'),
])
def test_raw_diff_records(kind, paths, old_mode, new_mode, old, new):
    raw = f':{old_mode} {new_mode} 0000000 deadbee {kind}\0'.encode() + paths
    assert parse_raw(b'') == []
    assert parse_raw(raw) == [{'kind': kind[0], 'old': old, 'path': new, 'oldMode': old_mode, 'newMode': new_mode}]


@pytest.mark.parametrize('binary_marker', [b'Binary files differ', b'GIT binary patch'])
def test_patch_tally_counts_hunks_only_and_ignores_binary_body(binary_marker):
    files = [{**empty_counts(), 'binary': False}, {**empty_counts(), 'binary': False}]
    tally = PatchTally(files)
    for line in (b'+ignored before diff', b'diff --git a/x b/x', b'--- header', b'+++ header', b'@@ -1 +1 @@',
                 b'-a b  \n', b'+c \t\xffd\n', b'\\ No newline at end of file', b'diff --git a/y b/y',
                 binary_marker, b'@@ -1 +1 @@', b'+ignored binary'):
        tally.accept(line)
    assert tally.index == 1
    assert files == [{**empty_counts(), 'binary': False, 'linesAdded': 1, 'linesRemoved': 1,
                      'charsAdded': 3, 'charsRemoved': 2}, {**empty_counts(), 'binary': True}]


def change(path, category, language, *, added=0, removed=0, ca=0, cr=0, kind='M', old=None, binary=False):
    return {'path': path, 'old': old or path, 'category': category, 'language': language,
            'kind': kind, 'binary': binary, 'linesAdded': added, 'linesRemoved': removed,
            'charsAdded': ca, 'charsRemoved': cr}


def metadata(*, fallback=None):
    return {'baseCommit': 'a' * 40, 'mergeCommit': 'b' * 40, 'rulesSource': 'default', 'rulesVersion': 'default-1',
            'fallback': default_rules(fallback).fallback}


def test_totals_keep_raw_units_and_rank_rename_sample_by_path():
    renames = [change(f'src/{i:03}.ts', 'production', 'TypeScript', added=i, ca=i * 4, kind='R', old=f'old-{i}')
               for i in range(MAX_RENAMES + 2)]
    result = aggregate([change('package-lock.json', 'generated', 'JSON', added=3, ca=13),
                        change('image.jpg', 'supporting', 'other', binary=True), *reversed(renames)], True, metadata())
    lines = sum(range(len(renames)))
    assert result['totals'] == {
        'headline': {**empty_counts(), 'files': len(renames) + 1, 'linesAdded': lines, 'charsAdded': lines * 4},
        'all': {**empty_counts(), 'files': len(renames) + 2, 'linesAdded': lines + 3, 'charsAdded': lines * 4 + 13},
    }
    assert [category['id'] for category in result['categories']] == ['production', 'supporting', 'generated']
    assert result['renameCount'] == len(renames) and result['binaryFiles'] == 1 and result['truncated']
    assert [item['to'] for item in result['renames']] == [item['path'] for item in renames[:MAX_RENAMES]]
    assert result['renames'][1] == {'from': 'old-1', 'to': 'src/001.ts', 'category': 'production',
                                    'linesAdded': 1, 'linesRemoved': 0, 'charsAdded': 4, 'charsRemoved': 0}


HEADER = '''<!-- pivan-change-size:v1 -->
### Change size

| Category | Files | Lines | Characters |
| --- | ---: | ---: | ---: |
'''


@pytest.mark.parametrize('changes, truncated, fallback, expected', [
    pytest.param([
        change('src/a.ts', 'production', 'TypeScript', added=1, removed=1, ca=5200, cr=320),
        change('src/b.rs', 'production', 'Rust', added=1, removed=1, ca=2279, cr=813),
        change('package-lock.json', 'generated', 'JSON', added=1, ca=2500),
    ], False, 'rules script: timed out', '''| Production code | 2 | +2 / −2 | +7.5k / −1.1k |
|   ↳ Rust | 1 | +1 / −1 | +2.3k / −813 |
|   ↳ TypeScript | 1 | +1 / −1 | +5.2k / −320 |
| Lockfiles / generated (excluded from total) | 1 | +1 / −0 | +2.5k / −0 |
|   ↳ JSON | 1 | +1 / −0 | +2.5k / −0 |
| **Total (excluding lockfiles / generated)** | **2** | **+2 / −2** | **+7.5k / −1.1k** |

_Whitespace-only changes are ignored. Characters exclude whitespace._
_Rules: default (version default-1); fell back to defaults — rules script: timed out. Measured `aaaaaaaaaaaa`..`bbbbbbbbbbbb` by Pivan; informational only._
''', id='mixed-languages-and-fallback'),
    pytest.param([change('x.bin', 'supporting', 'other', kind='R', old='before.bin', binary=True)], True, None,
                 '''| Supporting / tooling | 1 | +0 / −0 | +0 / −0 |
| **Total (excluding lockfiles / generated)** | **1** | **+0 / −0** | **+0 / −0** |

_Whitespace-only changes are ignored. Characters exclude whitespace._
_1 renamed file(s) are counted once, not as delete + add._
_1 binary or submodule file(s) are counted as files only._
_Very large change: figures are truncated and incomplete._
_Rules: default (version default-1). Measured `aaaaaaaaaaaa`..`bbbbbbbbbbbb` by Pivan; informational only._
''', id='truncated-rename-and-binary'),
])
def test_comment_exact_bytes(changes, truncated, fallback, expected):
    result = aggregate(changes, truncated, metadata(fallback=fallback))
    assert render_markdown(result).encode() == (HEADER + expected).encode()
