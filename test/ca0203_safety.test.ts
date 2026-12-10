import {test} from 'node:test';
import assert from 'node:assert/strict';
import {strictDoseConversion,reconcileFluidCeilings,warfarinReviewCandidate,portionContribution} from '../src/engine/clinicalCorrection/ca0203Safety';
const conversions:[string,number,string|undefined,string|undefined,string|undefined,number|null][]=[
 ['g to mg',0.5,'g','mg','calcium',500],['mg to g',500,'mg','g','calcium',0.5],['mcg to g',1000000,'mcg','g',undefined,1],['micro symbol',500,'µg','mg',undefined,0.5],['uppercase trim',2,' MG ','mg',undefined,2],['measured zero',0,'mg','mg',undefined,0],['D mcg to IU',25,'mcg','IU','vitamin_d3',1000],['D IU to mcg',2000,'IU','mcg','vitamin_d',50],['A IU unknown form',1000,'IU','mcg','vitamin_a',null],['folate DFE ambiguous',400,'mcg_DFE','mcg','folate',null],['mEq unknown form',10,'mEq','mg','potassium',null],['missing source',1,undefined,'mg',undefined,null],['missing target',1,'mg',undefined,undefined,null],['negative',-1,'mg','mg',undefined,null],['nonfinite',Infinity,'mg','mg',undefined,null],['overflow',Number.MAX_VALUE,'g','mcg',undefined,null]];
for(const [name,v,a,b,nid,expected] of conversions)test(name,()=>assert.equal(strictDoseConversion(v,a,b,nid),expected));
test('portion arithmetic independently calculated',()=>assert.equal(portionContribution(12.5,80),10));
test('invalid portion cannot contribute',()=>{for(const v of [-1,NaN,undefined,Infinity])assert.equal(portionContribution(12.5,v),null);});
test('missing composition not zero',()=>assert.equal(portionContribution(null,50),null));
test('no restriction is not an active ceiling',()=>assert.deepEqual(reconcileFluidCeilings([null,undefined]),{active:false,limit:null,invalid:false,conflict:false}));
test('stricter limit retained and conflicting sources flagged',()=>assert.deepEqual(reconcileFluidCeilings([1500,1000,1500]),{active:true,limit:1000,invalid:false,conflict:true}));
test('same documented ceiling is not conflict',()=>assert.deepEqual(reconcileFluidCeilings([1000,1000]),{active:true,limit:1000,invalid:false,conflict:false}));
test('active restriction with missing limit',()=>assert.deepEqual(reconcileFluidCeilings([],true),{active:true,limit:null,invalid:true,conflict:false}));
test('invalid ceiling cannot mask valid stricter ceiling',()=>assert.deepEqual(reconcileFluidCeilings([NaN,1200,0]),{active:true,limit:1200,invalid:true,conflict:false}));
test('structured ingredient vitamin K2 recognized',()=>assert.equal(warfarinReviewCandidate(['multivitamin','vitamin_k2']),true));
test('MK-7 and K1 aliases recognized',()=>{assert.equal(warfarinReviewCandidate(['MK-7']),true);assert.equal(warfarinReviewCandidate(['Vitamin K1']),true);});
test('omega_3 ingredient recognized',()=>assert.equal(warfarinReviewCandidate(['omega_3']),true));
test('unrelated nutrient names do not imply interaction',()=>assert.equal(warfarinReviewCandidate(['vitamin D','magnesium','garlicless']),false));
