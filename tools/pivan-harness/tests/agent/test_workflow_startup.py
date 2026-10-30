"""Workflow startup repair needs positive identity, complete jobs and actual coverage."""
import copy
import json
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import real_ci_incidents, workflow_startup

mod = remote.mod
FAILED = 39450892732
REPAIR = 39453555508


def query_for(data):
    return lambda args: real_ci_incidents.query(args, data['responses'])


def test_startup_repair_preserves_id_raw_failure_controls_and_registration(tmp_path):
    data = workflow_startup.load()
    task = workflow_startup.setup(tmp_path, dataset=data)['T1378']
    path = task/'kanban.json'
    before = json.loads(path.read_text())
    request = copy.deepcopy(before['remoteCi']['activeRequests'][0])
    with patch.object(mod, '_gh_json', side_effect=query_for(data)) as query:
        result = mod.observe_kanban(path)
        assert (result['active'], result['failed'], result['resolved']) == (0, 0, 1), result
        after = json.loads(path.read_text())
        assert {k:v for k,v in before.items() if k != 'remoteCi'} == {k:v for k,v in after.items() if k != 'remoteCi'}
        assert all(h in after['remoteCi']['runHistory'] for h in before['remoteCi']['runHistory'])
        success = next(h for h in after['remoteCi']['runHistory'] if h['conclusion'] == 'success')
        assert success['runId'] == REPAIR and success['requestIds'] == [request['requestId']]
        assert [j['name'] for j in success['checks']] == ['unit']
        assert mod.retained_contract_passed(after, request)
        settled = path.read_bytes()
        assert not mod.observe_kanban(path)['changed']
        assert not mod.upsert_request(path, request)['changed']
        assert path.read_bytes() == settled
        assert query.call_count < 50


@pytest.mark.parametrize('fault', ['repository','path','workflow-id','name','branch','head','attempt','bool-attempt',
    'unknown-attempt','same-run','older','equal','inclusion','binding-missing','binding-name','binding-path','binding-id',
    'jobs-error','count-missing','truncated','duplicate','mixed-job','partial-success','empty-success','skipped','nonpassing',
    'unknown-required','observed-failure'])
def test_startup_unproven_repair_stays_failed(tmp_path, fault):
    data = workflow_startup.load()
    request = data['contracts']['T1378']['remoteCi']['activeRequests'][0]
    for key, response in data['responses'].items():
        args, raw = json.loads(key), response['data']
        if args[:2] == ['run','list'] and args[args.index('--branch')+1] == 'main':
            if fault in ('older','equal'):
                raw[0]['createdAt'] = raw[1]['createdAt'] if fault == 'equal' else '2026-10-19T00:00:00Z'
            if fault == 'same-run': raw[0]['databaseId'] = FAILED
        if args[:1] == ['api'] and '/actions/runs/' in args[-1] and 'jobs?' not in args[-1] and raw['id'] == FAILED:
            fields = {'repository':('repository', {'full_name':'foreign/repo'}), 'path':('path','.github/workflows/foreign.yml'),
                'workflow-id':('workflow_id',1), 'name':('name','unrelated'), 'branch':('head_branch','foreign'),
                'head':('head_sha','foreign'), 'attempt':('run_attempt',2), 'bool-attempt':('run_attempt',True),
                'unknown-attempt':('run_attempt',None)}
            if fault in fields:
                field,value = fields[fault]; raw[field] = value
        if '/actions/workflows/' in args[-1]:
            fields = {'binding-name':('name','foreign'), 'binding-path':('path','foreign'), 'binding-id':('id',1)}
            if fault in fields:
                field,value=fields[fault]; raw[field]=value
            if fault == 'binding-missing': response.clear(); response['error']='workflow binding unavailable'
        if '/compare/' in args[-1] and fault == 'inclusion': raw['status']='diverged'
        if 'jobs?' in args[-1] and str(FAILED) in args[-1]:
            if fault == 'jobs-error': response.clear(); response['error']='jobs unavailable'
            if fault == 'count-missing': raw.pop('total_count')
            if fault == 'truncated': raw['total_count']=1
        if 'jobs?' in args[-1] and str(REPAIR) in args[-1]:
            if fault == 'partial-success': raw['total_count']=2
            if fault == 'duplicate': raw['jobs'] *= 2; raw['total_count']=2
            if fault == 'mixed-job': raw['jobs'][0]['run_attempt']=2
            if fault == 'empty-success': raw['jobs']=[]; raw['total_count']=0
            if fault in ('skipped','nonpassing'): raw['jobs'][0]['conclusion']='skipped' if fault=='skipped' else 'failure'
        if args[:2] == ['run','view'] and args[2] == str(REPAIR):
            if fault == 'empty-success': raw['jobs']=[]
            if fault in ('skipped','nonpassing'): raw['jobs'][0]['conclusion']='skipped' if fault=='skipped' else 'failure'
    if fault in ('unknown-required','observed-failure'):
        if fault == 'unknown-required':
            request['requiredChecks']=['unproven']
            old=request['requestId']; request['requestId']=mod.deterministic_request_id(request)
            for h in data['contracts']['T1378']['remoteCi']['runHistory']:
                h['requestIds']=[request['requestId'] if rid==old else rid for rid in h['requestIds']]
        else:
            job={'name':'omitted','status':'completed','conclusion':'failure','detailsUrl':'https://example.test/job/1'}
            request['lastObservation']['checks']=[job]
            for h in data['contracts']['T1378']['remoteCi']['runHistory']: h['checks']=[job]
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    with patch.object(mod,'gh_json',side_effect=query_for(data)):
        result=mod.observe_kanban(task/'kanban.json')
    # T1465: old job inventory is not a recovery obligation. Completeness,
    # identity, attempt and chronology negatives still retain the alarm.
    recovered = fault in ('skipped', 'unknown-required', 'observed-failure')
    assert result['resolved'] == (1 if recovered else 0) and result['failed'] == (0 if recovered else 1), result


def test_public_restart_registration_and_sentinel_parity(tmp_path):
    import subprocess
    import sys
    from fixtures import async_ci_native
    tasks = workflow_startup.setup(tmp_path, sentinels=True)
    before = {tid:(task/'kanban.json').read_bytes() for tid,task in tasks.items()}
    command = [sys.executable, '-S', str(async_ci_native.__file__), '--cli']
    def invoke(argv):
        process = subprocess.run(command + argv, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                 capture_output=True, text=True, timeout=60)
        assert process.returncode == 0, process.stdout + process.stderr
        return json.loads(process.stdout)
    first = invoke(['kanban-remote-ci','observe','--workspace',str(tmp_path)])
    assert (first['active'],first['failed'],first['unavailable'],first['resolved']) == (3,1,2,1), first
    settled = {tid:(task/'kanban.json').read_bytes() for tid,task in tasks.items()}
    for tid in ('T0996','T0997','T0998'):
        assert json.loads(settled[tid]) == json.loads(before[tid])
    second = invoke(['kanban-remote-ci','observe','--workspace',str(tmp_path)])
    assert (second['active'],second['failed'],second['unavailable'],second['resolved'],second['changed']) == (3,1,2,0,0)
    request = json.loads(before['T1378'])['remoteCi']['activeRequests'][0]
    args = ['kanban-remote-ci','register','--task',str(tasks['T1378']), '--kind','base',
        '--repository','example-org/startup-fixture','--repo-label','startup-fixture',
        '--workflow-name','Validate','--workflow-path','.github/workflows/validate.yml',
        '--target-ref',request['targetRef'],'--target-branch','main','--required-sha',request['requiredSha'],
        '--registered-at',request['registeredAt'],'--pr-number','1','--pr-url',request['pullRequest']['url']]
    assert not invoke(args)['changed']
    assert {tid:(task/'kanban.json').read_bytes() for tid,task in tasks.items()} == settled
    calls = [json.loads(line) for line in (tmp_path/'queries.jsonl').read_text().splitlines()]
    assert all(call[:2] not in (['run','rerun'],['pr','merge']) for call in calls)
    assert len([call for call in calls if call != ['--version']]) < 50


@pytest.mark.parametrize('fault', [None, 'id', 'name', 'path', 'unbound', 'manifest-zero', 'manifest-bool', 'unrelated-name'])
def test_fallback_binding_is_generic_and_conflicting_enrollment_refuses(fault):
    data = workflow_startup.load()
    request = copy.deepcopy(data['contracts']['T1378']['remoteCi']['activeRequests'][0])
    request['workflow']['id'] = '390709844'
    if fault == 'id': request['workflow']['id']='123'
    if fault == 'name': request['workflow']['name']='Foreign'
    if fault == 'path': request['workflow']['path']='.github/workflows/foreign.yml'
    if fault == 'unbound': request['workflow']['path']=None
    request['requestId']=mod.deterministic_request_id(request)
    run=next(response['data'][-1] for key,response in data['responses'].items() if json.loads(key)[:2]==['run','list'] and '--branch' in json.loads(key) and json.loads(key)[json.loads(key).index('--branch')+1]=='main')
    if fault == 'manifest-zero': run['workflowDatabaseId']=0
    if fault == 'manifest-bool': run['workflowDatabaseId']=True
    if fault == 'unrelated-name': run['workflowName']='Other'
    with patch.object(mod,'_gh_json',side_effect=query_for(data)):
        assert mod.replacement_run_matches_request(request,run) == (fault is None)


def test_renamed_workflow_is_not_an_incident_allowlist(tmp_path):
    data=json.loads(json.dumps(workflow_startup.load()).replace('Validate','Build pipeline').replace('validate.yml','build-pipeline.yaml'))
    remote_ci=data['contracts']['T1378']['remoteCi']
    request=remote_ci['activeRequests'][0]
    old=request['requestId']; request['requestId']=mod.deterministic_request_id(request)
    for receipt in remote_ci['runHistory']:
        receipt['requestIds']=[request['requestId'] if rid==old else rid for rid in receipt['requestIds']]
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    with patch.object(mod,'_gh_json',side_effect=query_for(data)):
        assert mod.observe_kanban(task/'kanban.json')['resolved']==1


def test_retained_startup_coverage_rebinds_complete_provider_proof(tmp_path):
    data=workflow_startup.load()
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    request=copy.deepcopy(data['contracts']['T1378']['remoteCi']['activeRequests'][0])
    with patch.object(mod,'_gh_json',side_effect=query_for(data)):
        assert mod.observe_kanban(task/'kanban.json')['resolved']==1
        after=json.loads((task/'kanban.json').read_text())
        assert mod.retained_contract_passed(after,request)
    for key,response in data['responses'].items():
        if 'jobs?' in json.loads(key)[-1] and str(FAILED) in json.loads(key)[-1]:
            response['data']['total_count']=1
    with patch.object(mod,'_gh_json',side_effect=query_for(data)):
        assert not mod.retained_contract_passed(after,request)


def test_later_original_revision_failure_cannot_borrow_earlier_repair(tmp_path):
    data=workflow_startup.load()
    for key,response in list(data['responses'].items()):
        args=json.loads(key)
        if args[:2]==['run','list'] and args[args.index('--branch')+1]=='main':
            later={**response['data'][-1], 'databaseId':9999,
                'url':'https://github.com/example-org/startup-fixture/actions/runs/9999',
                'workflowName':'Validate','createdAt':'2026-10-20T17:00:00Z'}
            response['data'].append(later)
    args=['run','view','9999','--repo','example-org/startup-fixture','--json','jobs','--attempt','1']
    data['responses'][json.dumps(args,separators=(',',':'))]={'data':{'jobs':[
        {'name':'unit','status':'completed','conclusion':'failure','url':None}]}}
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    with patch.object(mod,'_gh_json',side_effect=query_for(data)):
        assert mod.observe_kanban(task/'kanban.json')['resolved']==0


def test_evicted_zero_job_receipt_uses_one_exact_binding_not_archival_search(tmp_path):
    data=workflow_startup.load()
    for key,response in data['responses'].items():
        if json.loads(key)[:2]==['run','list']:
            response['data']=[run for run in response['data'] if run['databaseId']!=FAILED]
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    with patch.object(mod,'_gh_json',side_effect=query_for(data)) as query:
        assert mod.observe_kanban(task/'kanban.json')['resolved']==1
        exact=[call for call in query.call_args_list if call.args[0]==['api',f'repos/example-org/startup-fixture/actions/runs/{FAILED}']]
        assert len(exact)==1


def test_startup_refuses_concurrent_control_write(tmp_path):
    data=workflow_startup.load()
    task=workflow_startup.setup(tmp_path,dataset=data)['T1378']
    path=task/'kanban.json'
    changed=False
    def query(args):
        nonlocal changed
        if not changed and '/actions/workflows/' in args[-1]:
            current=json.loads(path.read_text()); current['handoffEvidence']='concurrent control'
            path.write_text(json.dumps(current)); changed=True
        return query_for(data)(args)
    with patch.object(mod,'gh_json',side_effect=query):
        with pytest.raises(SystemExit,match='refusing to overwrite concurrently changed'):
            mod.observe_kanban(path)
    assert json.loads(path.read_text())['handoffEvidence']=='concurrent control'
