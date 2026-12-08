'use client';
import React from 'react';
import { usePractice } from '@/context/PracticeContext';
import { useAssessment } from '@/context/AssessmentContext';
import { acceptedAnswer, summarizeR1920, visibleQuestions } from '@/engine/r1920/adaptiveIntelligence';

/** Uses the native visit-scoped answer store, save/reset and assessment export. */
export function StepSpecialtyBehaviour({stage}:{stage:'specialty'|'behaviour'}) {
 const {patient,language,r5Pathways}=usePractice();
 const {functionalAnswers,setAnswer,setCurrentStep}=useAssessment();
 const bn=language==='bn';
 const paths=r5Pathways?.selected_pathways||[];
 const questions=visibleQuestions(patient,paths,functionalAnswers,stage);
 const summary=summarizeR1920(patient,paths,functionalAnswers);
 const answered=questions.filter(q=>acceptedAnswer(q,functionalAnswers[q.id])!==undefined).length;
 return <section className="space-y-5" data-testid={`r1920-step-${stage}`}>
  <header className="space-y-2 border-b border-border pb-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-bold text-foreground">{stage==='specialty'?(bn?'৮. রোগভিত্তিক বিশেষায়িত মূল্যায়ন':'8. Adaptive Specialty Assessment'):(bn?'৯. খাদ্যাভ্যাস, সামর্থ্য ও বাস্তবতা':'9. Behaviour & Practical Assessment')}</h3><span className="text-xs text-muted-foreground tabular-nums">{answered}/{questions.length}</span></div>
   <p className="text-xs text-muted-foreground">{bn?'পূর্বের রোগ ও জনসংখ্যা নির্বাচন অনুসারে প্রশ্ন আসে। অজানা উত্তর অজানা রাখুন। এটি রোগনির্ণয় বা স্বয়ংক্রিয় প্রেসক্রিপশন নয়।':'Questions follow existing population and clinical selections. Unknowns stay unknown. This is not a diagnostic or prescribing tool.'}</p>
   {stage==='specialty'&&<div className="flex flex-wrap gap-1.5">{summary.specialties.map(s=><span key={s.id} className="rounded-lg border border-primary/20 bg-primary/5 px-2 py-1 text-[11px]">{s.title[language]}</span>)}</div>}
  </header>
  {questions.map(q=><fieldset key={q.id} className="rounded-xl border border-border p-3 space-y-2" data-testid={`r1920-question-${q.id}`}>
   <legend className="text-sm font-medium text-foreground px-1">{q.title[language]}</legend>
   <div className="flex flex-wrap gap-2">{q.options.map(o=><button type="button" key={o.value} aria-pressed={functionalAnswers[q.id]===o.value} onClick={()=>setAnswer(q.id,o.value)} className={`rounded-lg px-3 py-2 text-xs border transition-colors ${functionalAnswers[q.id]===o.value?'bg-primary text-primary-foreground border-primary':'bg-card text-foreground border-border hover:bg-secondary'}`}>{o[language]}</button>)}<button type="button" onClick={()=>setAnswer(q.id,undefined)} className="rounded-lg px-2 py-1 text-xs text-muted-foreground underline">{bn?'মুছুন':'Clear'}</button></div>
  </fieldset>)}
  {stage==='behaviour'&&<div className="rounded-xl border border-border bg-secondary/30 p-3 space-y-2" data-testid="r1920-practical-summary"><h4 className="text-sm font-bold">{bn?'বাস্তবায়ন পর্যালোচনা':'Practical review'}</h4><p className="text-xs">{summary.foodAccess==='reported_barrier'?(bn?'খাবার পাওয়ার বাধা জানানো হয়েছে; সামর্থ্য ও স্থানীয় সহায়তা আলোচনা করুন।':'Food access concern reported; discuss affordability and available support.'):summary.foodAccess==='no_barrier_reported'?(bn?'এই দুটি প্রশ্নে কোনো বাধা জানাননি।':'No concern reported on these two questions.'):(bn?'খাবারের প্রাপ্যতা এখনো অনিশ্চিত।':'Food access remains unknown.')}</p><p className="text-xs text-muted-foreground">{bn?'এটি আনুষ্ঠানিক খাদ্য নিরাপত্তা স্কোর নয়।':'This is not a validated food insecurity severity score.'}</p>{summary.actions.map((a,i)=><p className="text-xs" key={i}>{a[language]}</p>)}</div>}
  <div className="flex flex-wrap justify-between gap-2 pt-3 border-t border-border"><button type="button" onClick={()=>setCurrentStep(stage==='specialty'?'step_population':'step_specialty')} className="border border-border rounded-xl px-4 py-2 text-sm">{bn?'পূর্ববর্তী':'Back'}</button><button type="button" data-testid={`r1920-next-${stage}`} onClick={()=>setCurrentStep(stage==='specialty'?'step_behaviour':'step_labs')} className="bg-primary text-primary-foreground rounded-xl px-4 py-2 text-sm font-semibold">{bn?'পরবর্তী':'Continue'}</button></div>
 </section>;
}
