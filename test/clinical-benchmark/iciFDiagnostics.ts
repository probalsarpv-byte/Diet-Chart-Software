import type {Result} from './runnerCore';
/** Engineering diagnostics, not clinical accuracy. No runtime patient inputs. */
export function benchmarkDiagnostics(rows:readonly Result[]){
 const groupMap=new Map<string,{total:number;passed:number;failed:number;pending:number}>();
 const timings:number[]=[];
 for(const r of rows){const g=groupMap.get(r.group)||{total:0,passed:0,failed:0,pending:0};g.total++;if(r.status==='PROBE_PASS')g.passed++;else if(r.status==='PROBE_FAIL')g.failed++;else g.pending++;groupMap.set(r.group,g);if(r.status!=='PENDING_FIXTURE'&&typeof r.elapsed_ms==='number'&&Number.isFinite(r.elapsed_ms)&&r.elapsed_ms>=0)timings.push(r.elapsed_ms);}
 timings.sort((a,b)=>a-b);const quantile=(p:number)=>timings.length?timings[Math.max(0,Math.ceil(timings.length*p)-1)]:null;
 return {groups:Object.fromEntries([...groupMap].sort(([a],[b])=>a.localeCompare(b))),failed_case_ids:rows.filter(r=>r.status==='PROBE_FAIL').map(r=>r.case_id),pending_case_ids:rows.filter(r=>r.status==='PENDING_FIXTURE').map(r=>r.case_id),performance:{timed:timings.length,p50_ms:quantile(.5),p95_ms:quantile(.95),max_ms:timings.length?timings[timings.length-1]:null,total_ms:timings.reduce((a,b)=>a+b,0),scope:'focused probes only; excludes end-to-end clinic workflow'},clinical_release:'NO_GO' as const};
}
