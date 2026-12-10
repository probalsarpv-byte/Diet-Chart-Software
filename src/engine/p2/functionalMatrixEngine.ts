// P2 Functional Matrix Engine
// Maps ClinicalObservations to the 7 Functional Medicine domains
// producing DomainFinding[] with burden assessment.

import { ClinicalObservation, DomainFinding, FunctionalDomain } from './types';
import {summarizeDomainEvidence,verifiedEvidence,unique} from './iciEvidenceReview';

// ─── Domain metadata ──────────────────────────────────────────────
const DOMAIN_META: Record<FunctionalDomain, { name_en: string; name_bn: string }> = {
  assimilation: {
    name_en: 'Assimilation (Digestion, Absorption, Microbiome)',
    name_bn: 'আত্মীকরণ (হজম, শোষণ, মাইক্রোবায়োম)',
  },
  defense_repair: {
    name_en: 'Defense & Repair (Immune, Inflammation)',
    name_bn: 'প্রতিরক্ষা ও মেরামত (ইমিউন, প্রদাহ)',
  },
  energy: {
    name_en: 'Energy Production (Mitochondria, Glycemic, Sleep)',
    name_bn: 'শক্তি উৎপাদন (মাইটোকন্ড্রিয়া, গ্লাইসেমিক, ঘুম)',
  },
  biotransformation: {
    name_en: 'Biotransformation & Elimination (Liver, Detoxification)',
    name_bn: 'বায়োট্রান্সফর্মেশন ও বিসর্জন (লিভার, ডিটক্স)',
  },
  transport: {
    name_en: 'Transport (Cardiovascular, Lymphatic)',
    name_bn: 'পরিবহন (কার্ডিওভাসকুলার, লিম্ফ্যাটিক)',
  },
  communication: {
    name_en: 'Communication (Hormones, Neurotransmitters)',
    name_bn: 'যোগাযোগ (হরমোন, নিউরোট্রান্সমিটার)',
  },
  structural_integrity: {
    name_en: 'Structural Integrity (Musculoskeletal, Cellular)',
    name_bn: 'কাঠামোগত অখণ্ডতা (মাস্কুলোস্কেলেটাল, সেলুলার)',
  },
};

export function computeFunctionalMatrix(observations: ClinicalObservation[]): DomainFinding[] {
  const domains: FunctionalDomain[] = [
    'assimilation',
    'defense_repair',
    'energy',
    'biotransformation',
    'transport',
    'communication',
    'structural_integrity',
  ];

  return domains.map((domain) => {
    const meta = DOMAIN_META[domain];
    const relevantObs = observations.filter((o) => o.associatedDomains.includes(domain));
    const summary=summarizeDomainEvidence(relevantObs);
    const relevantIds=unique(relevantObs.map(o=>o.id));
    const supporting=summary.entries.filter(verifiedEvidence).map(o=>`${o.category}: ${o.observedValue}${o.unit?' '+o.unit:''} (${o.tags?.join(', ')||''})`);
    const pertinentNegatives=summary.negatives.map(t=>`${t} (verified context, not domain-wide normality)`);
    const missingInformation:string[]=[];
    if(!summary.entries.length)missingInformation.push('No usable observation for this domain; review relevant assessment information.');
    if(!summary.hasVerifiedLab)missingInformation.push('No verified laboratory observation in this domain; further testing only if clinically indicated.');
    if(summary.entries.some(o=>!verifiedEvidence(o)))missingInformation.push('Reported or unverified evidence requires reconciliation.');

    // Potential confounders
    const confounders: string[] = [];
    if (domain === 'energy') {
      if (observations.some((o) => o.tags?.includes('shift_worker'))) {
        confounders.push('Shift work circadian disruption may affect glycemic and energy markers');
      }
      if (observations.some((o) => o.tags?.includes('low_sleep_hours'))) {
        confounders.push('Reported sleep restriction may affect metabolic context; cortisol status is not established.');
      }
    }
    if (domain === 'biotransformation') {
      if (observations.some((o) => o.tags?.includes('hepatotoxic_medication'))) {
        confounders.push('Medication-induced hepatic elevation may confound dietary hepatic burden assessment');
      }
    }
    if (domain === 'transport') {
      if (observations.some((o) => o.tags?.includes('low_sleep_hours'))) {
        confounders.push('Review sleep, diet, medication and laboratory timing together; causal effect not established.');
      }
    }

    // Clinical review flags
    const reviewFlags: string[] = [];
    if(summary.contradiction)reviewFlags.push('Conflicting findings from the same source; reconcile before intervention.');
    if(summary.entries.length!==relevantObs.length)reviewFlags.push('Repeated or unusable evidence excluded from burden interpretation.');
    reviewFlags.push('Burden is the highest recorded concern rating, not a validated disease-severity score.');
    if (relevantObs.some((o) => o.severity === 'severe')) {
      reviewFlags.push('Severe-rated observation present — clinician review required before intervention');
    }
    if (relevantObs.some((o) => o.tags?.includes('confirmed_condition'))) {
      reviewFlags.push('Confirmed clinical condition present — ensure coordination with treating physician');
    }

    return {
      domain,
      domainName_en: meta.name_en,
      domainName_bn: meta.name_bn,
      relevantObservations: relevantIds,
      supportingEvidence: supporting,
      pertinentNegatives,
      missingInformation,
      potentialConfounders: confounders,
      clinicalReviewFlags: reviewFlags,
      furtherAssessmentSuggestions: summary.concern.length ? ['Review domain-specific findings, clinical history and existing restrictions; select further assessment only if indicated.'] : [],
      overallBurden: summary.burden,
    } satisfies DomainFinding;
  });
}
