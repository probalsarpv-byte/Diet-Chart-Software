"""ICI-F synthetic-only hospital engineering gate. No clinical certification.
Run in a disposable local test checkout with synthetic data, not production.
"""
from __future__ import annotations
import argparse, hashlib, json, os, pathlib, shutil, signal, subprocess, sys, time, uuid
from datetime import datetime, timezone

# Independent stages deliberately continue after a failure. Browser suites require a fresh build.
ENGINE = [
 ('ici_f_helpers','test:icief'),('ici_e_native','test:icide'),('ici_d_native','test:icicd'),('ici_c_native','test:icic'),('ici_b_native','test:icib'),('ici_a_native','test:icia'),('ici_a2_native','test:icia2'),
 ('clinical_corrections','test:clinical-correction'),('ca01','test:ca01'),('ca02_03','test:ca0203'),('ca04_07','test:ca0407'),('case_harness','test:cb01'),
 ('p1_assessment','test:p1'),('p2_reasoning','test:p2'),('p2_handoff','test:p2:gate'),('p3_diet','test:step05'),('r4_protocol','test:r4'),('r5_systems','test:r5'),('r7_labs','test:r7'),('r8_alternatives','test:r8'),('r9_budget','test:r9'),('r91_release','test:r91'),('r10_response','test:r10'),('r11_workflow','test:r11'),('r16_safety','test:r16'),('r17_nutrients','test:r17'),('r18_optimizer','test:r18'),('r18_multidisease','test:r18:multidisease'),('r181_food_db','test:r181'),('r2_security','test:r2:security'),('r3_security','test:r3:security'),('patient_report','test:out01'),('clinical_200','benchmark:clinical')]
BROWSER=[('report_browser','test:out01:browser'),('assessment_browser','test:step02:browser'),('diet_browser','test:ui03:browser'),('mobile_browser','test:ui05:browser'),('protocol_browser','test:r4:browser'),('release_browser','test:r91:browser'),('followup_browser','test:r10:browser'),('team_browser','test:r11:browser')]
# step02 browser is not a named script in baseline; test existing consolidated workflow instead.
BROWSER[1]=('assessment_browser','test:step06:browser')

def now(): return datetime.now(timezone.utc).isoformat()
def atomic_json(path,obj):
    tmp=path.with_suffix('.tmp');tmp.write_text(json.dumps(obj,indent=2,ensure_ascii=False)+'\n',encoding='utf-8');os.replace(tmp,path)
def git(repo,*args):return subprocess.check_output(['git','-C',str(repo),*args],text=True).strip()
def stage_result(name,status,code=None,seconds=None,**extra):return {'stage':name,'status':status,'exit_code':code,'elapsed_seconds':seconds,**extra}
def summarize(stages):
    names=[s['stage'] for s in stages];states=[s['status'] for s in stages];allowed=['PASS','FAIL','TIMEOUT','BLOCKED','NOT_RUN'];counts={k:states.count(k) for k in allowed}
    complete=bool(names) and len(set(names))==len(names) and all(v in allowed for v in states)
    return {**counts,'stage_accounting_valid':complete,'engineering_gate':'PASS' if complete and all(v=='PASS' for v in states) else 'NOT_PASS','independent_clinical_validation':'PENDING','clinical_release':'NO_GO'}
def check_benchmark(report,run_id,expected):
    if not isinstance(report,dict) or report.get('run_id')!=run_id:return False,'Missing or stale benchmark run ID'
    rows=report.get('results');summary=report.get('summary',{})
    if not isinstance(summary,dict) or not isinstance(rows,list) or any(not isinstance(x,dict) or not isinstance(x.get('case_id'),str) or not x['case_id'] for x in rows):return False,'Invalid result rows or summary'
    ids=[x.get('case_id') for x in rows]
    if len(ids)!=len(expected) or len(set(ids))!=len(ids) or set(ids)!=expected:return False,'Incomplete/duplicate case results'
    if any(x.get('status')!='PROBE_PASS' for x in rows):return False,'At least one case failed or did not execute'
    if summary.get('total')!=len(expected) or summary.get('probe_pass')!=len(expected) or summary.get('probe_fail')!=0 or summary.get('pending_fixture')!=0 or summary.get('probes_executed')!=len(expected):return False,'Summary mismatch'
    if summary.get('clinical_release')!='NO_GO' or summary.get('independent_gold_standard_validated')!=0:return False,'Unexpected certification claim'
    return True,'All mapped focused probes passed; independent clinical validation pending'
def command(script):return ['cmd.exe','/d','/s','/c','npm.cmd','run',script] if os.name=='nt' else ['npm','run',script]
def terminate(proc):
    if os.name=='nt':subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
    else:
        try:os.killpg(proc.pid,signal.SIGKILL)
        except ProcessLookupError:pass
    try:proc.wait(timeout=10)
    except subprocess.TimeoutExpired:proc.kill()
def execute(repo,name,args,run_dir,env,limit):
    started=time.monotonic();log=run_dir/(name+'.log');print(f'[{name}] starting; log {log.name}',flush=True)
    try:
        with log.open('wb') as f:
            proc=subprocess.Popen(args,cwd=repo,env=env,stdout=f,stderr=subprocess.STDOUT,start_new_session=os.name!='nt',creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name=='nt' else 0)
            try:code=proc.wait(timeout=limit)
            except subprocess.TimeoutExpired:
                terminate(proc);return stage_result(name,'TIMEOUT',seconds=round(time.monotonic()-started,3),log=log.name)
        return stage_result(name,'PASS' if code==0 else 'FAIL',code,round(time.monotonic()-started,3),log=log.name)
    except OSError as exc:return stage_result(name,'BLOCKED',seconds=round(time.monotonic()-started,3),reason=type(exc).__name__,log=log.name)
def main():
    p=argparse.ArgumentParser();p.add_argument('--repo',default='.');p.add_argument('--synthetic-only',action='store_true');p.add_argument('--timeout',type=int,default=1200);a=p.parse_args()
    if not a.synthetic_only:p.error('Use --synthetic-only only in an isolated test checkout (no real patient records or cloud configuration).')
    if a.timeout<30:p.error('Timeout must be at least 30 seconds per stage.')
    repo=pathlib.Path(a.repo).resolve();package=json.loads((repo/'package.json').read_text(encoding='utf-8-sig'));scripts=package['scripts']
    # Reject obvious cloud configuration rather than risk connecting synthetic tests to a live clinical project.
    cloud_keys=('NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
    if any(v and ('SUPABASE' in k.upper() or k.upper() in cloud_keys) for k,v in os.environ.items()) or any(f.is_file() and f.name not in ('.env.example','.env.sample','.env.template') for f in repo.glob('.env*')):p.error('Cloud/.env configuration present. Use a separate unconfigured synthetic checkout; do not delete production credentials.')
    if not (repo/'node_modules').is_dir():p.error('Missing node_modules; run npm ci in isolated test checkout first.')
    gitdir=pathlib.Path(git(repo,'rev-parse','--absolute-git-dir'));run_id=uuid.uuid4().hex;run_dir=gitdir/'shuddho-ici-f'/run_id;run_dir.mkdir(parents=True)
    bank=json.loads((repo/'test/clinical-benchmark/case-bank.json').read_text(encoding='utf-8'));expected={c['case_id'] for c in bank['cases']}
    if len(expected)!=200:raise RuntimeError('Expected 200 unique benchmark IDs')
    names=[n for n,_ in ENGINE]+['typecheck','production_build']+[n for n,_ in BROWSER];report={'schema':'ici-f.qa.v1','run_id':run_id,'started_at':now(),'git_head':git(repo,'rev-parse','HEAD'),'working_tree_dirty':bool(git(repo,'status','--porcelain')),'case_bank_sha256':hashlib.sha256((repo/'test/clinical-benchmark/case-bank.json').read_bytes()).hexdigest(),'scope':'Synthetic engineering probes and existing workflow suites only. No independent clinical gold standard.','stages':[stage_result(n,'NOT_RUN') for n in names]}
    env={**os.environ,'SHUDDHO_QA_RUN_ID':run_id,'CI':'true','NEXT_TELEMETRY_DISABLED':'1'}
    def checkpoint(result=None):
        if result:report['stages']=[result if s['stage']==result['stage'] else s for s in report['stages']];print(f"[{result['stage']}] {result['status']}",flush=True)
        report['summary']=summarize(report['stages']);atomic_json(run_dir/'report.json',report)
    checkpoint()
    for name,script in ENGINE:
        r=execute(repo,name,command(script),run_dir,env,a.timeout) if script in scripts else stage_result(name,'BLOCKED',reason='Missing package script')
        if name=='clinical_200':
            try:
                raw=(gitdir/'shuddho-clinical-benchmark'/'latest.json').read_bytes();bench=json.loads(raw);ok,why=check_benchmark(bench,run_id,expected);r['benchmark_check']=why
                if bench.get('run_id')==run_id:(run_dir/'clinical_200.json').write_bytes(raw);r['case_report']='clinical_200.json'
                if not ok and r['status']=='PASS':r['status']='FAIL'
            except (OSError,ValueError,TypeError):
                r['benchmark_check']='No fresh readable case-level report';
                if r['status']=='PASS':r['status']='FAIL'
        checkpoint(r)
    # No npx download. Use the installed compiler directly.
    tsc=repo/'node_modules'/'typescript'/'bin'/'tsc'
    checkpoint(execute(repo,'typecheck',['node',str(tsc),'--noEmit'],run_dir,env,a.timeout) if tsc.is_file() else stage_result('typecheck','BLOCKED',reason='Local TypeScript missing'))
    build=execute(repo,'production_build',command('build'),run_dir,env,a.timeout) if 'build' in scripts else stage_result('production_build','BLOCKED',reason='Missing build script');checkpoint(build)
    for name,script in BROWSER:
        checkpoint(execute(repo,name,command(script),run_dir,env,a.timeout) if build['status']=='PASS' and script in scripts else stage_result(name,'BLOCKED',reason='Fresh build failed or script missing'))
    report['finished_at']=now();checkpoint()
    if git(repo,'rev-parse','HEAD')!=report['git_head']:
        report['summary']['engineering_gate']='NOT_PASS';report['summary']['source_changed_during_run']=True;atomic_json(run_dir/'report.json',report)
    print('ICI-F report:',run_dir/'report.json');print('Clinical release: NO_GO; independent validation pending.');return 0 if report['summary']['engineering_gate']=='PASS' else 1
if __name__=='__main__':sys.exit(main())
