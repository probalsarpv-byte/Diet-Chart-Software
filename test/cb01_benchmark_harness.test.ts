import {test} from 'node:test';
import assert from 'node:assert/strict';
import bank from './clinical-benchmark/case-bank.json';
import {validateBank,runBank,summarize,validateProbeInventory} from './clinical-benchmark/runnerCore';
const a=bank.cases[0],b=bank.cases[1],c=bank.cases[2];
test('Original bank has 200 unique scenarios and nine groups',()=>{validateBank(bank);assert.equal(new Set(bank.cases.map(x=>x.group)).size,9);assert.equal(bank.cases.filter(x=>x.independent_clinician_review==='pending').length,200);});
test('Duplicate case is rejected',()=>assert.throws(()=>validateBank({case_count:2,cases:[a,a]},2),/duplicate/));
test('Unmapped case never receives pass',async()=>{const r=await runBank([a],{});assert.equal(r[0].status,'PENDING_FIXTURE');assert.equal(summarize(r).probe_pass,0);});
test('Failure remains explicit; next probe still runs; pending counted separately',async()=>{let ran=false;const r=await runBank([a,b,c],{[a.case_id]:{coverage:'test',run:()=>{throw Error('intentional');}},[b.case_id]:{coverage:'test',run:()=>{ran=true;}}});assert.equal(ran,true);assert.deepEqual(r.map(x=>x.status),['PROBE_FAIL','PROBE_PASS','PENDING_FIXTURE']);assert.equal(r[0].error,'intentional');assert.deepEqual(summarize(r),{total:3,probes_executed:2,probe_pass:1,probe_fail:1,pending_fixture:1,independent_gold_standard_validated:0,clinical_release:'NO_GO'});});
test('Unknown probe mapping is rejected',async()=>{await assert.rejects(runBank([a],{unknown:{coverage:'test',run:()=>{}}}),/no case/);});
test('Async rejection is counted as failure',async()=>{const r=await runBank([a],{[a.case_id]:{coverage:'test',run:async()=>{throw Error('async failure');}}});assert.equal(r[0].status,'PROBE_FAIL');});

import inventory from './clinical-benchmark/cb02-inventory.json';
const mappedIds=[...inventory.previous_mapped_case_ids,...inventory.batch_a_case_ids,...inventory.batch_b_case_ids,...inventory.batch_c_case_ids];
test('CB02 partitions 200 cases into 36 + 62 + 51 + 51',()=>{assert.equal(inventory.previous_mapped_case_ids.length,36);assert.equal(inventory.batch_a_case_ids.length,62);assert.equal(inventory.batch_b_case_ids.length,51);assert.equal(inventory.batch_c_case_ids.length,51);assert.equal(inventory.pending_case_ids.length,0);validateProbeInventory(bank.cases,inventory,mappedIds);});
test('Missing or unexpected mapped probe is rejected before execution',()=>{assert.throws(()=>validateProbeInventory(bank.cases,inventory,mappedIds.slice(1)),/mapping differ/);assert.throws(()=>validateProbeInventory(bank.cases,inventory,[...mappedIds,'CB-UNKNOWN']),/mapping differ/);});
test('Duplicate or omitted inventory case is rejected',()=>{assert.throws(()=>validateProbeInventory(bank.cases,{...inventory,batch_c_case_ids:[...inventory.batch_c_case_ids.slice(1),mappedIds[0]]},mappedIds),/disjoint partition/);});
test('All mapped probes passing does not grant clinical certification',async()=>{const r=await runBank([a],{[a.case_id]:{coverage:'single narrow assertion',run:()=>{}}});assert.equal(summarize(r).probe_pass,1);assert.equal(summarize(r).independent_gold_standard_validated,0);assert.equal(summarize(r).clinical_release,'NO_GO');});
test('A missing functional linkage is a failure, not silently pending or passed',async()=>{const r=await runBank([a],{[a.case_id]:{coverage:'lab-to-symptom linkage',run:()=>assert.fail('Missing linked observation')}});assert.equal(r[0].status,'PROBE_FAIL');assert.match(r[0].error||'',/Missing linked observation/);});
