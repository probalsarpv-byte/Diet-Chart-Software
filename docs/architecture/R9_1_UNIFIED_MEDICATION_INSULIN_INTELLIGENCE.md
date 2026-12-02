# SHUDDHO R9.1 — Unified Medication Reconciliation, Multiple Insulin Regimens & Diabetes Pharmacotherapy Intelligence (`W04`, `W05`, `W26–W29`)

**Commit Phase:** R9.1-A  
**Core Modules:**
- `src/engine/canonicalMedicationReconciliation.ts`
- `src/engine/r5InsulinEngine.ts`
- `src/engine/r5MedicationSearchEngine.ts`
- `src/engine/r5MedicationNutritionEngine.ts`
- `src/engine/r7/medicationNutritionIntelligence.ts`
- `src/engine/dniEngine.ts`
- `src/engine/conflictResolver.ts`
- `src/engine/r5NutritionContract.ts`
- `src/engine/diseaseRules.ts`
- `src/engine/weeklyPlanner.ts`
- `src/clinical-safety/fastingSafetyEngine.ts`

---

## 1. Unified Canonical Medication Reconciliation (`resolveUnifiedPatientMedications`)

Replaces fragmented downstream reads of legacy `patient.active_medications` with one single source of truth:
1. **Priority:** Structured `R5MedicationRecord[]` (explicit argument or `patient.medication_records`) takes strict authority over legacy string lists. Verified `"no current medications"` prevents ghost fallback.
2. **Legacy String Fallback:** When only `patient.active_medications[]` exists, strings are mapped to `R5MedicationRecord` strictly marked `verification_status: 'unverified'`, `source: 'legacy_record'`, `requires_reconciliation: true`.
3. **Fixed-Dose Combination Splitting:** Decomposes multi-ingredient drugs (`Glimepiride + Metformin`, `Empagliflozin + Linagliptin`, `Dapagliflozin + Metformin`, `Sitagliptin + Metformin`, `Pioglitazone + Metformin`, etc.) so every active ingredient triggers its pharmacokinetic, DNI, fasting, and nutrition safety checks.
4. **Status Isolation:** Discontinued, historical, held, and completed records are excluded from active exposure lists.

---

## 2. Multiple Insulin Regimen Fidelity (`analyzeInsulinRegimen`)

Preserves **every active insulin product** and **every administration timestamp** (`insulin_products[]`, `administration_events[]`), removing single-summary truncation and `administration_times?.[0]` loss:
- Distinguishes:
  - `basal_only` (Glargine, Detemir, Degludec)
  - `nph_only` (NPH / Isophane)
  - `rapid_acting_mealtime` (Aspart, Lispro, Glulisine)
  - `regular_insulin` (Regular / Soluble human insulin — 30 min pre-meal sync)
  - `premixed_fixed_ratio` (70/30, 50/50, 75/25, Ryzodeg/Mixtard/NovoMix)
  - `basal_plus_regular`
  - `nph_plus_rapid`
  - `nph_plus_regular`
  - `basal_bolus_multiple_daily_injections`
  - `continuous_subcutaneous_insulin_pump` / `automated_insulin_delivery`
  - `mixed_unknown_requires_reconciliation` (Generic unverified `"insulin"` without subtype is never fabricated as Regular insulin; flagged for clinical reconciliation while enforcing full hypoglycemia safety)
- **Hard Boundary:** Zero autonomous ICR or ISF invention (`prescriber_icr` and `prescriber_isf` remain `undefined` unless supplied by the licensed prescriber).

---

## 3. Multi-Class Diabetes Pharmacotherapy (`analyzeCombinedDiabetesMedications`)

Evaluates 10 pharmacologic classes simultaneously across single agents and decomposed combinations:
- Insulin, Sulfonylurea, Meglitinide, SGLT2 Inhibitor, GLP-1 Receptor Agonist, Dual GIP/GLP-1 Agonist (`tirzepatide`), DPP-4 Inhibitor, Biguanide (`metformin`), Thiazolidinedione (`pioglitazone`/`rosiglitazone`), Alpha-Glucosidase Inhibitor (`acarbose`/`miglitol`).
- Propagates combined hypoglycemia risk tier, SGLT2i euglycemic DKA carbohydrate/hydration boundaries, GLP-1 delayed gastric emptying / protein protection, TZD sodium/edema screening, and AGI pure-glucose (non-sucrose) hypoglycemia rescue instruction.

---

## 4. Unified DNI, Food Conflict & Timing Buffer Reconciliation (`W04`, `W29`)

1. **CYP3A4 Selective Grapefruit Rule:** `RULE_STATIN_COQ10` no longer enforces a blanket grapefruit prohibition across non-CYP3A4 statins (`rosuvastatin`, `pravastatin`, `fluvastatin`, `pitavastatin`). A dedicated `RULE_STATIN_CYP3A4_GRAPEFRUIT` applies strictly to `atorvastatin`, `simvastatin`, and `lovastatin`. `conflictResolver.ts` honors reconciled drug identity before flagging grapefruit/জাম্বুরা.
2. **Levothyroxine Unified Timing Rule:** Reconciled across `r5MedicationNutritionEngine.ts`, `r7/medicationNutritionIntelligence.ts`, `diseaseRules.ts`, `dniEngine.ts`, and `r5NutritionContract.ts` (`timing_buffers`): empty stomach plain water **`>= 60 minutes` before breakfast/food/coffee** AND **`>= 4.0 hours` separated from Calcium, Iron, Magnesium, Zinc**.
3. **Disease Rules Audit (`W04`):** Removed unconditional 12–14h fasting mandates from `t2d_ir`, `fatty_liver`, `metabolic_syndrome`, and `rheumatoid_arthritis` in `src/engine/diseaseRules.ts`, deferring any structured fasting decision strictly to the safety & clinical eligibility engine.
4. **End-to-End Insulin & Medication Contract Propagation (`E01`):**
   - `buildR5NutritionContract` (`src/engine/r5NutritionContract.ts`) enforces strict low-GI / low-sugar rules across insulin, sulfonylureas, meglitinides, and GLP-1/SGLT2i therapy, sets structured per-event timing & CHO targets (`meal_carbohydrate_targets`, `snack_schedule_requirements`, `rapid_acting_insulin_warning`), preserves **every active administration timestamp** (rather than truncating to index 0), and marks basal-only regimens without prandial spikes cleanly (`evening_snack.clinically_indicated_snack: false`).
   - Fixed cooked-grain cap scaling (`addScaledGrainAnchor` in `weeklyPlanner.ts`) multiplies `maxGrainG` proportionally by raw-to-cooked FDC hydration factor on `boiled*` entries, while `r8/substitutionEngine.ts` enforces drug-nutrient/GI bounds across automatic & flexible swaps and `PracticeContext.tsx` propagates `updateR5Medications` staleness across all workspaces.
4. **Contract & Meal Plan Propagation:** `R5NutritionAdjustmentContract.meal_schedule_rules.timing_buffers`, `insulin_regimen`, and `diabetes_medications_risk` flow directly into `weeklyPlanner.ts`, enforcing breakfast/meal consistency and blocking unmonitored fasting overrides on insulin/secretagogue regimens.
