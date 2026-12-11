'use client';

import React from 'react';
import { usePractice } from '@/context/PracticeContext';
import { useAssessment } from '@/context/AssessmentContext';
import { PopulationGroup, ClinicalConditionId } from '@/types/index';
import { PathwaySelector } from '@/components/r5/PathwaySelector';
import { DISEASE_RULES } from '@/engine/diseaseRules';
import { HOSPITAL_POPULATIONS } from '@/engine/questionEngine';
import {
  Users,
  Activity,
  CheckCircle2,
  Stethoscope
} from 'lucide-react';

interface PopulationOption {
  id: PopulationGroup;
  title_en: string;
  title_bn: string;
  desc_en: string;
  desc_bn: string;
  badge?: string;
}

const PRIMARY_POPULATIONS: PopulationOption[] = [
  {
    id: 'adult_standard',
    title_en: 'Adult (18–64 years)',
    title_bn: 'প্রাপ্তবয়স্ক (১৮–৬৪ বছর)',
    desc_en: 'Adult life stage. Record any conditions in clinical pathways and diagnoses below.',
    desc_bn: 'প্রাপ্তবয়স্ক জীবনপর্যায়। রোগ থাকলে নিচের রোগভিত্তিক পরিচর্যা ও রোগনির্ণয় অংশে লিখুন।'
  },
  {
    id: 'pediatric',
    title_en: 'Pediatric (< 12 Years)',
    title_bn: 'শিশু ও বাল্যকাল (< ১২ বছর)',
    desc_en: 'Infants and children requiring age-adjusted growth references and caregiver-guided assessment.',
    desc_bn: 'বয়স ও বৃদ্ধি অনুপাতে সমন্বিত পুষ্টি ও অভিভাবকদের নির্দেশিত মূল্যায়ন।'
  },
  {
    id: 'adolescent',
    title_en: 'Adolescent (12–17 years)',
    title_bn: 'কৈশোর (১২–১৭ বছর)',
    desc_en: 'Pubertal growth, sports nutrition, body image considerations, menstrual onset.',
    desc_bn: 'বয়ঃসন্ধিকালীন বৃদ্ধি, খেলাধুলার পুষ্টি এবং হরমোনজনিত ভারসাম্য।'
  },
  {
    id: 'pregnancy',
    title_en: 'Pregnancy',
    title_bn: 'গর্ভাবস্থা (গর্ভিণী পরিচর্যা)',
    desc_en: 'Gestational nutritional adequacy, Masanumasika month-wise care, nausea, zero hypocaloric restriction.',
    desc_bn: 'গর্ভকালীন পর্যাপ্ত পুষ্টি, মাসানুমাসিক গর্ভিণী পরিচর্যা, ক্যালোরি ঘাটতি নিষিদ্ধ।'
  },
  {
    id: 'lactation',
    title_en: 'Lactation (Postpartum)',
    title_bn: 'স্তন্যদান ও প্রসবোত্তর পরিচর্যা',
    desc_en: 'Postpartum recovery, milk production support, maternal hydration, energy adequacy.',
    desc_bn: 'প্রসবোত্তর শক্তি পুনরুদ্ধার, মাতৃদুগ্ধ তৈরি এবং পর্যাপ্ত হাইড্রেশন।'
  },
  {
    id: 'oncology',
    title_en: 'Oncology Support',
    title_bn: 'ক্যান্সার ও অনকোলজি পুষ্টি',
    desc_en: 'Cancer therapy support, preserving lean mass, mitigating taste changes, nausea, and mucositis.',
    desc_bn: 'ক্যান্সার থেরাপি সাপোর্ট, পেশিক্ষয় রোধ ও মুখের ঘায়ের পথ্য ব্যবস্থাপনা।'
  },
  {
    id: 'geriatric',
    title_en: 'Geriatric (>= 65 Years)',
    title_bn: 'প্রবীণ স্বাস্থ্য (৬৫+ বছর)',
    desc_en: 'Sarcopenia prevention, dentition/chewing adaptation, polypharmacy review, hydration maintenance.',
    desc_bn: 'সারকোপেনিয়া প্রতিরোধ, চিবানোর সুবিধা, বহু-ওষুধ পর্যালোচনা ও পানিশূন্যতা রোধ।'
  },
  {
    id: 'renal',
    title_en: 'Renal / Chronic Kidney Disease',
    title_bn: 'কিডনি ও রেনাল পরিচর্যা',
    desc_en: 'CKD non-dialysis or dialysis therapy, electrolyte precision (potassium, phosphorus, fluid, sodium).',
    desc_bn: 'সিকেডি এবং ডায়ালাইসিস ব্যবস্থাপনা, সুনির্দিষ্ট পটাশিয়াম, ফসফরাস ও ফ্লুইড নিয়ন্ত্রণ।'
  }
];

export const StepCategoryPathways: React.FC = () => {
  const { patient, updatePatient, toggleCondition, language, r5Pathways, updateR5Pathways } = usePractice();
  const { setCurrentStep } = useAssessment();
  const bn = language === 'bn';

  const selectedPrimary = patient.is_population_unentered ? undefined : patient.population_group;
  const populationOptions = PRIMARY_POPULATIONS.filter(p => (HOSPITAL_POPULATIONS as readonly string[]).includes(p.id));
  const legacyDisease = patient.population_group === 'renal' || patient.population_group === 'oncology' || patient.population_group === 'malnutrition_risk';
  const requiredLegacyPath = patient.population_group === 'malnutrition_risk' ? 'underweight_malnutrition' : patient.population_group === 'renal' ? 'renal_electrolyte' : patient.population_group === 'oncology' ? 'oncology' : undefined;
  const confirmedDiagnosisIds = (patient.selected_conditions || []) as ClinicalConditionId[];

  const handleSelectPrimary = (group: PopulationGroup) => {
    if (!(HOSPITAL_POPULATIONS as readonly string[]).includes(group)) return;
    // Do not silently erase an existing clinical context when reclassifying a legacy record.
    if (legacyDisease && !r5Pathways.selected_pathways.some(p => p === requiredLegacyPath)) {
      window.alert(bn ? 'পুরোনো রোগভিত্তিক তথ্য অক্ষত রাখতে আগে সংশ্লিষ্ট পরিচর্যার পথ নির্বাচন করুন।' : 'Select the corresponding clinical pathway before changing the legacy population category.');
      return;
    }
    if (legacyDisease && !window.confirm(bn ? 'রোগের তথ্য ও পরিচর্যার পথ যাচাই করে জীবনপর্যায় পরিবর্তন করবেন?' : 'Reclassify the life stage after reconciling the existing diagnosis and clinical pathway?')) return;
    updatePatient({ population_group: group, is_population_unentered: false });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h3 className="text-base font-bold text-foreground">
          {bn ? 'ধাপ ১: রোগীর জনসংখ্যা ও ক্লিনিক্যাল পাথওয়ে নির্বাচন' : 'Step 1: Patient Category & Clinical Pathway Selection'}
        </h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          {bn
            ? 'রোগীর প্রাথমিক স্বাস্থ্য গ্রুপ ও সক্রিয় ক্লিনিক্যাল পাথওয়েগুলো নির্বাচন করুন। এটি প্রাসঙ্গিক প্রশ্নাবলি ও নিরাপত্তা নিয়ম সক্রিয় করবে।'
            : 'Select the primary population and all active clinical pathways. This activates relevant conditional questions and clinical safety gates.'}
        </p>
      </div>

      {/* 1. Primary Population Category */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            {bn ? '১. প্রাথমিক জনসংখ্যা গ্রুপ (বাধ্যতামূলক)' : '1. Primary Population Group (Select One)'}
          </label>
          <span className="text-[11px] font-semibold text-primary">
            {bn ? 'বর্তমান: ' : 'Active: '} {populationOptions.find(p=>p.id===selectedPrimary)?.[bn?'title_bn':'title_en'] || (legacyDisease ? (bn?'পুরোনো রোগভিত্তিক শ্রেণি—যাচাই প্রয়োজন':'Legacy disease category—review required') : (bn?'নির্বাচিত নয়':'Not selected'))}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {populationOptions.map((pop) => {
            const isSelected = selectedPrimary === pop.id;
            return (
              <div
                key={pop.id}
                onClick={() => handleSelectPrimary(pop.id)}
                className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                  isSelected
                    ? 'border-primary bg-primary/5 ring-2 ring-primary/20 shadow-sm'
                    : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-foreground">
                      {bn ? pop.title_bn : pop.title_en}
                    </h4>
                    <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                      {bn ? pop.desc_bn : pop.desc_en}
                    </p>
                  </div>
                  <div
                    className={`h-5 w-5 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isSelected ? 'bg-primary text-primary-foreground' : 'border border-muted-foreground/30'
                    }`}
                  >
                    {isSelected && <CheckCircle2 className="h-3.5 w-3.5" />}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Unified Clinical Pathways Matrix (Single Authoritative Selector) */}
      <div className="pt-4 border-t space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" />
            {bn ? '২. ওভারল্যাপিং ক্লিনিক্যাল পথসমূহ (একাধিক নির্বাচনযোগ্য)' : '2. Overlapping Clinical Pathways (Multi-Selectable)'}
          </label>
          <span className="text-[11px] text-muted-foreground">
            {r5Pathways.selected_pathways.length} {bn ? 'টি পথ সক্রিয়' : 'active'}
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          {bn
            ? 'রোগীর সব প্রাসঙ্গিক ক্লিনিক্যাল পাথওয়ে নির্বাচন করুন (যেমন: ডায়াবেটিস, হৃদরোগ, কিডনি রোগ) অথবা সুস্থ প্রতিরোধমূলক পরিচর্যা চিহ্নিত করুন।'
            : 'Select all applicable clinical pathways (e.g. diabetes, cardiovascular, renal), or designate healthy preventive care.'}
        </p>

        <PathwaySelector
          language={language}
          selectedPathwayIds={r5Pathways.selected_pathways}
          isExplicitlyNoPathways={r5Pathways.status === 'NO_KNOWN_PATHWAY'}
          onChange={updateR5Pathways}
        />
      </div>

      {/* 3. Authoritative Confirmed Clinical Diagnoses (21 Disease Rule Protocols) */}
      <div className="pt-4 border-t space-y-3" data-testid="confirmed-clinical-diagnoses-selector">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
            <Stethoscope className="h-4 w-4 text-primary" />
            {bn ? '৩. নিশ্চিত ক্লিনিক্যাল রোগ নির্ণয় (ডায়েট সেফটি রুলস সক্রিয়কারী)' : '3. Confirmed Clinical Diagnoses (Activates Disease Food Rules)'}
          </label>
          <span className="text-[11px] font-semibold text-primary">
            {confirmedDiagnosisIds.length} {bn ? 'টি নিশ্চিত' : 'confirmed'}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {bn
            ? 'চিকিৎসক কর্তৃক নিশ্চিতকৃত রোগসমূহ নির্বাচন করুন (পাথওয়ে থেকে স্বয়ংক্রিয়ভাবে কোনো রোগ চাপিয়ে দেওয়া হয় না)।'
            : 'Explicitly toggle confirmed diagnoses for this patient. Broad pathways do not silently auto-presume disease labels.'}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {(Object.values(DISEASE_RULES) as Array<typeof DISEASE_RULES[ClinicalConditionId]>).map((rule) => {
            const isChecked = confirmedDiagnosisIds.includes(rule.id);
            return (
              <button
                key={rule.id}
                type="button"
                aria-pressed={isChecked}
                data-testid={`diagnosis-toggle-${rule.id}`}
                onClick={() => toggleCondition(rule.id)}
                className={`p-2.5 rounded-xl border text-left transition flex items-start justify-between gap-2 ${
                  isChecked
                    ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary/30'
                    : 'border-border bg-card hover:bg-muted/40 text-muted-foreground'
                }`}
              >
                <span className="text-xs font-semibold leading-snug">
                  {bn ? rule.name_bn : rule.name_en}
                </span>
                <span
                  className={`h-4 w-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                    isChecked ? 'bg-primary text-primary-foreground' : 'border border-muted-foreground/40'
                  }`}
                >
                  {isChecked && <CheckCircle2 className="h-3 w-3" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Navigation Controls */}
      <div className="flex justify-end pt-4 border-t">
        <button
          type="button"
          onClick={() => setCurrentStep('step_demographics')}
          className="px-5 py-2.5 bg-primary text-primary-foreground rounded-xl text-xs font-bold shadow-sm hover:opacity-90 transition-all flex items-center gap-1.5"
        >
          <span>{bn ? 'পরবর্তী: জনমিতি ও পরিমাপ' : 'Next: Demographics & Vitals'}</span>
          <span>→</span>
        </button>
      </div>
    </div>
  );
};
