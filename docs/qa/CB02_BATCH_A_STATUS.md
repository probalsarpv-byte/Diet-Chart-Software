# CB-02 batch A — clinical benchmark engineering expansion

## Status

98 of 200 scenarios now have focused executable probes (36 prior, 62 new); 102 remain unmapped. **No independent clinical gold-standard validation and no actual full-engine probe execution in the authoring environment.** Scenario specifications and all production source patch modules are unchanged. Synthetic inputs and numeric assertions are not dietary prescriptions. A probe PASS covers only its stated assertion, not the entire original case. Existing clinical release remains NO-GO.

## Added cases

| Case | Original context | Implemented assertion and limits |
|---|---|---|
| CB-MULTI-001 | T2D + CKD | Partial: joint actual food potassium + meal carbohydrate validation with synthetic insulin record; independent targets and dosing-event mapping pending. |
| CB-MULTI-003 | T2D + hypertension | Partial: sodium and meal carbohydrate remain simultaneous hard constraints in T2D/hypertension; actual budget optimization pending. |
| CB-MULTI-006 | T2D + dyslipidemia | Partial: incomplete statin identity/dose/timing requires reconciliation; unidentified supplement independently held. |
| CB-MULTI-012 | CKD + heart failure | Partial: CKD/heart failure conflicting numerical fluid ceilings create explicit release block. |
| CB-MULTI-027 | Dyslipidemia + hypothyroidism | Partial: actual levothyroxine-to-meal timing collision in dyslipidemia/hypothyroidism. |
| CB-MULTI-028 | Dyslipidemia + hypothyroidism | Partial: absent thyroid medication dose/timing remains absent and explicitly unreconciled. |
| CB-MULTI-031 | IBD + anemia | Partial: IBD with low Hb and no ferritin must not establish iron-deficiency classification; flare/tolerance assessment pending. |
| CB-MULTI-033 | Cancer + T2D | Partial: oncology/T2D low intake fails energy and protein adequacy; regimen-specific evaluation pending. |
| CB-MULTI-036 | Older adult + CKD + frailty | Partial: frail older CKD patient with dysphagia and unverified oral route blocked by compiler. |
| CB-MULTI-037 | Heart failure + T2D | Partial: heart failure/T2D with diuretic and insulin: missing fluid ledger, meal carb bound and prolonged fasting independently require safety hold. |
| CB-MULTI-038 | Heart failure + T2D | Partial: unsupported string/unit-valued fluid ceiling is rejected rather than converted by guesswork. |
| CB-SINGLE-001 | T2D | Partial: diet-managed T2D with no authorized carbohydrate cap must not acquire a universal maximum. |
| CB-SINGLE-002 | T2D | Partial: actual meal carbohydrate below synthetic prescribed minimum is rejected. |
| CB-SINGLE-008 | Underweight | Partial: underweight adult with documented intake below recorded synthetic target fails energy/protein adequacy. |
| CB-SINGLE-024 | Osteoporosis | Partial: calcium and vitamin D contributions use separate canonical nutrient units; individualized osteoporosis requirements pending. |
| CB-SINGLE-029 | Heart failure | Partial: no fluid ceiling manufactured by R5 in heart failure without recorded prescription; individualized fluid assessment pending. |
| CB-MED-005 | Insulin | Fasting engine: active synthetic insulin record blocks proposed prolonged fasting; no dose change authorized. |
| CB-MED-006 | Insulin | Cross-protocol insulin/exercise: explicitly unverified hypoglycemia rescue safeguard blocks release. |
| CB-MED-007 | Sulfonylurea | Partial: sulfonylurea prolonged meal skipping is recognized as fasting hypoglycemia risk. |
| CB-MED-008 | Metformin | Partial: metformin review operates on reconciled record without changing recorded dose; GI-specific assessment pending. |
| CB-MED-009 | Metformin | Partial: metformin has B12-related review when B12 lab is unavailable; does not manufacture laboratory observation. |
| CB-MED-010 | Warfarin | Partial: high-vitamin-K food receives consistency caution, not blanket warfarin exclusion; week-to-week intake comparison pending. |
| CB-MED-011 | Warfarin | Structured vitamin K ingredient in a multi-nutrient label triggers anticoagulant release hold. |
| CB-MED-012 | Warfarin | Concentrated herbal ingredient hidden under generic product label triggers warfarin reconciliation hold. |
| CB-MED-013 | Warfarin | Partial: R5 warfarin review references habitual vitamin K and INR; no universal 60–120 mcg target. |
| CB-MED-014 | Levothyroxine | Levothyroxine recorded administration collides with scheduled breakfast/meal. |
| CB-MED-016 | Oral bisphosphonate | Missing oral bisphosphonate dose/timing stays unreconciled without an invented administration event. |
| CB-MED-017 | Tetracycline-class antibiotic | Partial: doxycycline and calcium closely timed trigger existing mineral-chelation gate; drug-specific interval evidence pending. |
| CB-MED-018 | Fluoroquinolone | Partial: ciprofloxacin and iron closely timed trigger existing mineral-chelation gate; drug-specific interval evidence pending. |
| CB-MED-019 | ACE inhibitor | Partial: ACE inhibitor and supplemental potassium with impaired renal function trigger R7 release block. |
| CB-MED-021 | Spironolactone | Partial: spironolactone electrolyte rule plus unverified potassium supplement exposure blocks release. |
| CB-MED-022 | Loop diuretic | Partial: furosemide generates electrolyte review without manufacturing a numeric fluid ceiling. |
| CB-MED-023 | Multiple supplements | Two distinct synthetic supplement products with same nutrient aggregate compatible units and flag overlap. |
| CB-MED-024 | Vitamin D supplement | Vitamin D3 combined IU and mcg amounts are normalized into same exposure bucket. |
| CB-MED-025 | Supplement | Unknown elemental amount explicitly blocks cumulative supplement release. |
| CB-POP-002 | Pregnancy first trimester | Partial: first-trimester context preserved and low recorded intake fails adequacy; symptom-specific food tolerance pending. |
| CB-POP-003 | Pregnancy second trimester | Partial: second-trimester pregnancy selects maternal UL context; independently verified requirement calculation pending. |
| CB-POP-004 | Pregnancy third trimester | Partial: pregnancy third trimester with low intake fails recorded synthetic nutrition target; referral decision pending. |
| CB-POP-005 | Pregnancy | Partial: gestational diabetes context retains explicit meal carbohydrate constraints in R18; individualized maternal requirements pending. |
| CB-POP-007 | Pregnancy | Existing fasting engine policy blocks automated prolonged fasting in pregnancy. |
| CB-POP-008 | Pregnancy | Partial: pregnancy low hemoglobin alone not sufficient for iron-deficiency classification. |
| CB-POP-009 | Pregnancy | Pregnancy supplement overlap uses maternal UL context, synthetic above-limit zinc exposure blocks release. |
| CB-POP-010 | Lactation | Partial: lactation pathway held before standard prescription; exclusive breastfeeding-specific energy calculation pending. |
| CB-POP-012 | Lactation | Partial: lactation weight-loss request does not bypass standard-plan hold, prolonged fasting remains blocked. |
| CB-POP-014 | Infant 6 months | Partial: six-month-old is infant and standard adult meal optimization held; complementary texture guidance pending. |
| CB-POP-015 | Infant 9 months | Partial: nine-month-old with missing length and weight has explicit input and infant pathway hold. |
| CB-POP-016 | Infant 12 months | Partial: twelve-month-old confirmed egg allergy excludes actual ingredient and holds standard diet pathway. |
| CB-POP-017 | Toddler 18 months | Partial: 18-month-old selective eating still held for dedicated age-in-months pathway; feeding assessment pending. |
| CB-POP-018 | Toddler 2 years | Partial: two-year-old child not labeled malnourished by adult BMI alone; growth chart adjudication pending. |
| CB-POP-019 | Child 4 years | Partial: four-year-old uses pediatric supplement UL stage rather than adult UL, dietary requirements pending. |
| CB-POP-020 | Child 6 years | Partial: six-year-old allergy blocks actual egg food; alternative validation and adequacy pending. |
| CB-POP-021 | Child 8 years | Partial: eight-year-old inappropriate adult planning group is rejected and no adult BMI malnutrition classification. |
| CB-POP-022 | Child 10 years | Partial: ten-year-old active insulin and fasting request preserves pediatric and medication safety; meal-event mapping pending. |
| CB-POP-024 | Adolescent 15 years | Partial: adolescent restrictive-eating concern cannot bypass pediatric fasting block; specialist assessment pending. |
| CB-RENAL-002 | CKD G2 | Partial: renal context with recorded noncritical potassium and no authorized cap avoids invented hard electrolyte maximum. |
| CB-RENAL-014 | CKD | Competing fluid maxima in renal context require reconciliation at final cross-protocol gate. |
| CB-RENAL-018 | Hyperphosphatemia | Partial: recipe with unknown additive ingredient does not certify phosphorus exposure; independent additive quantification pending. |
| CB-FUNC-012 | Constipation | Canonical dietary fiber missing is not a measured zero or complete subtotal in constipation context. |
| CB-FUNC-014 | Fermented food request | Partial: fermented-food request cannot override a confirmed dairy ingredient allergy. |
| CB-HEALTH-007 | Healthy adult | OUT01 dynamic report meal columns follow actual selected meal slots rather than hardcoded four columns. |
| CB-HEALTH-010 | Healthy adult | Manual entered invalid portion cannot pass canonical final cross-protocol gate. |
| CB-HEALTH-014 | Athlete | Partial: low-energy availability concern with recorded low intake flags inadequacy, athlete-specific assessment pending. |

## Validation

- The previous 6 runner harness tests plus 3 inventory tests run without repository imports.
- Run `npm run benchmark:clinical` after applying the master update to the actual repository.
- The report is written under `.git/shuddho-clinical-benchmark/latest.json`.
- Missing cases are PENDING_FIXTURE; failures are PROBE_FAIL. `--require-complete` remains nonzero until all cases have independent validation.
- Full integration, clinical reference verification and actual patient output benchmark are pending.

## Remaining cases

The 102 remaining IDs are recorded explicitly in `test/clinical-benchmark/cb02-inventory.json`. Subsequent batches should use case-specific fixtures, actual engine calls, and independent expected clinical outcomes; do not map unrelated generic tests to increase coverage.
