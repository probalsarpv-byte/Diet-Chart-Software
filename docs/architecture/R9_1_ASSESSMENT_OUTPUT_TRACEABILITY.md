# SHUDDHO R9.1 — 14-Domain Functional Assessment to Clinical Output Traceability Matrix (`W03`)

**Status:** Audited & Updated for R9.1-A  
**Questionnaire Registry:** `src/questionnaire/registry.ts` (`v2.2.0`, 190 `coreQuestions` across 14 domains)  
**Primary Handoff & Analysis Engines:**
- `src/engine/assessment/p2HandoffAdapter.ts`
- `src/engine/r5SystemsNetworkEngine.ts`
- `src/engine/p2/evidenceAggregator.ts`
- `src/engine/p2/clinicalRuleRegistry.ts`
- `src/engine/r5NutritionContract.ts`
- `src/clinical-safety/fastingSafetyEngine.ts`

---

## 1. Traceability Principles & Honesty Standard

Every captured field in the 14-domain assessment is classified explicitly by its verified downstream effect:
1. **Direct Clinical Rule / Safety Gate (`Safety / Nutrition Rule`):** Drives hard safety stops, fasting eligibility, medication/mineral timing buffers, nutrient constraints, or clinical alerts.
2. **Functional Matrix & ATM Observation (`Matrix / Pre-Intervention Report`):** Deterministically creates domain-mapped Antecedent, Trigger, or Mediator observations (`PATIENT_REPORTED`, never falsely promoted to `LAB_SUPPORTED`) when positive risk or symptomatic options are selected. Benign/negative options produce zero dysfunction findings.
3. **Clinician Context / Documentation Only (`Documentation Only — No Automated Downstream Rule`):** Recorded in assessment state and displayed in clinician clinical review / intake summary without autonomous clinical rule mutation.

---

## 2. Domain-by-Domain Traceability Summary

| # | Domain (`registry.ts`) | Questions | Wired Clinical / Matrix Effect | UI / Clinician Context Only (Honest Non-Rule Classification) |
|---|---|---:|---|---|
| 1 | `clinical_history` | 24 | `chief_complaint`, `symptom_onset_timeline`, `trigger_event_history`, `family_chronic_history` -> ATM Antecedent/History; `pregnancy_gestational_week`, `pregnancy_blood_pressure_edema` -> Masanumasika pregnancy & gestational safety (`AssessmentContext`, `masanumasikaPregnancyAnalysis`) | `recent_infections_antibiotics`, `childhood_illness_history`, `surgical_history_past`, `symptom_progression_trend`, `environmental_mold_exposure`, `family_early_cardiovascular`, `past_hospitalizations_count`, `dental_health_amalgams`, `chronic_pain_syndrome`, `previous_covid_infection_severity`, `patient_primary_goal`, `lactation_milk_supply_perception`, `oncology_treatment_phase`, `renal_dialysis_status`, `cardio_*`, `surgical_days_post_op` |
| 2 | `anthropometrics` | 20 | `unintentional_weight_loss` -> Structural Integrity ATM Mediator & malnutrition alert; measured BMI/waist/weight -> BMR/TDEE, energy floor, fasting underweight stop (`<18.5 kg/m²`) | Secondary body composition narrative items (`weight_loss_amount_kg`, `weight_trend_last_year`, `body_fat_distribution`, `highest_adult_weight_kg`, `lowest_adult_weight_kg`, `peripheral_edema_present`, `clothing_fit_recent`, `neck_circumference_bracket`, `muscle_wasting_loss_strength`, `visceral_belly_firmness`, `facial_puffiness_morning`, `calf_thinning_sarcopenia`, `pediatric_growth_percentile`, `geriatric_falls_balance_history`, `underweight_*`, `oncology_weight_loss_pct_6m`, `renal_edema_hands_eyelids`) |
| 3 | `metabolic` | 18 | `postprandial_fatigue`, `sugar_carbohydrate_cravings`, `blood_pressure_history` -> P2 Metabolic Rule / Matrix; **R9.1-A newly wired:** `shakiness_if_meal_delayed`, `reactive_hypoglycemia_timing` -> Energy Hypoglycemia Pattern Mediator (`OBS_ENERGY_HYPO_SYMPTOM_Q`) & fasting caution | `diagnosed_diabetes_prediabetes`, `nocturnal_urination_frequency`, `excessive_thirst_polydipsia`, `acanthosis_nigricans_skin_tags`, `high_uric_acid_gout_history`, `triglyceride_cholesterol_history`, `artificial_sweetener_usage`, `fasting_tolerance_hours`, `cold_hands_feet_metabolic`, `salt_sodium_craving_intensity`, `hba1c_latest_known_value`, `cardio_palpitations_racing`, `underweight_refeeding_edema_risk` |
| 4 | `gastrointestinal` | 26 | `bloating_frequency`, `acid_reflux_frequency`, `early_satiety` -> Assimilation Matrix & P2 Gut Hypotheses | Detailed GI symptom modifiers (`bloating_trigger_foods`, `upper_abdominal_burning_timing`, `nausea_vomiting_frequency`, `incomplete_evacuation_urgency`, `belching_latency_timing`, `lactose_dairy_symptom_types`, `gluten_wheat_tolerance_pattern`, `stomach_cramping_location`, `laxative_use_dependency`, `postprandial_diarrhea_gastrocolic`, `sulfur_rotten_egg_burps`, `chronic_constipation_straining`, etc.) |
| 5 | `microbiome` | 12 | `bristol_stool_form` -> Gut motility classification & fiber/hydration guidance; `antibiotic_history_past_year` -> Assimilation microbiome trigger | `bowel_movement_frequency`, `stool_floating_vs_sinking`, `mucus_or_undigested_food`, `stool_color_typical`, `probiotic_ferment_tolerance`, `flatulence_odor_characteristics`, `candida_fungal_signs`, `travelers_dysentery_history`, `pediatric_constipation_withholding`, `microbiome_probiotic_supplement_brand` |
| 6 | `immune_inflammatory` | 14 | `joint_stiffness_pain`, `skin_reactions_eczema_acne` -> Defense & Repair Mediators (`OBS_DEFENSE_JOINT`, `OBS_DEFENSE_SKIN`) | `seasonal_allergic_rhinitis`, `infection_frequency_recovery`, `oral_aphthous_ulcers`, `dry_eyes_mouth_sicca`, `sunlight_skin_rash_photosensitivity`, `renal_uremic_pruritus_itching`, `surgical_wound_healing_drainage`, `oncology_neutropenia_food_safety`, `lactation_infant_colic_post_dairy`, `immune_histamine_aged_cheese_ferments`, `immune_frequent_skin_boils_staph`, `history_autoimmune_diagnosis_named` |
| 7 | `endocrine_hormonal` | 9 | **R9.1-A newly wired (was 0):** `thyroid_condition_diagnosed` (`OBS_COMM_THYROID_Q`), `thyroid_medication_timing` (`OBS_COMM_THYROID_CHELATION` — 60m food / 4h mineral guidance), `menstrual_regularity` (`OBS_COMM_MENSTRUAL_Q` — cycle/fasting caution when irregular/amenorrheic) | `cold_intolerance_sluggishness`, `hair_thinning_eyebrow_loss`, `hirsutism_facial_hair_pcos`, `evening_wired_tired_cortisol`, `endocrine_pms_breast_tenderness`, `endocrine_hot_flashes_perimenopause` |
| 8 | `hepatic_biotransformation` | 8 | **R9.1-A newly wired (was 0):** `fatty_liver_diagnosis` (`OBS_BIOTRANS_FATTY_LIVER_Q` — fructose/added-sugar warning) | `caffeine_and_chemical_tolerance`, `right_upper_quadrant_fullness`, `bitter_taste_morning_mouth`, `dark_circles_periorbital`, `renal_urine_output_volume`, `renal_foamy_urine_proteinuria`, `hepatic_eye_sclera_yellowish_flush` |
| 9 | `mitochondrial_energy` | 6 | `morning_fatigue_level` -> Energy Domain Mediator (`OBS_ENERGY_FATIGUE_Q`) | `post_exertional_recovery`, `brain_fog_severity`, `cellular_stamina_stairs`, `mito_midday_nap_unavoidable`, `mito_shortness_breath_mild_exertion` |
| 10 | `sleep_circadian` | 6 | **R9.1-A newly wired (was 0):** `sleep_duration_hours` (`<5h`, `5–6h`), `shift_work_schedule`, `snoring_apnea_gasping` -> `OBS_COMM_SLEEP_Q` & Circadian/Fasting planning (R9.1-D extends full shift-work circadian window calculation) | `sleep_onset_latency_minutes`, `sleep_wake_same_time_weekend`, `sleep_dark_room_environment` |
| 11 | `stress_neurobehavioral` | 5 | **R9.1-A newly wired (was 0):** `perceived_stress_level` (`high_chronic`, `overwhelming_burnout`), `anxiety_panic_racing_heart`, `emotional_eating_coping`, `adolescent_body_image_restriction` -> `OBS_COMM_STRESS_NEURO_Q` (R9.1-D adds full eating-disorder/mental-health fasting & restriction gates) | `stress_relaxation_daily_practice` |
| 12 | `dietary_nutrition` | 22 | `cardio_prescribed_sodium_cap`, `renal_potassium_restriction_prescribed` -> P3 Nutrient Ceilings & Conflict Resolver; FFQ & food allergy data feed Diet Planner directly | `meal_regularity_pattern`, `chewing_eating_speed`, `daily_drinking_water_liters`, `cooking_oil_type_primary`, `late_night_eating_habit`, `pediatric_milk_dependence`, `underweight_meal_access_finances`, `adolescent_energy_drink_caffeine`, `geriatric_thirst_blunting_dehydration`, `lactation_daily_hydration_liters`, `dietary_*` |
| 13 | `medication_supplements` | 12 | `regular_ppi_antacid_use`, `safety_insulin_active`, `safety_sulfonylurea_active`, `safety_prescribed_fluid_limit`, `safety_hospital_feeding_route`, `safety_dysphagia_choking_risk` + **R9.1-A newly wired:** `nsaid_painkiller_frequency` (`OBS_ASSIM_NSAID_GASTRIC_Q`), `statin_myopathy_muscle_ache` (`OBS_ENERGY_STATIN_MYALGIA_Q`) | `confirmed_food_allergies_list` (captured separately on canonical `confirmed_allergies[]`), `renal_phosphorus_binders_timing`, `surgical_parenteral_nutrition_tpn`, `geriatric_polypharmacy_med_count` |
| 14 | `environmental_lifestyle` | 8 | **R9.1-A newly wired (was 0):** `daily_sunlight_exposure` (`<10 mins`), `tobacco_smoking_usage` (daily/smokeless), `lifestyle_sedentary_sitting_hours` (`>8h`) -> `OBS_STRUCT_ENV_LIFESTYLE_Q` | `drinking_water_purification`, `lifestyle_resistance_exercise_weekly`, `lifestyle_cookware_material_primary`, `lifestyle_daily_steps_bracket`, `lifestyle_plastic_container_microwaving` |

---

## 3. Audit Outcomes
- Eliminated zero-effect blind spots in **all previously unwired domains** (`endocrine_hormonal`, `hepatic_biotransformation`, `sleep_circadian`, `stress_neurobehavioral`, `environmental_lifestyle`) plus hypoglycemia symptom and medication adverse-effect questions.
- Verified with `BENIGN_OR_NEGATIVE_ANSWER_TOKENS` (including `not_sure`, `unknown`, `uncertain`, `not_recorded`, `not_applicable`, `i_dont_know`) and explicit risk-token matching that selecting normal or unknown/not-sure answers never fabricates pathological findings.
- Documented non-rule history questions transparently as clinician documentation/context rather than overstating automated rules.

---

## 4. Question-Level Registry, Feeding Route `unknown`, & FFQ vs 7-Day Recall Separation (`E08`)

1. **Machine-Verified Question-Level Traceability Registry:** [`src/data/r91/assessmentQuestionTraceability.json`](../../src/data/r91/assessmentQuestionTraceability.json) catalogs every one of the **190 `coreQuestions`** in `src/questionnaire/registry.ts` with its exact domain, `answer_type`, downstream code files (`safety_gate`, `matrix_observation`, `nutrition_contract`, or `clinician_documentation_only`), and explicit `unknown_handling` policy.
2. **Feeding Route Uncertainty (`unknown`) Gate:** `FeedingRouteType` and `StepHistorySafety` (`safety-feeding-route`) explicitly support `'unknown'` ("Unknown / Pending Verification"). Selecting `'unknown'` or marking insulin/sulfonylurea/dysphagia `'not_sure'` keeps clinical safety reconciliation unverified in `AssessmentContext` and triggers `FEEDING_ROUTE_UNKNOWN_STOP` (`HARD_STOP`) in `feedingRouteSafetyEngine.ts` so oral meals are never silently assumed safe.
3. **Explicit Three-Way Dietary Method Separation:**
   - **Habitual FFQ (`StepFoodFrequency` — Habitual FFQ tab):** Usual 7-day consumption frequency & plant diversity survey (`DietaryFrequencyAssessment`).
   - **Retrospective 7-Day Dietary Recall (`StepFoodFrequency` — `tab-ffq-recall`):** Optional day-by-day past 7-day actual food intake recall (`SevenDayDietaryRecall`), supporting partial entry (1–7 days) and skipped/unknown days with `fabricated_missing_days: false` (never guessing unrecorded days).
   - **Prospective 7-Day Diet Chart (`DietChartTab` — `WeeklyDietPlan`):** Prescriptive therapeutic meal plan authored and approved by the clinician.
