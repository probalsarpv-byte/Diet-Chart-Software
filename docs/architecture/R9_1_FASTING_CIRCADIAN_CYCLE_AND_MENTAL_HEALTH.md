# R9.1-D — Fasting, Circadian Shift-Work, Menstrual Cycle & Mental Health Intelligence

## Overview
Phase R9.1-D delivers individualized, transparent clinical decision support across **W19–W25** and consciousness-aware stop criteria (**W30**) in `SHUDDHO`.

## Architecture & Guarantees

1. **Multi-Category Fasting Decision Classification (`src/clinical-safety/fastingSafetyEngine.ts`)**:
   - Every evaluation assigns an explicit `decision_category`:
     - `eligible_for_consideration`
     - `eligible_with_precautions`
     - `clinical_review_required`
     - `not_recommended`
     - `contraindicated`
     - `insufficient_information`
   - Populates individualized `monitoring_cadence_en/bn` and consciousness-aware `stop_criteria_en/bn` (e.g., break fast immediately for BG `< 70 mg/dL` or `> 300 mg/dL`, dizziness, presyncope, palpitations, nausea/vomiting, or binge-restrict rebound urges).

2. **Dynamic Shift-Work & Day-Specific Fasting Configuration (`src/clinical-safety/mealTimingEngine.ts`, `src/engine/weeklyPlanner.ts`, `src/components/tabs/DietChartTab.tsx`)**:
   - Supports `12:12`, `14:10`, `16:8`, `18:6`, `custom`, and `none` regimens.
   - Evaluates eating windows spanning midnight (e.g., `06:00 PM` to `04:00 AM` for night-shift workers) using circular modulo-1440 timing arithmetic (`spans_midnight: true`).
   - Supports day-specific overrides (`day_specific_overrides?.[dayNumber]`) and renders exact dynamic 24-hour timeline bars in `DietChartTab.tsx`.

3. **Optional Uncertainty-Aware Menstrual Cycle Engine (`src/engine/r91/menstrualCycleEngine.ts`)**:
   - **Zero universal assumptions**: Never applies a hardcoded 28-day cycle length or Day-14 ovulation forecast.
   - Emits explicit uncertainty states (`observed_regular`, `irregular_unpredictable`, `amenorrhea_or_absent`, `insufficient_cycle_data`, `not_applicable`).
   - Blocks aggressive fasting when `amenorrhea_absent` is present (Low Energy Availability / RED-S safeguard) and caps unreviewed irregular/PCOS patterns at gentle `<= 12h` circadian rhythm.
   - Provides calendar event and symptom logging in `StepPopulationSpecific.tsx`.

4. **Mental Health & Eating Disorder Safeguards (`W23`, `W24`)**:
   - Eating disorder history, active purging, adolescent body-image restriction, and bipolar/psychosis instability trigger `HARD_STOP` (`FASTING_ED_OR_PSYCHIATRIC_STOP`).
   - Emotional eating / binge-restrict cycle / severe anxiety or panic flag fasting as `not_recommended`.
   - Meal-delay shakiness / dizziness (`hypoglycemia_like_delay_symptoms`) enforces `clinical_review_required` and glucose screening.
