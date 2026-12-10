'use client';
import React from 'react';
import type {ClinicalHealthAssessmentReport,P2AnalysisResult} from '@/engine/p2/types';
import {localNumber,localText} from '@/engine/reports/out01Presentation';
import {OutputLetterhead,OutputFooter} from './OutputLetterhead';
import {ICIResponseSummary} from './ICIResponseSummary';
export function PatientAssessmentDocument({report,analysis,lang,canPrint}:{report:ClinicalHealthAssessmentReport;analysis:P2AnalysisResult;lang:'bn'|'en';canPrint:boolean}){
 const bn=lang==='bn', t=(b:string,e:string)=>bn?b:e, a=report.sectionA_patientInfo, b=report.sectionB_anthropometrics;
 const safety=report.sectionK_clinicalSafety;
 const observations=analysis.observations.filter(o=>o.patientId===report.patientId&&o.visitId===report.visitId&&!o.isMissing&&o.observedValue!==''&&o.observedValue!==null&&o.observedValue!==undefined);
 const describe=(o:typeof observations[number])=>{
  const label=localText(bn,o.title_bn,o.title_en)||o.sourceLabMarker;
  if(!label)return '';
  const value=typeof o.observedValue==='number'?localNumber(o.observedValue,lang):typeof o.observedValue==='boolean'?(o.observedValue?t('হ্যাঁ','Yes'):t('না','No')):o.observedValue;
  return `${label}: ${value}${o.unit?' '+o.unit:''} (${o.dataSource==='patient_reported'?t('রোগীর বর্ণনা','patient-reported'):o.dataSource==='calculated'?t('গণনাকৃত','calculated'):t('নথিভুক্ত','recorded')}; ${o.verificationStatus==='unverified'?t('যাচাই বাকি','unverified'):t('যাচাইকৃত','verified')})`;
 };
 const metrics=[{label:t('উচ্চতা','Height'),v:b.height_cm,u:t('সে.মি.','cm')},{label:t('ওজন','Weight'),v:b.weight_kg,u:t('কেজি','kg')},{label:'BMI',v:b.bmi,u:'kg/m²'},{label:t('কোমরের মাপ','Waist'),v:b.waist_cm,u:t('সে.মি.','cm')},{label:'WHtR',v:b.whtr,u:''},{label:t('গণনাকৃত সুরক্ষামূলক শক্তির নিম্নসীমা','Calculated protective energy floor'),v:b.bmr_safe_floor,u:t('কিলোক্যালরি/দিন','kcal/day')}].filter(x=>typeof x.v==='number'&&Number.isFinite(x.v)&&x.v>0);
 const hypotheses=report.sectionI_rootCauseHypotheses.filter(h=>h.clinicianDecision==='accepted');
 const label=(b:string,e:string)=> <strong>{t(b,e)}: </strong>;
 return <article className="out01-paper out01-narrative print-container p-4 sm:p-8" data-testid="out01-assessment-document" lang={lang}>
 <OutputLetterhead bn={bn} title={t('ক্লিনিক্যাল ও ফাংশনাল নিউট্রিশন মূল্যায়ন','Clinical & Functional Nutrition Assessment')} clinician={canPrint?report.approvedBy:undefined}/>
 {!canPrint && <><p className="no-print" style={{color:'#a00000',fontWeight:700}}>{t('খসড়া — রোগীকে বিতরণের অনুমোদন নেই','DRAFT — not authorized for patient distribution')}</p><p className="out01-blocked-print">{t('অনুমোদনহীন খসড়া। রোগীর তথ্য প্রিন্ট করা হয়নি।','Unapproved draft. Patient content withheld from print.')}</p></>}
 <div className={canPrint?'':'out01-blocked-content'}>
 <p>{label('নাম','Name')}{a.name} | {label('বয়স','Age')}{localNumber(a.age,lang)} | {label('লিঙ্গ','Sex')}{a.gender} </p><p>{label('তারিখ','Date')}{a.visitDate} | {label('রিপোর্ট','Report')}{report.reportId}</p>
 {(safety.redFlags.length>0||safety.hardStops.length>0||safety.confirmedAllergies.length>0||safety.hypoglycemiaProtocolRequired)&&<section style={{border:'1px solid #ac4141',padding:10}}><h2 className="out01-title">{t('গুরুত্বপূর্ণ নিরাপত্তা নির্দেশনা','Important safety instructions')}</h2>{safety.redFlags.map(f=><p key={f.id}><strong>{localText(bn,f.title_bn,f.title_en)}: </strong>{localText(bn,f.recommendedAction_bn,f.recommendedAction_en)}</p>)}{safety.hardStops.map((x,i)=><p key={i}>{x}</p>)}{safety.confirmedAllergies.length>0&&<p>{label('নথিভুক্ত অ্যালার্জি','Recorded allergies')}{safety.confirmedAllergies.join(', ')}</p>}{safety.hypoglycemiaProtocolRequired&&<p>{t('রক্তে শর্করা কমে যাওয়ার ঝুঁকির জন্য বিদ্যমান চিকিৎসা নির্দেশনা অনুসরণ করুন।','Follow the existing clinical instructions for hypoglycemia risk.')}</p>}<p>{label('খাদ্য গ্রহণের পদ্ধতি','Feeding route')}{safety.feedingRoute}</p></section>}
 <h2 className="out01-title">{t('পার্ট ১: বেসলাইন ক্লিনিক্যাল ও নিউট্রিশনাল ইন্ডিকেটর','Part 1: Baseline clinical & nutritional indicators')}</h2>
 {metrics.map(x=><p key={x.label}><strong>{x.label}: </strong>{localNumber(x.v,lang)} {x.u}</p>)}
 {report.sectionH_laboratoryFindings.availableResults.map((r,i)=><p key={i}><strong>{r.marker}: </strong>{r.value} {r.unit}{r.testDate?` (${r.testDate})`:''} {t('— নথিভুক্ত ফলাফল','— recorded result')}</p>)}
 <h2 className="out01-title">{t('পার্ট ২: সমন্বিত ক্লিনিক্যাল ও ফাংশনাল ফাইন্ডিংস','Part 2: Integrated clinical & functional findings')}</h2>
 {report.sectionC_clinicalHistory.chiefComplaint&&<p>{label('নথিভুক্ত প্রধান সমস্যা','Recorded chief concern')}{report.sectionC_clinicalHistory.chiefComplaint}</p>}
 {report.sectionC_clinicalHistory.conditions.length>0&&<p>{label('নথিভুক্ত ক্লিনিক্যাল অবস্থা','Recorded clinical conditions')}{report.sectionC_clinicalHistory.conditions.join(', ')}</p>}
 {hypotheses.map((h,i)=>{const linked=observations.filter(o=>h.supportingObservationIds.includes(o.id));const clinical=linked.filter(o=>['lab','anthropometric','medication','supplement','allergy','history','clinician_note'].includes(o.category)).map(describe).filter(Boolean);const habits=linked.filter(o=>['symptom','dietary','lifestyle','exposure'].includes(o.category)).map(describe).filter(Boolean);return <section key={h.id}><h3>{localNumber(i+1,lang)}. {localText(bn,h.title_bn,h.title_en)}</h3>{clinical.length>0&&<p>{label('ক্লিনিক্যাল ডাটা','Clinical data')}{clinical.join('; ')}</p>}{habits.length>0&&<p>{label('লক্ষণ ও দৈনন্দিন অভ্যাস','Symptoms and daily habits')}{habits.join('; ')}</p>}<p>{label('ফাংশনাল বিশ্লেষণ','Functional analysis')}{t('সম্ভাব্য ব্যাখ্যা, নিশ্চিত রোগনির্ণয় নয়। ','Possible explanation, not a confirmed diagnosis. ')}{localText(bn,h.description_bn,h.description_en)}</p>{h.missingEvidence.length>0&&<p>{label('যাচাই প্রয়োজন','Evidence still needed')}{h.missingEvidence.join('; ')}</p>}{h.confounders.length>0&&<p>{label('অন্যান্য প্রভাবক','Other influencing factors')}{h.confounders.join('; ')}</p>}{h.alternativeExplanations.length>0&&<p>{label('বিকল্প ব্যাখ্যা','Alternative explanations')}{h.alternativeExplanations.join('; ')}</p>}{h.requiredInvestigations.length>0&&<p>{label('পরবর্তী পর্যালোচনা','Further review')}{h.requiredInvestigations.join('; ')}</p>}</section>})}
 {hypotheses.length===0&&<p>{t('রোগীকে দেওয়ার জন্য পৃথকভাবে গৃহীত ফাংশনাল ব্যাখ্যা এখনো নথিভুক্ত নেই।','No individually accepted functional explanation is recorded for patient presentation.')}</p>}
 {report.sectionJ_medicationReview.safetyConsiderations.length>0&&<section><h3>{t('ওষুধ ও পুষ্টি বিষয়ে সতর্কতা','Medication and nutrition precautions')}</h3>{report.sectionJ_medicationReview.safetyConsiderations.map((x,i)=><p key={i}>{x}</p>)}</section>}
 <ICIResponseSummary review={analysis.iciResponseReview} patientId={report.patientId} visitId={report.visitId} lang={lang} patientFacing/>
 <p>{t('এই প্রতিবেদন পুষ্টি মূল্যায়ন; রোগ নির্ণয় বা ওষুধ পরিবর্তনের নির্দেশ নয়।','This is a nutrition assessment, not a new diagnosis or instruction to change medication.')}</p>
 {canPrint&&<p>{label('বিদ্যমান মূল্যায়নের অনুমোদন','Existing assessment approval')}{report.approvedBy} · {report.approvalDate}</p>}
 </div><OutputFooter clinicName="SHUDDHO Nutrition Care"/>
 </article>
}
