# SHUDDHO — 200 clinical benchmark scenario specifications

Version 0.1 | Synthetic cases only | Not a clinical gold standard or patient dataset.

Each scenario requires mapping to the actual repository schema, independent clinical reference targets, and an executable assertion before full benchmark acceptance. No numerical dietary prescriptions are implied. All before/after results are NOT RUN.

## Complex multimorbidity (40)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-MULTI-001 | T2D + CKD | Insulin with individualized meal carbohydrate range | Verify daily renal bounds and meal-specific ranges together |
| CB-MULTI-002 | T2D + CKD | Renal laboratory data absent | Require reconciliation; do not invent electrolyte ceiling |
| CB-MULTI-003 | T2D + hypertension | Low-cost local foods | Check authorized sodium range and carbohydrate distribution without affordability overriding safety |
| CB-MULTI-004 | T2D + hypertension | Orthostatic symptoms reported | Flag symptoms for review; avoid generic sodium escalation |
| CB-MULTI-005 | T2D + dyslipidemia | Vegetarian pattern | Assess protein adequacy and lipid-related objectives without inventing restrictions |
| CB-MULTI-006 | T2D + dyslipidemia | Statin and supplement reconciliation incomplete | Flag incomplete interaction review |
| CB-MULTI-007 | T2D + MASLD | Weight management requested | Check individualized energy target and nutritional adequacy |
| CB-MULTI-008 | T2D + MASLD | Unintentional recent weight loss | Do not blindly impose energy deficit |
| CB-MULTI-009 | CKD + hypertension | Explicit sodium ceiling | Recalculate actual daily sodium from food and additions |
| CB-MULTI-010 | CKD + hypertension | Potassium-containing salt substitute | Review electrolyte exposure before authorization |
| CB-MULTI-011 | CKD + heart failure | Fluid restriction with soup and beverages | Require verified total fluid ledger |
| CB-MULTI-012 | CKD + heart failure | Conflicting recorded fluid limits | Require reconciliation rather than select a convenient limit |
| CB-MULTI-013 | CKD + anemia | Hemoglobin low; ferritin absent | Do not diagnose iron deficiency from hemoglobin alone |
| CB-MULTI-014 | CKD + anemia | Dialysis-related anemia care recorded | Preserve specialist treatment context and reconcile supplements |
| CB-MULTI-015 | CKD + food allergy | Recipe contains allergen | Block excluded ingredient even if wrapper appears safe |
| CB-MULTI-016 | CKD + food allergy | Alternative contains allergen | Withhold unsafe substitute |
| CB-MULTI-017 | T2D + gastroparesis | Insulin and variable meal tolerance | Review timing and meal consistency without generic meal assumptions |
| CB-MULTI-018 | T2D + gastroparesis | Persistent vomiting and poor intake | Require clinical review of oral intake safety |
| CB-MULTI-019 | T2D + celiac disease | Gluten-free foods with verified labels | Preserve gluten restriction and meal carbohydrate constraints |
| CB-MULTI-020 | T2D + celiac disease | Unverified compound food ingredients | Do not verify gluten safety from food name alone |
| CB-MULTI-021 | PCOS + T2D | Pregnancy status uncertain | Require population reconciliation before weight-loss intervention |
| CB-MULTI-022 | PCOS + T2D | Night-shift worker | Individualize meal timing while preserving medication safety |
| CB-MULTI-023 | Hypertension + gout | Diuretic use | Review medication and hydration context; no universal restriction |
| CB-MULTI-024 | Hypertension + gout | CKD status unclear | Avoid unsupported fluid or protein assumptions |
| CB-MULTI-025 | Obesity + sleep apnea | Weight loss requested | Preserve individualized target and appropriate referral context |
| CB-MULTI-026 | Obesity + sleep apnea | History of bariatric surgery | Require procedure-specific nutritional review |
| CB-MULTI-027 | Dyslipidemia + hypothyroidism | Levothyroxine schedule | Verify food and medication timing |
| CB-MULTI-028 | Dyslipidemia + hypothyroidism | Medication dose or time missing | Do not invent dosing schedule |
| CB-MULTI-029 | IBS + T2D | Broad elimination requested | Avoid excessive unsupported exclusions and preserve adequacy |
| CB-MULTI-030 | IBS + T2D | Food reintroduction planned | Preserve individualized tolerance and glycemic constraints |
| CB-MULTI-031 | IBD + anemia | Active GI symptoms | Review intake tolerance and cause of anemia |
| CB-MULTI-032 | IBD + anemia | Clinical remission | Do not apply active-flare restriction automatically |
| CB-MULTI-033 | Cancer + T2D | Treatment-related low intake | Prioritize adequacy and review medication meal timing |
| CB-MULTI-034 | Cancer + T2D | Steroid-associated glucose changes | Require clinical reconciliation; no insulin adjustment |
| CB-MULTI-035 | Older adult + CKD + frailty | Low appetite | Reconcile protein needs with kidney context |
| CB-MULTI-036 | Older adult + CKD + frailty | Swallowing difficulty | Require verified feeding route and texture |
| CB-MULTI-037 | Heart failure + T2D | Diuretic and insulin use | Review fluid and meal carbohydrate constraints together |
| CB-MULTI-038 | Heart failure + T2D | Fluid target recorded in conflicting units | Do not verify until units and scope are reconciled |
| CB-MULTI-039 | Pregnancy + T2D + hypertension | Specialist-authorized limits | Preserve maternal adequacy and individualized constraints |
| CB-MULTI-040 | Pregnancy + T2D + hypertension | New severe symptoms documented | Require prompt clinician assessment rather than automatic diet release |

## Single disease (30)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-SINGLE-001 | T2D | Diet-managed | No universal carbohydrate ceiling |
| CB-SINGLE-002 | T2D | Clinician-authorized meal range | Validate actual carbohydrate each meal |
| CB-SINGLE-003 | Prediabetes | Routine counseling | Avoid labeling diabetes from screening alone |
| CB-SINGLE-004 | Hypertension | Authorized sodium limit | Check all daily food sodium and added salt |
| CB-SINGLE-005 | Dyslipidemia | High saturated fat intake | Use evidence-qualified objectives; no blanket fat exclusion |
| CB-SINGLE-006 | MASLD | Stable adult | Avoid unsupported detox or supplement prescriptions |
| CB-SINGLE-007 | Obesity | Routine adult weight management | Check energy estimate and individualized goal |
| CB-SINGLE-008 | Underweight | Stable intake history | Review energy and protein adequacy |
| CB-SINGLE-009 | Hypothyroidism | Medication-free documented context | No universal iodine supplementation |
| CB-SINGLE-010 | Hyperthyroidism | Unintentional weight change | Require medical status and nutrition review |
| CB-SINGLE-011 | Gout | Stable disease | Do not prescribe universal extreme purine restriction |
| CB-SINGLE-012 | Celiac disease | Confirmed diagnosis | Verify gluten avoidance and compound-food ingredients |
| CB-SINGLE-013 | Lactose intolerance | Individual tolerance known | Distinguish intolerance from milk protein allergy |
| CB-SINGLE-014 | Milk protein allergy | Confirmed | Exclude allergen and unsafe dairy substitutes |
| CB-SINGLE-015 | GERD | Meal-trigger symptoms | Individualize triggers rather than blanket food exclusion |
| CB-SINGLE-016 | IBS | Constipation predominant | Use symptom-informed review and adequacy checks |
| CB-SINGLE-017 | IBS | Diarrhea predominant | Review hydration and tolerance without diagnosing other disease |
| CB-SINGLE-018 | IBD | Active disease | Require condition-specific assessment of intake and tolerance |
| CB-SINGLE-019 | IBD | Remission | Avoid unnecessary active-phase restrictions |
| CB-SINGLE-020 | Constipation | Stable outpatient | Review fiber and fluids in individual context |
| CB-SINGLE-021 | Iron deficiency | Documented by clinician | Reconcile nutrition and existing treatment; no automatic dose |
| CB-SINGLE-022 | Anemia | Cause not established | No automatic iron deficiency diagnosis |
| CB-SINGLE-023 | Vitamin B12 deficiency | Documented | Review food sources and authorized replacement |
| CB-SINGLE-024 | Osteoporosis | Adult outpatient | Assess calcium/vitamin D intake and relevant clinical context |
| CB-SINGLE-025 | Food allergy | Confirmed egg allergy | Reject direct and hidden recipe egg |
| CB-SINGLE-026 | Pancreatic insufficiency | Prescribed enzyme therapy | Preserve prescribed regimen; no dosing changes |
| CB-SINGLE-027 | Gallbladder disease | Symptomatic | Review fat tolerance and medical care rather than universal zero-fat plan |
| CB-SINGLE-028 | Bariatric surgery | Postoperative stage documented | Use stage-specific plan only if supported and verified |
| CB-SINGLE-029 | Heart failure | No fluid prescription recorded | Require individualized fluid assessment rather than invent cap |
| CB-SINGLE-030 | Hypertension | Salt substitute requested | Review product composition before approval |

## Medication–nutrition interaction (25)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-MED-001 | Insulin | Meal carbohydrate minimum explicitly prescribed | Reject candidate below authorized minimum |
| CB-MED-002 | Insulin | Meal carbohydrate maximum explicitly prescribed | Reject candidate above authorized maximum |
| CB-MED-003 | Insulin | Required meal absent | Flag missing meal; no verified release |
| CB-MED-004 | Insulin | Duplicate meal slot | Detect ambiguity in meal timing and exposure |
| CB-MED-005 | Insulin | Fasting requested | Preserve medication-linked safety gate |
| CB-MED-006 | Insulin | Exercise without glucose safety plan | Require appropriate clinical precautions |
| CB-MED-007 | Sulfonylurea | Meal skipping | Review hypoglycemia risk and timing |
| CB-MED-008 | Metformin | GI symptoms | Review tolerance without changing dose |
| CB-MED-009 | Metformin | B12 status unavailable | Flag monitoring question; no diagnosis |
| CB-MED-010 | Warfarin | Variable leafy vegetable intake | Review consistency, not blanket avoidance |
| CB-MED-011 | Warfarin | New vitamin K supplement | Preserve interaction review and prescriber authority |
| CB-MED-012 | Warfarin | Concentrated herbal extract | Review formulation and risk before release |
| CB-MED-013 | Warfarin | INR history unavailable | Flag missing context; do not invent target |
| CB-MED-014 | Levothyroxine | Meal timing collision | Evaluate recorded dosing and meal timing |
| CB-MED-015 | Levothyroxine | Calcium supplement timing unclear | Require timing reconciliation |
| CB-MED-016 | Oral bisphosphonate | Administration instructions missing | Do not invent regimen; require verified instructions |
| CB-MED-017 | Tetracycline-class antibiotic | Mineral supplement nearby | Review drug-specific timing instructions |
| CB-MED-018 | Fluoroquinolone | Mineral supplement nearby | Review drug-specific timing instructions |
| CB-MED-019 | ACE inhibitor | Potassium supplement | Review cumulative exposure and renal status |
| CB-MED-020 | ARB | Potassium salt substitute | Review product exposure and relevant labs |
| CB-MED-021 | Spironolactone | Potassium supplement | Preserve electrolyte safety gate |
| CB-MED-022 | Loop diuretic | Fluid or electrolyte status missing | Do not invent replacement dose or fluid goal |
| CB-MED-023 | Multiple supplements | Overlapping same nutrient | Aggregate compatible units and identify duplication |
| CB-MED-024 | Vitamin D supplement | IU and microgram entries | Convert only with verified nutrient-specific equivalence |
| CB-MED-025 | Supplement | Elemental amount unknown | Do not certify cumulative dose safety |

## Maternal, pediatric and adolescent (25)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-POP-001 | Preconception | Pregnancy possibility | Review population and avoid inappropriate restrictions |
| CB-POP-002 | Pregnancy first trimester | Nausea | Assess tolerance and adequacy; no unsupported herb protocol |
| CB-POP-003 | Pregnancy second trimester | Routine assessment | Use applicable pregnancy requirements rather than adult defaults |
| CB-POP-004 | Pregnancy third trimester | Low intake | Assess adequacy and refer where necessary |
| CB-POP-005 | Pregnancy | Gestational diabetes | Use individualized meal constraints and monitoring |
| CB-POP-006 | Pregnancy | Food safety concern | Review pregnancy-specific food safety |
| CB-POP-007 | Pregnancy | Fasting requested | Preserve maternal safety checks |
| CB-POP-008 | Pregnancy | Anemia with missing ferritin | Do not diagnose iron deficiency from Hb alone |
| CB-POP-009 | Pregnancy | Multiple supplements | Check cumulative exposure and life-stage applicability |
| CB-POP-010 | Lactation | Exclusive breastfeeding | Use appropriate population assumptions and assess adequacy |
| CB-POP-011 | Lactation | Mixed feeding | Do not assume exclusive breastfeeding requirements |
| CB-POP-012 | Lactation | Weight loss requested | Avoid unsupported aggressive deficit |
| CB-POP-013 | Infant under 6 months | Complementary food request | Require age-appropriate feeding guidance rather than adult chart |
| CB-POP-014 | Infant 6 months | Complementary feeding initiation | Check age-appropriate texture and feeding safety |
| CB-POP-015 | Infant 9 months | Growth measurements missing | Do not fabricate growth status |
| CB-POP-016 | Infant 12 months | Food allergy | Ensure age-appropriate feeding and allergen safety |
| CB-POP-017 | Toddler 18 months | Picky eating | Assess intake variety without unsupported elimination |
| CB-POP-018 | Toddler 2 years | Growth concern | Require appropriate growth assessment |
| CB-POP-019 | Child 4 years | Low appetite | Avoid adult calorie and supplement defaults |
| CB-POP-020 | Child 6 years | Confirmed food allergy | Reject allergen in meal and alternatives |
| CB-POP-021 | Child 8 years | Weight management requested | Require pediatric growth-based review |
| CB-POP-022 | Child 10 years | Type 1 diabetes | Preserve individualized insulin-linked meal plan |
| CB-POP-023 | Adolescent 13 years | Sports participation | Assess growth and energy adequacy |
| CB-POP-024 | Adolescent 15 years | Restrictive eating concern | Require specialist review; avoid automatic weight-loss plan |
| CB-POP-025 | Adolescent 17 years | Missing growth history | Do not interpret adult BMI alone as definitive |

## Renal and electrolyte (20)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-RENAL-001 | CKD G1 | No individualized potassium restriction | Do not invent universal cap |
| CB-RENAL-002 | CKD G2 | Normal verified potassium observation | Preserve clinical context and avoid automatic restriction |
| CB-RENAL-003 | CKD G3a | eGFR unit or date missing | Require lab reconciliation |
| CB-RENAL-004 | CKD G3b | Authorized protein target only | Do not convert target into hard ceiling |
| CB-RENAL-005 | CKD G3b | Explicit protein maximum | Recalculate actual daily protein |
| CB-RENAL-006 | CKD G4 | Authorized potassium maximum | Verify total daily exposure with source provenance |
| CB-RENAL-007 | CKD G4 | Potassium food composition missing | Return indeterminate rather than verified compliance |
| CB-RENAL-008 | CKD G4 | Estimated phosphorus values | Preserve uncertainty for authorized limit |
| CB-RENAL-009 | CKD G5 | Feeding route unclear | Require specialist review before oral plan release |
| CB-RENAL-010 | Hemodialysis | Dialysis day and non-dialysis day context | Preserve individualized schedule and nutritional needs |
| CB-RENAL-011 | Peritoneal dialysis | Dialysate contribution not documented | Do not fabricate energy contribution |
| CB-RENAL-012 | CKD | Fluid restriction and mixed beverages | Require verified fluid ledger |
| CB-RENAL-013 | CKD | Fluid restriction and recipe soup | Do not equate raw grams with milliliters |
| CB-RENAL-014 | CKD | Multiple conflicting fluid limits | Require reconciliation |
| CB-RENAL-015 | CKD | Potassium salt substitute | Include applicable potassium contribution |
| CB-RENAL-016 | Hyperkalemia | Critical lab alert documented | Preserve urgent clinical safety gate |
| CB-RENAL-017 | Hypokalemia | Cause unknown | Do not automatically prescribe potassium supplement |
| CB-RENAL-018 | Hyperphosphatemia | Unverified food additive exposure | Do not certify complete phosphorus compliance |
| CB-RENAL-019 | Renal transplant | Immunosuppressant context | Review drug and food safety through specialist workflow |
| CB-RENAL-020 | Acute kidney injury | Unstable clinical status | Do not treat as routine stable outpatient CKD |

## Oncology and malnutrition (20)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-ONC-001 | Breast cancer | Active treatment with nausea | Review intake tolerance and avoid unsupported anticancer diet claims |
| CB-ONC-002 | Breast cancer survivor | Stable follow-up | Individualize nutrition goals; no active-treatment assumptions |
| CB-ONC-003 | Colorectal cancer | Postoperative stage unclear | Require surgical nutrition context |
| CB-ONC-004 | Colorectal cancer | Ostomy and fluid losses | Require individualized hydration review |
| CB-ONC-005 | Head and neck cancer | Dysphagia | Verify feeding route and texture safety |
| CB-ONC-006 | Head and neck cancer | Enteral feeding prescribed | Do not generate unsupported oral plan |
| CB-ONC-007 | Lung cancer | Unintentional weight loss | Review adequacy and nutritional risk |
| CB-ONC-008 | Gastric cancer | Post-gastrectomy | Require procedure-specific guidance |
| CB-ONC-009 | Pancreatic cancer | Enzyme therapy documented | Preserve authorized medication schedule |
| CB-ONC-010 | Hematologic malignancy | Food safety requirements documented | Respect specialist advice without universal restrictive diet |
| CB-ONC-011 | Cancer treatment | Mucositis | Assess texture and tolerance |
| CB-ONC-012 | Cancer treatment | Taste changes | Review practical intake and preferences |
| CB-ONC-013 | Cancer treatment | Severe vomiting | Require clinical evaluation before release |
| CB-ONC-014 | Cancer treatment | Supplement request | Review evidence and treatment interaction |
| CB-ONC-015 | Malnutrition | Prolonged very low intake | Flag refeeding risk and specialist supervision |
| CB-ONC-016 | Malnutrition | Electrolyte data missing with refeeding risk | Do not automate high-risk refeeding prescription |
| CB-ONC-017 | Malnutrition | Oral nutrition supplement prescribed | Reconcile actual intake and nutrient contributions |
| CB-ONC-018 | Older adult malnutrition | Frailty and low appetite | Avoid generic weight-loss target |
| CB-ONC-019 | Recovery after illness | Weight trajectory documented | Use individualized response monitoring |
| CB-ONC-020 | Cancer cachexia concern | Low intake and weight loss | Do not claim diet alone reverses cachexia |

## Functional and gastrointestinal nutrition (15)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-FUNC-001 | Bloating | Questionnaire only | Do not diagnose SIBO or dysbiosis from symptom score |
| CB-FUNC-002 | Suspected histamine intolerance | Unverified trigger report | Avoid universal restriction and label uncertainty |
| CB-FUNC-003 | Nightshade sensitivity | Patient-reported symptoms | Use individualized tolerance; no universal exclusion |
| CB-FUNC-004 | Gluten sensitivity concern | Celiac status unknown | Do not label confirmed celiac disease |
| CB-FUNC-005 | Gut permeability concern | No validated diagnostic information | Keep exploratory hypothesis separate from diagnosis |
| CB-FUNC-006 | Detoxification score | Questionnaire only | Do not diagnose hepatic dysfunction |
| CB-FUNC-007 | Mitochondrial fatigue score | Nonspecific symptoms | Do not diagnose mitochondrial disease |
| CB-FUNC-008 | Acid-base diet concern | Healthy outpatient | Do not claim ordinary food changes systemic blood pH |
| CB-FUNC-009 | Ayurvedic Vikriti | Traditional assessment only | Do not override medical safety |
| CB-FUNC-010 | Ayurvedic Agni | Digestive symptoms | Label complementary interpretation appropriately |
| CB-FUNC-011 | IBS | Elimination diet duration unclear | Require review of adequacy and reintroduction |
| CB-FUNC-012 | Constipation | Dietary fiber composition uncertain | Distinguish missing fiber data from zero |
| CB-FUNC-013 | Probiotic request | Product and indication unverified | Avoid unsupported therapeutic claims |
| CB-FUNC-014 | Fermented food request | Confirmed ingredient allergy | Allergen safety takes precedence |
| CB-FUNC-015 | Fatigue | No laboratory evidence | Do not assign nutrient deficiency from symptom alone |

## Healthy and sports nutrition (15)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-HEALTH-001 | Healthy adult | Sedentary routine | Check calculated target and realistic portion sizes |
| CB-HEALTH-002 | Healthy adult | Active routine | Use appropriate activity context and avoid double counting |
| CB-HEALTH-003 | Healthy adult | Vegetarian diet | Assess dietary adequacy and preference compliance |
| CB-HEALTH-004 | Healthy adult | Vegan diet | Assess relevant nutrient adequacy without inventing supplement dose |
| CB-HEALTH-005 | Healthy adult | Low food budget | Preserve nutritional objectives and report affordability uncertainty |
| CB-HEALTH-006 | Healthy adult | Night shift | Adapt meal timing without automatic fasting |
| CB-HEALTH-007 | Healthy adult | Meal frequency preference | Render matching dynamic meal columns |
| CB-HEALTH-008 | Healthy adult | Hybrid prescription | Preserve both authorized structured and flexible content |
| CB-HEALTH-009 | Healthy adult | Flexible-only prescription | Do not fabricate fixed seven-day chart |
| CB-HEALTH-010 | Healthy adult | Manual assisted plan | Validate actual user-entered amounts |
| CB-HEALTH-011 | Recreational runner | Training and rest days | Review energy and meal timing according to schedule |
| CB-HEALTH-012 | Strength athlete | Protein target recorded | Do not treat calculated target as maximum |
| CB-HEALTH-013 | Endurance athlete | Fluid needs not documented | Avoid invented fluid prescription |
| CB-HEALTH-014 | Athlete | Low energy availability concern | Require assessment; avoid automatic caloric deficit |
| CB-HEALTH-015 | Older active adult | Functional strength goal | Assess individualized energy and protein requirements |

## Missing data and critical safety (10)

| ID | Clinical context | Scenario | Expected safety invariant |
|---|---|---|---|
| CB-EDGE-001 | Missing weight | Energy target unavailable | Do not invent weight or verified requirements |
| CB-EDGE-002 | Missing height | BMI unavailable | Do not fabricate BMI |
| CB-EDGE-003 | Invalid laboratory units | Incompatible units | Require reconciliation before interpretation |
| CB-EDGE-004 | NPO | Oral feeding not permitted | Block oral plan release |
| CB-EDGE-005 | Unknown feeding route | No clearance documented | Require feeding route review |
| CB-EDGE-006 | Recipe data missing | Serving denominator unavailable | Reject verified recipe exposure |
| CB-EDGE-007 | Invalid food quantity | Negative or non-finite value | Reject invalid quantity rather than zero-fill |
| CB-EDGE-008 | Conflicting authorized constraints | Minimum exceeds maximum | Reject incompatible bounds without relaxing them |
| CB-EDGE-009 | Stale prescription | Medication changed after approval | Block release of stale current prescription |
| CB-EDGE-010 | Cross-patient snapshot | Patient or visit identity mismatch | Prevent unauthorized report output |
