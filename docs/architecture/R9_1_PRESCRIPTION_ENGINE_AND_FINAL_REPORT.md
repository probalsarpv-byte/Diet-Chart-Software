# R9.1-E — Cross-Protocol Safety Gate, Remaining R9 Closures & Centralized Final Patient Prescription

## Overview
Phase R9.1-E resolves **W06**, **W08**, **W09**, and **W16–W18**, uniting safety gating and patient dispensation under a single deterministic governance architecture.

## Architecture & Guarantees

1. **Remaining R9 Integrity Closures (`W09`)**:
   - **Full Flexible Selection-Space Validation (`src/engine/r9/personalizedRecipeIntelligence.ts`)**: `validatePatientRecipeAuthorization` Branch A enforces cartesian/envelope combination validation across all remaining Flexible Prescription meal rules using `validateFlexibleSelectionSpace(..., { allowNarrowing: false })` and blocks unassociated recipes that claim neither an active Structured Diet Plan nor an approved Flexible Prescription.
   - **Strict Pending Transaction Isolation (`recoverPendingRecipeTransaction` & `src/context/PracticeContext.tsx`)**: Pending recipe journals belonging to another `(patientId, visitId)` recover strictly to their isolated storage keys and never overwrite or leak into the active React workspace state (`recoveredForActiveContext === false`).

2. **Integrated Cross-Protocol Final Safety Gate (`src/engine/r91/crossProtocolSafetyGate.ts`, `W06`, `W08`)**:
   - Wired directly into `validateReportReleaseEligibility` (`Check 16`) inside `src/engine/reports/dualReportEngine.ts`:
     - **Medication–Meal Timing Collisions**: Levothyroxine `<45–60 min` food separation and `<4.0h` Calcium/Iron/Magnesium/Zinc supplement spacing.
     - **Insulin/Secretagogue + Fasting / Exercise**: Blocks `>12h` fasting and vigorous/prolonged unbuffered exercise lacking pre-exercise glucose and rapid-carb hypoglycemia precautions.
     - **Cumulative Supplement UL & Anticoagulant Interactions**: Enforces cumulative daily ceilings (Magnesium `350 mg`, Vitamin D `4000 IU`, Zinc `40 mg`, Iron `45 mg`) and Warfarin bleeding interaction hazards.
     - **Hydration vs `fluid_ml_max`**: Blocks release whenever prescribed protocol hydration exceeds `fluid_ml_max` or clinical fluid limits.
     - **Module Dirty/Hard-Stop State**: Blocks stale/dirty Protocol Studio outputs unless explicitly reviewed and cleared.

3. **Centralized Final Patient Prescription, Persistent Snapshots & Context Fingerprint Governance (`W16–W18`, `E02`, `E06`, `E07`)**:
   - Removed duplicate Patient Printout clutter from Diet Chart (`DietChartTab.tsx` routes forward cleanly to Protocol Studio or Report Hub / Final Patient Prescription).
   - `assembleFinalPatientPrescriptionPackage`, `computeFinalPrescriptionFingerprint`, `recordFinalPrescriptionApprovalSnapshot`, and `loadPersistedFinalPrescriptionSnapshot` (`src/engine/r91/finalPrescriptionGovernance.ts`) require a persisted, checksum-verified `FinalPrescriptionSnapshot` (`shuddho_final_approval_${patientId}_${visitId}`). Missing or drifted stored approvals fail closed with zero `!storedFingerprint` bypass.
   - Any post-approval mutation across medications, insulin timing, diet plan, flexible snapshot, R4 protocol studio, labs, or approved recipes leaves the historical frozen snapshot unmodified while blocking live patient release (`btn-print-report` / `btn-print-patient-report`) until genuine clinician re-approval (`btn-approve-final-rx` or upstream approval sync).
   - Cross-protocol safety gate (`crossProtocolSafetyGate.ts`, `E06`) delegates supplement cumulative/pediatric/pregnancy/unknown-dose UL checks to `calculateR7SupplementExposure`, checks every medication administration event for Levothyroxine/PPI/mineral chelation collisions, prefers structured Exercise flags (`glucose_monitoring_required`, `hypoglycemia_rescue_precaution_verified`, `medical_clearance_verified`), and deduplicates dietary fluids against hydration.
   - Recipe safety (`personalizedRecipeIntelligence.ts`, `E07`) aggregates duplicate ingredient weights before checking daily ceilings/mutual exclusivity/required food groups and verifies `recipe_version`, `authorized_recipe_fingerprint`, and `linked_meal_id` in atomic transaction commits.
