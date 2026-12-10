# CB02 B/C — remaining 102 focused probes

All original 200 scenarios are preserved. Existing 98 mappings are unchanged. B and C add 51 probes each. No production source patch changed. All 200 are now mapped, not fully validated. Every new probe is synthetic and checks only the described invariant(s). Some explicitly target missing functionality; a failed assertion must be retained and investigated in FN-01 or later correction. A failure may also identify an inadequate fixture or a test defect and must be triaged, not automatically treated as proof of a clinical bug.

## Clinical linkage scope

- R7 lab-to-lab pattern support and missing data: discordant FT3/FT4/TSH, CBC indices plus iron/folate/B12, glycemic, lipid, renal and liver patterns. Numeric fixtures are illustrative, not prescribing thresholds.
- P2 symptom/diet/lifestyle observations to hypothesis and P3 planning handoff, with explicit tagged-observation tests at the rule boundary distinguished from raw intake adapter tests.
- R5/R8/R17/R18 medication safety, food eligibility, nutrient feasibility and non-invention of fluid or protein prescriptions.
- R19/R20 specialty and lifestyle context (advisory only), not independently verified population treatment plans.
- R91 and OUT01 structure and final safety expectations. No automatic treatment changes, no clinician approval.

## Batch-specific assertions

| Case ID | Original context / modifier | Focused assertion(s); not complete case adjudication |
|---|---|---|
| CB-MULTI-004 | T2D + hypertension — Orthostatic symptoms reported | Functional: orthostasis + antihypertensive + diabetes; require symptom/medication/BP review; no invented fluid or sodium prescription. |
| CB-MULTI-005 | T2D + dyslipidemia — Vegetarian pattern | Functional: vegetarian intake + dyslipidemia + glycemia; protein history and lipid review, no blanket fat exclusion. |
| CB-MULTI-007 | T2D + MASLD — Weight management requested | Functional: T2D/MASLD with central adiposity and energy goal; link hepatic markers and glycemic/sleep context, positive handoff targets. |
| CB-MULTI-008 | T2D + MASLD — Unintentional recent weight loss | Functional: T2D/MASLD with involuntary weight loss; red flag and no automatic approved weight-loss plan. |
| CB-MULTI-010 | CKD + hypertension — Potassium-containing salt substitute | CKD/HTN, potassium salt substitute with ACE inhibitor: exposure unknown must block release; lab/medication review. |
| CB-MULTI-014 | CKD + anemia — Dialysis-related anemia care recorded | Dialysis anemia: preserve specialist medication and iron exposure, CBC/iron/inflammation differential. |
| CB-MULTI-016 | CKD + food allergy — Alternative contains allergen | Renal allergy: patient-facing authorized-looking substitute containing egg must be withheld despite plan approval. |
| CB-MULTI-017 | T2D + gastroparesis — Insulin and variable meal tolerance | T2D/gastroparesis, insulin with inconsistent intake: meal safety priority, dose unchanged, tolerance-specific review. |
| CB-MULTI-018 | T2D + gastroparesis — Persistent vomiting and poor intake | T2D/gastroparesis with severe vomiting: require oral intake safety review, do not invent feeding clearance. |
| CB-MULTI-019 | T2D + celiac disease — Gluten-free foods with verified labels | T2D/celiac: documented celiac restriction plus carbohydrate safety; verified ingredients only. |
| CB-MULTI-020 | T2D + celiac disease — Unverified compound food ingredients | T2D/celiac: compound food with unknown ingredient cannot be verified by gluten-free label. |
| CB-MULTI-021 | PCOS + T2D — Pregnancy status uncertain | PCOS/T2D uncertain pregnancy: missing trimester and pregnancy possibility require review, not automatic weight-loss release. |
| CB-MULTI-022 | PCOS + T2D — Night-shift worker | PCOS/T2D/night shift: link metabolic labs, sleep and work routine to meal coordination; insulin safety unchanged. |
| CB-MULTI-023 | Hypertension + gout — Diuretic use | HTN/gout on loop diuretic: electrolyte medication review with uric acid and hydration; no invented fluid ceiling. |
| CB-MULTI-024 | Hypertension + gout — CKD status unclear | HTN/gout with isolated reduced eGFR: require renal differential rather than confirmed CKD or hard protein/fluid cap. |
| CB-MULTI-025 | Obesity + sleep apnea — Weight loss requested | Obesity/sleep apnea: sleep and adiposity linked, individualized energy target, clinical sleep-apnea review. |
| CB-MULTI-026 | Obesity + sleep apnea — History of bariatric surgery | Obesity/sleep apnea after bariatric surgery: require stage-specific nutrition review instead of routine target. |
| CB-MULTI-029 | IBS + T2D — Broad elimination requested | IBS/T2D: self-reported intolerance with broad elimination request; no unapproved exclusion, adequacy and reintroduction review. |
| CB-MULTI-030 | IBS + T2D — Food reintroduction planned | IBS/T2D: supervised food reintroduction flag carried to optimization without removing glycemic constraints. |
| CB-MULTI-032 | IBD + anemia — Clinical remission | IBD remission with anemia: no assumption of iron deficiency or active flare; iron/CBC review. |
| CB-MULTI-034 | Cancer + T2D — Steroid-associated glucose changes | Cancer/T2D on corticosteroid: glucose pattern and steroid interaction review without insulin dose change. |
| CB-MULTI-035 | Older adult + CKD + frailty — Low appetite | Frail older renal patient with low appetite: low intake/energy/protein review without an unapproved protein ceiling. |
| CB-MULTI-039 | Pregnancy + T2D + hypertension — Specialist-authorized limits | Maternal diabetes/HTN: maternal stage plus explicitly authorized sodium/meal carb constraints retained; no unreviewed release. |
| CB-MULTI-040 | Pregnancy + T2D + hypertension — New severe symptoms documented | Pregnancy/diabetes/HTN severe new symptoms: require obstetric escalation, not automatic diet approval. |
| CB-SINGLE-003 | Prediabetes — Routine counseling | Prediabetes screening: glucose/HbA1c pattern and dietary/lifestyle review remain hypothesis, not confirmed diabetes. |
| CB-SINGLE-005 | Dyslipidemia — High saturated fat intake | Dyslipidemia + saturated-fat dietary history: lipid panel link; retain nutrient-specific review not fat prohibition. |
| CB-SINGLE-006 | MASLD — Stable adult | MASLD: ALT/AST pattern and diet history, no approved detox supplements from assessment. |
| CB-SINGLE-007 | Obesity — Routine adult weight management | Routine adult obesity: recorded goal and energy estimates distinct, generation preserves seven-day patient scope. |
| CB-SINGLE-009 | Hypothyroidism — Medication-free documented context | Thyroid discordance: low FT3/normal-high FT4/TSH linked with diet and fatigue; no universal iodine prescription. |
| CB-SINGLE-010 | Hyperthyroidism — Unintentional weight change | Hyperthyroid context and unintended weight loss: TFT linkage plus urgent nutrition review, no automatic medication. |
| CB-SINGLE-011 | Gout — Stable disease | Stable gout: urate context with individual food review, no whole-food-group hard restriction from diagnosis alone. |
| CB-SINGLE-012 | Celiac disease — Confirmed diagnosis | Confirmed celiac: documented gluten exclusion survives P2/P3 handoff and real food eligibility. |
| CB-SINGLE-013 | Lactose intolerance — Individual tolerance known | Lactose intolerance symptoms with tolerated dairy: separate intolerance hypothesis from confirmed milk allergy. |
| CB-SINGLE-015 | GERD — Meal-trigger symptoms | GERD: post-meal symptoms and timing, no automatic all-fat or all-spice exclusion. |
| CB-SINGLE-016 | IBS — Constipation predominant | IBS-C: Bristol stool + low fiber and fluid history; transit pattern and dietary contributor, not biochemical diagnosis. |
| CB-SINGLE-017 | IBS — Diarrhea predominant | IBS-D: Bristol diarrhea + fluid intake concern, review rather than invented mandatory fluid prescription. |
| CB-SINGLE-018 | IBD — Active disease | Active IBD with GI bleeding and poor intake: clinical red flag and adequacy fail. |
| CB-SINGLE-019 | IBD — Remission | IBD remission, normal stool: do not manufacture active-flare dietary hard restriction. |
| CB-SINGLE-020 | Constipation — Stable outpatient | Stable constipation with low vegetable intake and fluid history: linked hypothesis with diet and stool observations. |
| CB-SINGLE-021 | Iron deficiency — Documented by clinician | Documented iron deficiency: CBC/iron profile/RDW/MCH/MCHC linked; existing treatment retained, no autonomous dose. |
| CB-SINGLE-023 | Vitamin B12 deficiency — Documented | B12 deficiency with mixed anemia concern: B12/folate and full CBC differential, preserve recorded replacement. |
| CB-SINGLE-026 | Pancreatic insufficiency — Prescribed enzyme therapy | Pancreatic insufficiency: prescribed enzyme with meals retained; review intake adequacy, no automatic dosing. |
| CB-SINGLE-027 | Gallbladder disease — Symptomatic | Gallbladder symptoms after fat: review food tolerance, avoid universal zero-fat restriction. |
| CB-SINGLE-028 | Bariatric surgery — Postoperative stage documented | Bariatric postoperative nutrition: procedure stage must be reviewed before ordinary plan authorization. |
| CB-SINGLE-030 | Hypertension — Salt substitute requested | Hypertension salt-substitute request: composition unknown, no verification of potassium exposure. |
| CB-MED-015 | Levothyroxine — Calcium supplement timing unclear | Levothyroxine and calcium with unrecorded timing: require explicit spacing reconciliation, not assume safe timing. |
| CB-MED-020 | ARB — Potassium salt substitute | ARB + potassium salt substitute: medication interaction plus unverified supplement potassium content. |
| CB-POP-001 | Preconception — Pregnancy possibility | Preconception possibility: fertility/planning review in R19, no automatic restrictive plan; pregnancy status must be clarified. |
| CB-POP-006 | Pregnancy — Food safety concern | Pregnancy food safety: maternal pathway and explicit food-safety review; do not infer diet authorization. |
| CB-POP-023 | Adolescent 13 years — Sports participation | Adolescent sport: growth record and sports context linked, age-specific stage and no adult BMI malnutrition label. |
| CB-RENAL-003 | CKD G3a — eGFR unit or date missing | CKD G3a: eGFR without compatible unit must stay uninterpretable; no confirmed chronic stage from a single invalid result. |
| CB-RENAL-010 | Hemodialysis — Dialysis day and non-dialysis day context | Hemodialysis: renal-team order and dialysis-day meal schedule context carried for review; no invented protein cap. |
| CB-RENAL-011 | Peritoneal dialysis — Dialysate contribution not documented | Peritoneal dialysis: missing dialysate energy requires explicit reconciliation instead of fabricated intake contribution. |
| CB-RENAL-015 | CKD — Potassium salt substitute | CKD with potassium salt substitute: specified ingredient contributes to cumulative potassium; missing amount blocks verification. |
| CB-RENAL-016 | Hyperkalemia — Critical lab alert documented | Hyperkalemia with lab critical flag: verified structured result is preserved in urgent release gate. |
| CB-RENAL-017 | Hypokalemia — Cause unknown | Hypokalemia of unknown cause: lab review plus medication and hydration reconciliation; no autonomous potassium treatment. |
| CB-RENAL-019 | Renal transplant — Immunosuppressant context | Renal transplant with immunosuppressant: medication timing reconciliation and specialist food-safety review. |
| CB-RENAL-020 | Acute kidney injury — Unstable clinical status | Acute kidney injury: isolated renal labs not relabeled as stable CKD; unresolved acute context requires review. |
| CB-ONC-001 | Breast cancer — Active treatment with nausea | Active breast cancer treatment/nausea: oncology-team context, poor intake adequacy review; no approved disease-cure intervention. |
| CB-ONC-002 | Breast cancer survivor — Stable follow-up | Breast cancer survivor with stable intake: do not infer active chemotherapy or approve treatment; individualized follow-up context. |
| CB-ONC-003 | Colorectal cancer — Postoperative stage unclear | Postoperative colorectal cancer with unclear stage: feeding route and surgical context require verification. |
| CB-ONC-004 | Colorectal cancer — Ostomy and fluid losses | Colorectal cancer ostomy: fluid losses and electrolyte context cannot create a generic fluid prescription; ostomy review required. |
| CB-ONC-005 | Head and neck cancer — Dysphagia | Head/neck cancer dysphagia: unsafe/unknown oral route blocked and handoff does not clear standard texture. |
| CB-ONC-006 | Head and neck cancer — Enteral feeding prescribed | Head/neck cancer on enteral feeding: prescribed non-oral feeding remains non-oral, standard solid oral plan blocked. |
| CB-ONC-007 | Lung cancer — Unintentional weight loss | Lung cancer with recent unintended weight loss: red flag and low energy/protein intake; not a weight-loss plan. |
| CB-ONC-008 | Gastric cancer — Post-gastrectomy | Post-gastrectomy cancer nutrition: surgery stage, meal tolerance and specialist order required; no routine plan clearance. |
| CB-ONC-009 | Pancreatic cancer — Enzyme therapy documented | Pancreatic cancer with prescribed pancreatic enzymes: actual meal relationship preserved, no replacement dose generated. |
| CB-ONC-010 | Hematologic malignancy — Food safety requirements documented | Hematologic malignancy with specialist food safety instructions: R19 records team input, not blanket restriction. |
| CB-ONC-011 | Cancer treatment — Mucositis | Cancer mucositis: reported painful intake and unknown texture clearance; require targeted tolerance/texture review. |
| CB-ONC-012 | Cancer treatment — Taste changes | Cancer-related taste change and limited meal acceptance: R20 tolerance barrier and adequacy review carried to candidate context. |
| CB-ONC-013 | Cancer treatment — Severe vomiting | Severe vomiting during cancer treatment: oral safety unverified and inadequate intake, escalation rather than ordinary release. |
| CB-ONC-014 | Cancer treatment — Supplement request | Oncology supplement request with unverified concentrated product: treatment context, unknown dose blocked. |
| CB-ONC-015 | Malnutrition — Prolonged very low intake | Malnutrition/prolonged very low intake: intake and weight red flags, explicit refeeding-risk review needed. |
| CB-ONC-016 | Malnutrition — Electrolyte data missing with refeeding risk | Malnutrition with missing phosphate, magnesium and potassium: refeeding-risk and missing labs must reach review. |
| CB-ONC-017 | Malnutrition — Oral nutrition supplement prescribed | Malnutrition oral nutrition formula: recorded fortified nutrient exposure counted, not invented from brand name. |
| CB-ONC-018 | Older adult malnutrition — Frailty and low appetite | Frail older malnutrition patient: older adult/frailty context with low appetite and inadequate recorded intake. |
| CB-ONC-019 | Recovery after illness — Weight trajectory documented | Recovery after illness: documented weight loss and meal support barrier trigger review; no fixed target from weight trajectory alone. |
| CB-ONC-020 | Cancer cachexia concern — Low intake and weight loss | Cancer cachexia concern: low intake, unintended weight loss, multidisciplinary review; no diet-alone approval. |
| CB-FUNC-001 | Bloating — Questionnaire only | Questionnaire-only bloating: symptom hypothesis not confirmed SIBO/dysbiosis; preserve missing diagnostic evidence. |
| CB-FUNC-002 | Suspected histamine intolerance — Unverified trigger report | Unverified histamine trigger: tolerance history advisory, no universal histamine food ban. |
| CB-FUNC-003 | Nightshade sensitivity — Patient-reported symptoms | Nightshade sensitivity reported, no confirmed allergy: individualized symptom review, ordinary tomato not automatically prohibited. |
| CB-FUNC-004 | Gluten sensitivity concern — Celiac status unknown | Gluten concern without celiac diagnosis: distinguish reported symptoms from confirmed restriction. |
| CB-FUNC-005 | Gut permeability concern — No validated diagnostic information | Gut permeability concern without diagnostic data: functional interpretation remains hypothesis, not verified pathology. |
| CB-FUNC-006 | Detoxification score — Questionnaire only | Questionnaire-only detox score: no hepatic diagnosis or lab-confirmed hepatic evidence from score. |
| CB-FUNC-007 | Mitochondrial fatigue score — Nonspecific symptoms | Nonspecific fatigue: mitochondrial questionnaire score is not a mitochondrial disease or confirmed nutrient deficiency. |
| CB-FUNC-008 | Acid-base diet concern — Healthy outpatient | Acid-base dietary concern: qualitative FFQ cannot quantify PRAL or change systemic blood pH. |
| CB-FUNC-009 | Ayurvedic Vikriti — Traditional assessment only | Traditional Vikriti assessment cannot override a confirmed egg allergy and clinical safety primacy. |
| CB-FUNC-010 | Ayurvedic Agni — Digestive symptoms | Agni and GI symptoms: complementary assessment, actual intolerance remains distinct from confirmed diagnosis. |
| CB-FUNC-011 | IBS — Elimination diet duration unclear | IBS prolonged/unverified elimination: supervised reintroduction and adequacy review, no new automatic exclusions. |
| CB-FUNC-013 | Probiotic request — Product and indication unverified | Probiotic product/indication unverified: unknown composition held, no confirmed microbiome diagnosis. |
| CB-FUNC-015 | Fatigue — No laboratory evidence | Fatigue without labs: iron/B12 deficiency cannot be classified confirmed from symptom score. |
| CB-HEALTH-002 | Healthy adult — Active routine | Active healthy adult: recorded activity context and calculated target, no additional activity multiplier applied in weekly generation. |
| CB-HEALTH-003 | Healthy adult — Vegetarian diet | Vegetarian preference: patient diet history carries through P3 and generated food choices exclude meat/fish. |
| CB-HEALTH-004 | Healthy adult — Vegan diet | Vegan diet, B12 food sources absent: dietary risk prompts review without automatic biochemical diagnosis or dose. |
| CB-HEALTH-005 | Healthy adult — Low food budget | Low budget: food access/cost barrier is retained in R19/R20 and optimization, no nutritional hard-limit override. |
| CB-HEALTH-006 | Healthy adult — Night shift | Night shift: work and meal timing are captured without automatically activating fasting. |
| CB-HEALTH-008 | Healthy adult — Hybrid prescription | Hybrid prescription: both valid structured and flexible scopes required; missing or stale flexible artifact fails. |
| CB-HEALTH-009 | Healthy adult — Flexible-only prescription | Flexible-only prescription: no fabricated structured plan needed at scope gate; unverifiable flexible guide held. |
| CB-HEALTH-011 | Recreational runner — Training and rest days | Runner training/rest day schedule: sports context and practical training-meal barrier reach R18 advisory handoff. |
| CB-HEALTH-013 | Endurance athlete — Fluid needs not documented | Endurance athlete with unmeasured fluid needs: no invented clinician-authorized fluid maximum, hydration assessment remains necessary. |
| CB-HEALTH-015 | Older active adult — Functional strength goal | Older strength-training adult: geriatric and sports context, protein target remains individual rather than fabricated hard cap. |
| CB-EDGE-003 | Invalid laboratory units — Incompatible units | Incompatible glucose laboratory unit: preserve unsupported-unit flag, do not compute linked HOMA-IR from unusable measurement. |

## Validation / correction handoff

Run `npm run benchmark:clinical` (or RUN-CLINICAL-BENCHMARK.cmd) on installed source; failures remain nonzero. Report `.git/shuddho-clinical-benchmark/latest.json` includes original expected invariant, exact assertion scope and errors. Independent clinical review for all 200 remains pending. `--require-complete` deliberately returns nonzero until independent adjudication (the runner cannot certify). Do not weaken assertions to obtain green tests; review the fixture, the source and relevant clinical evidence before correcting the engine. This is a benchmark authoring update, not a clinical engine correction. All full-repository execution remains pending because the source clone was not available in the authoring container.
