# R9.1-D — Fasting, Circadian Shift-Work, Menstrual Cycle & Mental Health Intelligence

## Overview
Phase R9.1-D delivers individualized, transparent clinical decision support across **W19–W25** and consciousness-aware stop criteria (**W30**) in `SHUDDHO`.

## Architecture & Guarantees (`E05` Closed)

1. **Multi-Category Fasting Decision Classification (`src/clinical-safety/fastingSafetyEngine.ts`)**:
   - Every evaluation assigns an explicit `decision_category`:
     - `eligible_for_consideration`
     - `eligible_with_precautions`
     - `clinical_review_required`
     - `not_recommended`
     - `contraindicated`
     - `insufficient_information`
   - Populates individualized `monitoring_cadence_en/bn` and consciousness-aware `stop_criteria_en/bn` (e.g., break fast immediately for BG `< 70 mg/dL` or `> 300 mg/dL`, dizziness, presyncope, palpitations, nausea/vomiting, or binge-restrict rebound urges).
   - **SGLT2i Euglycemic DKA Guard (`E05`):** Even shorter fasting windows (`<16h`, e.g., `12h–15h`) under SGLT2 inhibitors enforce `eligible_with_precautions` / `clinical_review_required` with explicit medical supervision and ketone/hydration stop criteria, never passing cleanly as zero-risk.

2. **Dynamic Shift-Work & Date-Specific Fasting Configuration (`src/clinical-safety/mealTimingEngine.ts`, `src/engine/weeklyPlanner.ts`, `src/components/tabs/DietChartTab.tsx`)**:
   - Supports `12:12`, `14:10`, `16:8`, `18:6`, `custom`, and `none` regimens without overriding gentle `12:12` circadian spacing or recalculating Day plans back to hardcoded `16h`.
   - Evaluates eating windows spanning midnight (e.g., `06:00 PM` to `04:00 AM` for night-shift workers) using circular modulo-1440 timing arithmetic (`spans_midnight: true`) and explicitly separates `planned_fasting_hours`, `overnight_fasting_hours`, and `patient_completed_fasting_hours`.
   - Each weekly day resolves its concrete `calendar_date` (`resolvePlanDayCalendarDate`) and runs date-specific cycle + fasting safety checks (`day_specific_overrides?.[dayNumber]`).

3. **Optional Uncertainty-Aware, Date-Specific Menstrual Cycle Engine (`src/engine/r91/menstrualCycleEngine.ts`)**:
   - **Zero universal assumptions**: Never applies a hardcoded 28-day cycle length or Day-14 ovulation forecast. Uses `getEffectiveLmpForReferenceDate` with configurable `menstrual_duration_days` and `post_menstrual_days`, emitting regular-rollover uncertainty caveats rather than extrapolating far beyond observed cycles.
   - Respects per-phase fasting preferences (`fasting_phase_preferences`) and adjusts day-level nutrition guidance per calendar date across `WeeklyDietPlan`, `DietChartTab`, `r6PrescriptionComposer`, `dualReportEngine`, and `PatientDietReportView`.
   - Emits explicit uncertainty states (`observed_regular`, `irregular_unpredictable`, `amenorrhea_or_absent`, `insufficient_cycle_data`, `not_applicable`) and blocks aggressive fasting on amenorrhea (`RED-S`).

4. **Mental Health & Eating Disorder Safeguards (`W23`, `W24`)**:
   - Eating disorder history, active purging, adolescent body-image restriction, and bipolar/psychosis instability trigger `HARD_STOP` (`FASTING_ED_OR_PSYCHIATRIC_STOP`).
   - Emotional eating / binge-restrict cycle / severe anxiety or panic flag fasting as `not_recommended`.
   - Meal-delay shakiness / dizziness (`hypoglycemia_like_delay_symptoms`) enforces `clinical_review_required` and glucose screening.
