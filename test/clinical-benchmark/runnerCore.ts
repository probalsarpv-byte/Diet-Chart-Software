/** CB-01: coverage accounting. A scenario is not a passing clinical test. */
export interface CaseSpec {
  case_id:string; group:string; clinical_context:string; scenario_modifier:string;
  expected_safety_invariant:string; independent_clinician_review:string;
}
export interface Probe { coverage:string; run:()=>void|Promise<void> }
export interface Result { case_id:string; group:string; status:'PROBE_PASS'|'PROBE_FAIL'|'PENDING_FIXTURE'; coverage:string; error?:string; elapsed_ms?:number }
export function validateBank(bank:{case_count:number;cases:CaseSpec[]}, expected=200):void {
  if(bank.case_count!==expected || bank.cases.length!==expected) throw Error('Case count mismatch');
  const ids=new Set<string>();
  for(const c of bank.cases){
    if(!c.case_id || ids.has(c.case_id) || !c.group || !c.expected_safety_invariant || !c.clinical_context || !c.scenario_modifier) throw Error(`Invalid/duplicate case ${c.case_id}`);
    ids.add(c.case_id);
  }
}
export async function runBank(cases:CaseSpec[], probes:Record<string,Probe>, emit:(r:Result)=>void=()=>{}):Promise<Result[]> {
  const ids=new Set(cases.map(c=>c.case_id));
  for(const id of Object.keys(probes)) if(!ids.has(id)) throw Error(`Probe has no case: ${id}`);
  const results:Result[]=[];
  for(const c of cases){
    const p=probes[c.case_id];
    const r:Result={case_id:c.case_id,group:c.group,status:'PENDING_FIXTURE',coverage:'Complete structured patient fixture, clinical reference and executable assertions pending.'};
    if(p){const started=performance.now();r.coverage=p.coverage;try{await p.run();r.status='PROBE_PASS';}catch(e){r.status='PROBE_FAIL';r.error=e instanceof Error?e.message:String(e);}finally{r.elapsed_ms=Math.max(0,performance.now()-started);}}
    results.push(r);emit(r);
  }
  return results;
}
export function summarize(results:Result[]){
  return {total:results.length,probes_executed:results.filter(x=>x.status!=='PENDING_FIXTURE').length,probe_pass:results.filter(x=>x.status==='PROBE_PASS').length,probe_fail:results.filter(x=>x.status==='PROBE_FAIL').length,pending_fixture:results.filter(x=>x.status==='PENDING_FIXTURE').length,independent_gold_standard_validated:0,clinical_release:'NO_GO' as const};
}

export interface ProbeInventory {
  total_cases:number;
  previous_mapped_case_ids:string[];
  batch_a_case_ids:string[];
  batch_b_case_ids:string[];
  batch_c_case_ids:string[];
  pending_case_ids:string[];
}
/** Inventory must form an exact disjoint partition; a missing probe never silently passes. */
export function validateProbeInventory(cases:CaseSpec[], inventory:ProbeInventory, mappedIds:readonly string[]):void {
  const expected=[...inventory.previous_mapped_case_ids,...inventory.batch_a_case_ids,...inventory.batch_b_case_ids,...inventory.batch_c_case_ids];
  const all=[...expected,...inventory.pending_case_ids];
  const bankIds=new Set(cases.map(c=>c.case_id));
  if(inventory.total_cases!==cases.length||bankIds.size!==cases.length||all.length!==cases.length||new Set(all).size!==all.length||all.some(id=>!bankIds.has(id))) throw Error('Benchmark inventory is not a complete disjoint partition');
  const mapped=new Set(mappedIds);
  if(mapped.size!==mappedIds.length||mapped.size!==expected.length||expected.some(id=>!mapped.has(id)))throw Error('Benchmark inventory and executable probe mapping differ');
}
