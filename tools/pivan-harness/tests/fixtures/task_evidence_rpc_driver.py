#!/usr/bin/env python3
"""Disposable v3 script evidence/phase/Resume story; only Pi transport is fake.

Real app Start/Resume ownership, helpers, checks, Git and watcher projection.
No legacy native check/recovery engine or protocol is exercised or emulated.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone

REPO = Path(__file__).resolve().parents[4]


def append(path, value):
    with path.open('a') as stream:
        stream.write(json.dumps(value) + '\n')


def git(repo, *args):
    try:
        return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True, timeout=15)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f'Fixture git {args[0]} failed ({error.returncode}): {error.stderr.strip()}') from error


def prepare(root, *, explicit_phase=False):
    spec = importlib.util.spec_from_file_location('continuation_fixture', Path(__file__).with_name('task_continue_rpc_driver.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.prepare(root)
    workspace = root / 'workspace'
    task = Path((root / 'task-path').read_text())
    (workspace / 'AGENTS.md').write_text('# Disposable script-evidence smoke\nProvider transport only; no network or operator workspace.\n')
    source = root / 'source'
    source.mkdir()
    (source / 'validate.sh').write_text('grep -qx pass check-state\n')
    (source / 'smoke.sh').write_text('test -f validate.sh && grep -qx pass check-state\n')
    (source / 'check-state').write_text('fail\n' if explicit_phase else 'pass\n')
    (source / 'delivery-proof.txt').write_text('unrepaired\n')
    for args in [('init', '-b', 'main'), ('config', 'user.name', 'Fixture'), ('config', 'user.email', 'fixture@example.invalid'), ('add', '.'), ('commit', '-m', 'Disposable source baseline')]:
        git(source, *args)
    git(source, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    git(source, 'checkout', '-b', 'fixture-task')
    # URL identity is provider-fixture data, never fetched or pushed.
    git(source, 'remote', 'add', 'origin', 'https://github.com/fixture/fixture.git')
    # The base fixture has no metadata. Exercise actual app fresh-task defaults,
    # not a fixture-written v3 allowlist; Start creates metadata before helpers.
    assert not (task / 'kanban.json').exists(), 'Fresh fixture must have no preselected profile'
    (root / ('explicit-phase-smoke' if explicit_phase else 'durable-evidence-smoke')).touch()
    (root / 'bin/pi').unlink()
    (root / 'bin/pi').symlink_to(Path(__file__).resolve())
    git(workspace, 'add', '.')
    git(workspace, 'commit', '-m', 'Coordinated script-owned evidence fixture')


def rpc():
    workspace = Path(os.environ['PIVAN_WORKSPACE_ROOT']).resolve()
    assert (workspace / 'AGENTS.md').read_text().startswith('# Disposable script-evidence smoke')
    root = workspace.parent
    task = Path((root / 'task-path').read_text())
    assert task == workspace / 'epics/E9999-fixture/T0999-continuation'
    source = root / 'source'
    args = sys.argv[1:]
    session = Path(args[args.index('--session')+1]) if '--session' in args else root / ('resume-shell-'+uuid.uuid4().hex+'.jsonl')
    session.parent.mkdir(parents=True, exist_ok=True)
    if not session.exists():
        append(session, {'type':'session','version':3,'id':str(uuid.uuid4()),'timestamp':datetime.now(timezone.utc).isoformat(),'cwd':str(workspace)})
    append(root / 'rpc-shells.jsonl', {'pid':os.getpid(),'session':str(session),'task':str(task)})
    name = 'Script evidence fixture'
    model = {'id':'smoke','provider':'fixture','name':'No provider','contextWindow':200000,'maxTokens':4096,'reasoning':True,'input':['text'],'cost':{'input':0,'output':0,'cacheRead':0,'cacheWrite':0}}
    output = threading.Lock()
    running = threading.Event()
    worker_recorded = threading.Event()
    def emit(value):
        with output:
            print(json.dumps(value), flush=True)
    def cli(*args, required=True):
        environment = dict(os.environ)
        # Script facts/close deliberately have no notification channel. Original
        # native Resume ownership comes from the app, not this helper process.
        environment.pop('PIVAN_TASK_START_CHANNEL', None)
        result = subprocess.run([sys.executable,str(REPO/'tools/pivan-harness/cli.py'),'--workspace',str(workspace),*args],
            cwd=workspace,env=environment,capture_output=True,text=True,timeout=60)
        append(root/'helpers.jsonl', {'command':args[0],'code':result.returncode,'stdout':result.stdout,'stderr':result.stderr})
        if required and result.returncode:
            raise RuntimeError(f'{args[0]} failed; inspect fixture helpers.jsonl')
        return result
    def capture_stage(name):
        (root/f'{name}-kanban.json').write_bytes((task/'kanban.json').read_bytes())
        (root/'stage.json').write_text(json.dumps({'stage':name,'pid':os.getpid(),'session':str(session)}))
        deadline = time.monotonic()+180
        while not (root/f'release-{name}').exists():
            if time.monotonic()>deadline:
                raise RuntimeError(f'Capture stage {name} exceeded bounded wait')
            time.sleep(.1)
    def execute(message):
        try:
            emit({'type':'agent_start'})
            resumed = (root/'evidence-first-complete.json').exists()
            assert str(task) in message or (resumed and message == 'resume work')
            previous = json.loads((root/'evidence-original.json').read_text())['scheduler']['piSession'] if resumed else None
            deadline = time.monotonic()+15
            while True:
                scheduler = json.loads((task/'kanban.json').read_text())['scheduler']
                if scheduler['runState']=='running' and (not resumed or scheduler['piSession']!=previous):
                    break
                if time.monotonic()>deadline:
                    raise RuntimeError('Dispatcher startup not acknowledged')
                time.sleep(.05)
            admitted = json.loads((task/'kanban.json').read_text())
            assert admitted['schemaVersion'] == 3 and admitted['localValidation']['version'] == 2
            assert admitted['phaseDeclaredAt'] is not None
            if not resumed:
                (root/'app-created-default.json').write_text(json.dumps(admitted, indent=2)+'\n')
            if not worker_recorded.is_set():
                append(root/'workers.jsonl', {'pid':os.getpid(),'session':str(session),'task':str(task)})
                worker_recorded.set()
            cli('lock',str(task/'.lock'))
            aliases = workspace/'tmp/E9999/T0999/source-worktrees'
            aliases.mkdir(parents=True,exist_ok=True)
            if not (aliases/'fixture').exists():
                (aliases/'fixture').symlink_to(source)
            subprocess.run([sys.executable,str(REPO/'scripts/kanban_session_transition.py'),str(task),'--phase','qa','--repo','fixture',
                '--base-branch','main','--feature-branch','fixture-task','--next-action','Exercise script evidence','--evidence','Disposable source; no remote mutation'],check=True,capture_output=True,timeout=30)
            if (root/'explicit-phase-smoke').exists():
                explicit_phase_story(root,task,source,session,cli,capture_stage)
            else:
                durable_evidence_story(root,task,source,session,cli,capture_stage)
        except Exception as error:
            append(root/'errors.jsonl',{'error':str(error)})
            emit({'type':'error','message':str(error)})
        finally:
            running.clear()
            emit({'type':'agent_end','messages':[]})
            emit({'type':'agent_settled'})
            if (root/'phase-separation-complete.json').exists() or (root/'evidence-first-complete.json').exists():
                # Actual transport loss, not fabricated worker metadata.
                time.sleep(.25)
                os._exit(0)
    for line in sys.stdin:
        request=json.loads(line)
        kind,data=request.get('type'),{}
        if kind in ('switch_session','resume_session'):
            requested=Path(request['sessionPath'])
            expected=json.loads((task/'kanban.json').read_text())['scheduler']['piSessionPath']
            assert str(requested)==expected and requested.is_file()
            session=requested
            append(root/'session-switches.jsonl',{'pid':os.getpid(),'session':str(session),'command':kind})
            data={'cancelled':False}
        if kind=='set_session_name': name=request['name']
        if kind=='get_state': data={'sessionName':name,'sessionFile':str(session),'sessionId':session.stem,'isStreaming':running.is_set(),'model':model,'thinkingLevel':'medium','messageCount':0}
        elif kind=='get_available_models': data={'models':[model]}
        elif kind=='get_available_thinking_levels': data={'levels':['off','medium','high']}
        elif kind=='get_messages': data={'messages':[]}
        elif kind=='get_commands': data={'commands':[]}
        elif kind=='get_session_stats': data={'cost':0,'tokens':{'input':0,'output':0,'cacheRead':0,'cacheWrite':0,'total':0}}
        elif kind=='set_model': data=model
        emit({'type':'response','command':kind,'id':request.get('id'),'success':True,'data':data})
        if kind=='prompt':
            running.set()
            threading.Thread(target=execute,args=(request.get('message',''),),daemon=True).start()


def declare(task, cli, phase='qa', condition='working', complete=False):
    state=json.loads(cli('task-state','read',str(task),'--json').stdout)
    candidate=task.parents[2]/'tmp/E9999/T0999/candidate.md'
    text=state['checklist'].replace('🟡 Not started','🟡 In progress')
    candidate.write_text(text.replace('- [ ]','- [x]') if complete else text)
    cli('task-state','checkpoint',str(task),'--expected',state['token'],'--content-file',str(candidate),
        '--phase',phase,'--condition',condition,'--reason','Disposable evidence fixture condition',
        '--next-action','Complete disposable source story','--evidence','Actual script checks; original worker facts retained')
    return json.loads((task/'kanban.json').read_text())


def intent_declare(task, cli, phase='qa', condition='working'):
    cli('task-state','update',str(task),'--phase',phase,'--condition',condition,
        '--reason','Disposable evidence fixture condition','--evidence','Actual script checks; original worker facts retained')
    return json.loads((task/'kanban.json').read_text())


def explicit_phase_story(root,task,source,session,cli,capture_stage):
    before=declare(task,cli)  # Guarded arbitrary status activation, once only.
    item='Exercise native authority and remaining gates'
    cli('task-state','update',str(task),'--complete',item,'--next-action','Inspect intent watcher projection')
    after_item=json.loads((task/'kanban.json').read_text())
    assert after_item['phaseDeclaredAt']==before['phaseDeclaredAt']
    assert after_item['localValidation']==before['localValidation']
    assert '- [x] '+item in (task/'checklist.md').read_text()
    before=after_item
    capture_stage('phase-working')
    failed=cli('task-evidence','run',str(task),'--kind','final-validation','--repository','fixture','--','/bin/sh','validate.sh',required=False)
    assert failed.returncode==1
    blocked=intent_declare(task,cli,condition='blocked')
    assert blocked['scheduler']==before['scheduler']
    assert blocked['currentLane']=='QA' and blocked['substate']=='Blocked'
    capture_stage('phase-blocked')
    assert intent_declare(task,cli,'implementation')['localValidation']==blocked['localValidation']
    (source/'check-state').write_text('pass\n')
    git(source,'commit','-am','Repair real phase fixture')
    for kind,script in [('final-validation','validate.sh'),('smoke','smoke.sh')]:
        cli('task-evidence','run',str(task),'--kind',kind,'--repository','fixture','--','/bin/sh',script)
    after=intent_declare(task,cli)
    assert intent_declare(task,cli)['transitions']==after['transitions']
    for key in ('runId','attempt','piSession','piSessionPath','started'):
        assert before['scheduler'][key]==after['scheduler'][key]
    capture_stage('phase-return')
    (root/'phase-separation-complete.json').write_text(json.dumps({'pid':os.getpid(),'session':str(session),
        'runId':after['scheduler']['runId'],'publicCheckpoint':True,'publicIntent':True,
        'routineCalls':1,'routineSnapshotCalls':0,'routineCandidateFiles':0,
        'scriptFailedCheck':True,'phases':['QA','Coding','QA'],
        'reaffirmation':'no invented transition','nativeOwnership':'preserved'}))


def durable_evidence_story(root,task,source,session,cli,capture_stage):
    declare(task,cli)
    if (root/'evidence-first-complete.json').exists():
        before=json.loads((root/'evidence-original.json').read_text())
        current=json.loads((task/'kanban.json').read_text())
        assert current['localValidation']==before['localValidation']
        assert current['scheduler']['piSession']!=before['scheduler']['piSession']
        assert current['scheduler']['piSessionPath']==before['scheduler']['piSessionPath']
        assessment=json.loads(cli('task-evidence','assess',str(task),'--json').stdout)
        assert not assessment['blocked']
        capture_stage('evidence-resumed')
        finish_source_delivery(root,task,source,cli)
        capture_stage('evidence-closed')
        (root/'evidence-resume-complete.json').write_text(json.dumps({'session':str(session),'assessment':assessment,
            'historicalJournal':'unchanged across Resume','ordinaryResume':True,'sourceDelivery':'closed and inspected after cleanup'}))
        return
    scratch=task.parents[2]/'tmp/E9999/T0999'
    log=scratch/'actual-shell.log'
    command=['/bin/sh','validate.sh']
    with log.open('w') as output:
        subprocess.run(command,cwd=source,stdout=output,stderr=subprocess.STDOUT,check=True,timeout=30)
    report=scratch/'actual-report.json'
    report.write_text(json.dumps({'argv':command,'revision':git(source,'rev-parse','HEAD').stdout.strip(),'logPath':str(log),'outcome':'passed'}))
    cli('task-evidence','record',str(task),'--repository','fixture','--kind','final-validation','--report-file',str(report))
    cli('task-evidence','run',str(task),'--repository','fixture','--kind','smoke','--','/bin/sh','smoke.sh')
    assert not json.loads(cli('task-evidence','assess',str(task),'--json').stdout)['blocked']
    (root/'evidence-original.json').write_bytes((task/'kanban.json').read_bytes())
    capture_stage('evidence-passed')
    failed=cli('task-evidence','run',str(task),'--repository','fixture','--kind','smoke','--','/bin/sh','-c','exit 1',required=False)
    assert failed.returncode==1
    assessment=json.loads(cli('task-evidence','assess',str(task),'--json').stdout)
    assert [p['status'] for p in assessment['purposes']]==['passed','failed']
    capture_stage('evidence-failed')
    cli('task-evidence','run',str(task),'--repository','fixture','--kind','smoke','--','/bin/sh','smoke.sh')
    (root/'evidence-original.json').write_bytes((task/'kanban.json').read_bytes())
    (root/'evidence-first-complete.json').write_text(json.dumps({'session':str(session),'reportWithoutChannel':True,'helperExecution':True,'smokeFailurePreservesFinal':True}))


def finish_source_delivery(root,task,source,cli):
    scratch=task.parents[2]/'tmp/E9999/T0999'
    command=[sys.executable,'-c',"from pathlib import Path; assert Path('delivery-proof.txt').read_text() == 'repaired\\n'"]
    assert cli('task-evidence','run',str(task),'--repository','fixture','--kind','focused','--',*command,required=False).returncode==1
    failure=json.loads((task/'kanban.json').read_text())['localValidation']['observations'][-1]
    original=git(source,'rev-parse','HEAD').stdout.strip()
    (source/'delivery-proof.txt').write_text('repaired\n')
    git(source,'commit','-am','Repair actual source assertion after legitimate native Resume')
    for kind in ('final-validation','smoke'):
        cli('task-evidence','run',str(task),'--repository','fixture','--kind',kind,'--',*command)
    head=git(source,'rev-parse','HEAD').stdout.strip()
    facts=scratch/'facts-input.json'
    facts.write_text(json.dumps({'noSource':None,'repositories':{'fixture':{'revision':head,
        'releaseNotes':{'decision':'not-required','ref':'disposable source','rationale':'No shipped source'},
        'visualSmoke':{'decision':'not-applicable','ref':'source assertion helper','rationale':'Nonvisual disposable source; app separately inspected'}}}}))
    cli('task-delivery','record',str(task),'--facts-file',str(facts))
    cli('task-delivery','assess',str(task),'--action','publication','--source-root',str(source),'--base-branch','main','--feature-branch','fixture-task')
    merge=git(source,'commit-tree','HEAD^{tree}','-p',original,'-m','Provider fixture exact squash').stdout.strip()
    git(source,'update-ref','refs/remotes/origin/main',merge)
    proof=scratch/'provider-pr.json'
    url='https://github.com/fixture/fixture/pull/7'
    proof.write_text(json.dumps({'number':7,'url':url,'state':'MERGED','headRefName':'fixture-task','headRefOid':head,
        'baseRefName':'main','mergeCommit':{'oid':merge},'statusCheckRollup':[{'name':'Tests','status':'COMPLETED','conclusion':'SUCCESS'}]}))
    data=json.loads((task/'kanban.json').read_text())
    data['repositories'][0]['pullRequests']=[{'number':7,'url':url,'state':'MERGED','ci':'success','taskLink':str(task)}]
    (task/'kanban.json').write_text(json.dumps(data))
    declare(task,cli,complete=True)
    # A second recorded task PR cannot disappear by supplying only PR7 proof.
    data=json.loads((task/'kanban.json').read_text())
    second_url='https://github.com/fixture/fixture/pull/8'
    data['repositories'][0]['pullRequests'].append({'number':8,'url':second_url,'state':'OPEN','ci':'pending','taskLink':str(task)})
    (task/'kanban.json').write_text(json.dumps(data))
    checklist_before=(task/'checklist.md').read_bytes()
    pending=cli('kanban-terminal-state',str(task),'--pr-json',str(proof))
    assert 'RESULT: safe-to-continue' in pending.stdout and second_url in pending.stdout
    refused=cli('task-finalize',str(task),'--close-authorized','--pr-json',str(proof),required=False)
    assert refused.returncode != 0 and 'missing-pr-proof' in refused.stdout
    assert (task/'checklist.md').read_bytes()==checklist_before and not (task/'state'/'close-operation.json').exists()
    first=json.loads(proof.read_text())
    second={**first,'number':8,'url':second_url}
    data=json.loads((task/'kanban.json').read_text())
    data['repositories'][0]['pullRequests'][1].update(state='MERGED',ci='success')
    (task/'kanban.json').write_text(json.dumps(data))
    proof.write_text(json.dumps([first,second]))
    # Real enrolled workflow facts would register CI during ordinary finalization;
    # dry-run must leave task/summary/lock bytes untouched.
    first['statusCheckRollup'][0]['workflowName']='CI'
    dry_proof=scratch/'enrolled-dry-run-provider-pr.json'
    dry_proof.write_text(json.dumps([first,second]))
    # Only this read-only scenario enrolls workflow identity. Ordinary fixture
    # close uses the separately retained provider proof without a workflow, so
    # the live app cannot start real GitHub observation against fictional repos.
    # Public CLI regression tests separately prove real close registration.
    # Flush the checkpoint's derived summaries before taking the dry-run
    # baseline. App diagnostic logs are independent concurrent observations,
    # not task/CI/summary/lock/notification state owned by this command.
    cli('sync-progress','E9999-fixture','T0999')
    before={str(p):p.read_bytes() for p in task.parents[2].rglob('*') if p.is_file() and not {'.git','.pivan','.pivan-state-log','tmp'}.intersection(p.relative_to(task.parents[2]).parts)}
    (root/'dry-run-baseline.json').write_text(json.dumps({p:hashlib.sha256(content).hexdigest() for p,content in before.items()}))
    assert 'Closure: dry-run' in cli('task-finalize',str(task),'--close-authorized','--dry-run','--pr-json',str(dry_proof)).stdout
    changed=[p for p,content in before.items() if Path(p).read_bytes()!=content]
    assert not changed, f'Dry-run changed canonical files: {changed}'
    closed=cli('task-finalize',str(task),'--close-authorized','--pr-json',str(proof))
    assert 'Closure: closed' in closed.stdout
    assert failure in json.loads((task/'kanban.json').read_text())['localValidation']['observations']
    (scratch/'source-worktrees/fixture').unlink()
    for log in scratch.glob('evidence-*.log'): log.unlink()
    (task/'state'/'delivery-facts.json').unlink()
    before={name:(task/name).read_bytes() for name in ('checklist.md','kanban.json','state/close-operation.json','state/closure.json')}
    assert 'Closure: closed' in cli('task-finalize',str(task),'--close-authorized').stdout
    assert 'RESULT: close-eligible' in cli('kanban-terminal-state',str(task)).stdout
    assert before=={name:(task/name).read_bytes() for name in before}
    (root/'source-delivery-complete.json').write_text(json.dumps({'nativeResume':True,'failedCheckRetained':True,
        'repairRevision':head,'squashMerge':merge,'provider':'fixture transport only','closure':'closed',
        'notification':'channel intentionally unavailable to helpers; not a launch grant','cleanupReplay':'byte-identical',
        'omittedPrRefused':True,'completePrSet':[7,8],'enrolledDryRun':'byte-identical'}))


if __name__=='__main__':
    if len(sys.argv) in (3,4) and sys.argv[1]=='--prepare':
        variant=sys.argv[3] if len(sys.argv)==4 else '--durable-evidence'
        if variant not in ('--explicit-phase','--durable-evidence'):
            raise SystemExit('Only explicit-phase and durable-evidence fixtures are supported')
        prepare(Path(sys.argv[2]).resolve(),explicit_phase=variant=='--explicit-phase')
    elif '--version' in sys.argv: print('0.87.1')
    else: rpc()
