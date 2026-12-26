/** Run from repository root: npm run benchmark:clinical. Synthetic data only. */
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import bank from './case-bank.json';
import {runBank, summarize, validateBank, validateProbeInventory} from './runnerCore';
import inventory from './cb02-inventory.json';
import {sourceCoverage} from './nutrientFixtures';
import {probes} from './probes';
import {benchmarkDiagnostics} from './iciFDiagnostics';
async function main(){
  validateBank(bank);
  validateProbeInventory(bank.cases,inventory,Object.keys(probes));
  const args=process.argv.slice(2);
  if(args.some(a=>a!=='--require-complete')) throw Error('Supported argument: --require-complete');
  const git=(...a:string[])=>execFileSync('git',a,{encoding:'utf8'}).trim();
  const gitDir=git('rev-parse','--absolute-git-dir');
  const head=git('rev-parse','HEAD');
  const dirty=git('status','--porcelain').length>0;
  const started=new Date().toISOString();
  console.log(`CB02-BC: ${bank.cases.length} scenarios, ${Object.keys(probes).length} mapped engineering probes. Not clinical certification.`);
  const results=await runBank(bank.cases,probes,r=>console.log(`${r.case_id} ${r.status}${r.error?' — '+r.error:''}`));
  const summary=summarize(results);
  const nutrient_sources=sourceCoverage();
  console.log(JSON.stringify(nutrient_sources));
  const report={nutrient_sources,version:'CB02-BC+ICI-F',run_id:process.env.SHUDDHO_QA_RUN_ID||null,diagnostics:benchmarkDiagnostics(results),started_at:started,finished_at:new Date().toISOString(),git_head:head,working_tree_dirty:dirty,scope:'Synthetic focused engineering probes; all case IDs mapped, partial assertion coverage; no independent clinical gold standard',summary,results:results.map(r=>({...r,expected_safety_invariant:bank.cases.find(c=>c.case_id===r.case_id)?.expected_safety_invariant,independent_clinician_review:'pending'}))};
  const dir=path.join(gitDir,'shuddho-clinical-benchmark');fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,`ICI-F-${started.replace(/[:.]/g,'-')}.json`);
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(dir,'latest.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(summary,null,2));console.log('Report:',file);
  if(summary.probe_fail) process.exitCode=1;
  else if(args.includes('--require-complete') && (summary.pending_fixture>0 || summary.independent_gold_standard_validated!==summary.total)) process.exitCode=2;
  else console.log('Mapped probes completed. A probe pass covers only its documented assertions. Clinical release remains NO-GO.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
