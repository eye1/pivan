import re
import subprocess
import sys
from pathlib import Path

C = str(Path(__file__).resolve().parent.parent)
A, B = sys.argv[1:3]
g = lambda *a: subprocess.run(['git', '-C', C, *a], capture_output=True, text=True).stdout
R = [g('rev-parse', '--verify', '--quiet', r + '^{commit}').strip() for r in (A, B)]
if not all(R):
    sys.exit(f'commit not found: {A if not R[0] else B}')
A, B = R
print('comparing', A[:10], '->', B[:10], '(same commit)' if A == B else '')
nm = lambda t: re.sub(r'\s+', ' ', t)
roots = ['src-tauri/harness-skills/.agents/skills', 'src-tauri/harness-prompts', 'src-tauri/workspace-scaffold']
fs = [f for f in g('ls-tree', '-r', '--name-only', A, *roots).split('\n') if f.endswith('.md')]
allnew = nm(' '.join(g('show', f'{B}:{f}') for f in g('ls-tree', '-r', '--name-only', B, *roots).split('\n') if f.endswith('.md')))
pat = re.compile(r'\b(stop|stops|ask|asks|wait|clarif\w*|approv\w*|authori\w*|accept\w*|gate\w*|bypass\w*|never|override\w*|permission|operator|consent|escalat\w*|unless|must|require\w*)\b', re.I)
n = 0
for f in fs:
    o, w = g('show', f'{A}:{f}'), g('show', f'{B}:{f}')
    if o == w:
        continue
    W = nm(w)
    print('##', f.split('harness-')[-1].replace('skills/.agents/', ''), len(o.encode()), '->', len(w.encode()))
    for x in re.split(r'(?<=[.!?])\s+|\n+', o):
        x = nm(x).strip(' -')
        if len(x) > 15 and pat.search(x) and x not in W:
            n += 1
            print('  ', 'moved' if x in allnew else 'GONE ', x[:380])
print('total', n)
