/** OUT-01 actual component rendering + Chromium PDF smoke. Synthetic data only. */
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {chromium,type Browser} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {OutputLetterhead,OutputFooter} from '../src/components/reports/out01/OutputLetterhead';
import {WeeklyPatientTable,HouseholdTable} from '../src/components/reports/out01/PatientTables';
import {PatientAssessmentDocument} from '../src/components/reports/out01/PatientAssessmentDocument';
import type {PatientReportPayload} from '../src/engine/reports/dualReportEngine';
import type {P2AnalysisResult,ClinicalHealthAssessmentReport} from '../src/engine/p2/types';
const days:PatientReportPayload['days']=Array.from({length:7},(_,i)=>({day_number:i+1,day_name_bn:`দিন ${i+1}`,day_name_en:`Day ${i+1}`,meals:['breakfast','lunch','snack','dinner','bedtime'].map((meal,j)=>({meal_slot:meal,title_bn:['সকালের নাশতা','দুপুরের খাবার','বিকেলের নাশতা','রাতের খাবার','রাতে'][j],title_en:meal,target_time:['08:00','13:00','17:00','20:00','22:00'][j],items:[{food_name_bn:'পরীক্ষামূলক খাবার',food_name_en:'Synthetic food',raw_serving_weight_g:50+i,household_portion_bn:'পরীক্ষামূলক পরিবেশন',household_portion_en:'Synthetic serving',preparation_note_bn:'পরীক্ষামূলক নির্দেশনা',preparation_note_en:'Synthetic preparation',approved_substitutes:[]}]}))}));
const report={patientId:'synthetic',visitId:'visit-1',reportId:'OUT01-DEMO',sectionA_patientInfo:{name:'SYNTHETIC PATIENT',id:'synthetic',age:30,gender:'female',visitDate:'2026-01-01'},sectionB_anthropometrics:{height_cm:160,weight_kg:60,bmi:23.44,waist_cm:0,whtr:0,bmr_safe_floor:1200},sectionC_clinicalHistory:{chiefComplaint:'Synthetic concern',conditions:[]},sectionH_laboratoryFindings:{availableResults:[]},sectionI_rootCauseHypotheses:[],sectionJ_medicationReview:{safetyConsiderations:[]},sectionK_clinicalSafety:{redFlags:[],hardStops:[],confirmedAllergies:[],feedingRoute:'oral',hypoglycemiaProtocolRequired:false}} as unknown as ClinicalHealthAssessmentReport;
const analysis={patientId:'synthetic',visitId:'visit-1',observations:[],report} as unknown as P2AnalysisResult;
async function main(){
 let browser:Browser;
 try{browser=await chromium.launch({channel:'chrome',headless:true});}catch{try{browser=await chromium.launch({channel:'msedge',headless:true})}catch{browser=await chromium.launch({headless:true})}}
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const logo='data:image/jpeg;base64,'+fs.readFileSync(path.resolve('public/branding/shuddho-letterhead.jpg')).toString('base64');
  const html=(element:React.ReactElement)=>`<!doctype html><html lang="bn"><head><meta charset="utf-8"><style>body{margin:0;padding:12px;font-family:Arial,sans-serif}</style></head><body>${renderToStaticMarkup(element).replace(/src="[^"]*\/branding\/shuddho-letterhead\.jpg"/g,`src="${logo}"`)}</body></html>`;
  const root=React.createElement('article',{className:'out01-paper'},React.createElement(OutputLetterhead,{bn:true,title:'পরীক্ষামূলক ডায়েট চার্ট'}),React.createElement(WeeklyPatientTable,{days,lang:'bn',showAllDays:false,activeDayIndex:0}),React.createElement(HouseholdTable,{days,lang:'bn'}),React.createElement(OutputFooter,{clinicName:'SHUDDHO Nutrition Care'}));
  await page.setContent(html(root)); await page.locator('img').first().evaluate(img=>(img as HTMLImageElement).decode());
  assert.equal(await page.locator('[data-testid="out01-weekly-table"]').count(),2);
  assert.equal(await page.locator('[data-testid="out01-weekly-table"]').first().locator('tbody tr:visible').count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'mobile page does not overflow');
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('[data-testid="out01-weekly-table"]').first().locator('tbody tr:visible').count(),7,'all days print despite single day screen selection');
  const pdf=await page.pdf({format:'A4',preferCSSPageSize:true,printBackground:true});assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.ok(pdf.length>4000);
  await page.setContent(html(React.createElement(PatientAssessmentDocument,{report,analysis,lang:'bn',canPrint:false})));await page.emulateMedia({media:'print'});
  assert.equal(await page.getByText('SYNTHETIC PATIENT',{exact:false}).isVisible(),false,'draft patient identity hidden from print');
  assert.equal(await page.locator('.out01-blocked-print').isVisible(),true);
  console.log('OUT01 browser: dynamic columns, all-days printing, mobile layout, PDF bytes and draft withholding PASS. Full application browser regression remains separate.');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
