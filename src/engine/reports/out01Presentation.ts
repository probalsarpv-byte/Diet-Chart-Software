/** OUT-01 presentation-only helpers. No nutrition calculations or new clinical authority. */
export type OutputLanguage = 'bn' | 'en';
export function localText(bn: boolean, bangla: string | undefined, english: string | undefined): string {
  return (bn ? bangla?.trim() || english?.trim() : english?.trim() || bangla?.trim()) || '';
}
export function localNumber(value: number, lang: OutputLanguage): string {
  return Number.isFinite(value) ? new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-US', { maximumFractionDigits: 3, useGrouping: false }).format(value) : '';
}
export function positiveWeight(value: unknown, lang: OutputLanguage): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? `${localNumber(value, lang)} ${lang === 'bn' ? 'গ্রাম' : 'g'}` : '';
}
export interface MealSlot { meal_slot: string; title_bn: string; title_en: string; target_time: string }
export function mealColumns(days: readonly { meals: readonly MealSlot[] }[]) {
  const slots = new Map<string, { key: string; title_bn: string; title_en: string; times: Set<string> }>();
  for (const day of days) for (const meal of day.meals) {
    // Missing identifiers are not merged with other named meal slots.
    const key = meal.meal_slot || `title:${meal.title_en}:${meal.title_bn}`;
    if (!slots.has(key)) slots.set(key, {key, title_bn: meal.title_bn, title_en: meal.title_en, times: new Set()});
    const entry = slots.get(key)!;
    entry.times.add(meal.target_time || '');
  }
  return [...slots.values()].map(({times,...slot}) => ({...slot, commonTime: times.size === 1 ? [...times][0] : ''}));
}
export function mealKey(meal: MealSlot): string { return meal.meal_slot || `title:${meal.title_en}:${meal.title_bn}`; }
export function chunk<T>(items: readonly T[], size = 4): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('Invalid page column limit');
  const out: T[][] = []; for(let i=0;i<items.length;i+=size) out.push(items.slice(i,i+size)); return out;
}
export interface PatientProjectionIdentity { patient_identity: { id: string; visit_id: string }; is_released: boolean; report_type: string }
export interface SealedProjection<T extends PatientProjectionIdentity> { patient_id: string; visit_id: string; approval_fingerprint: string; patient_projection: T | null }
/** Caller must use canonical verified snapshot loader and live release gate, not a user-supplied flag. */
export function selectSealedOutput<T extends PatientProjectionIdentity>(args: { snapshot: SealedProjection<T> | null | undefined; integrityValid: boolean; liveReady: boolean; fingerprint: string; patientId: string; visitId: string }): T | null {
  const {snapshot:s, integrityValid, liveReady, fingerprint, patientId, visitId} = args;
  if (!liveReady || !integrityValid || !s || !patientId || !visitId || !fingerprint || s.patient_id !== patientId || s.visit_id !== visitId || s.approval_fingerprint !== fingerprint) return null;
  const p=s.patient_projection;
  return p?.report_type === 'PATIENT_LIFESTYLE_PRESCRIPTION' && p.is_released === true && p.patient_identity?.id === patientId && p.patient_identity?.visit_id === visitId ? p : null;
}
export interface AssessmentIdentity { patientId: string; visitId: string; isApproved: boolean; approvedBy?: string; approvalDate?: string; analysisInvalidatedAt?: string; sectionA_patientInfo: { id: string }; sectionN_clinicianReview: {status: string}; sectionK_clinicalSafety: {hardStops: string[]} }
export function assessmentPrintEligible(report: AssessmentIdentity, patientId: string, visitId: string | undefined, currentScope: boolean, analysisInvalidatedAt?: string): boolean {
  return Boolean(currentScope && patientId && visitId && report.patientId === patientId && report.sectionA_patientInfo.id === patientId && report.visitId === visitId && report.isApproved === true && report.approvedBy?.trim() && report.approvalDate && !report.analysisInvalidatedAt && !analysisInvalidatedAt && report.sectionN_clinicianReview.status === 'fully_approved' && report.sectionK_clinicalSafety.hardStops.length === 0);
}
