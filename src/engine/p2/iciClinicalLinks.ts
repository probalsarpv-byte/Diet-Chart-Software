/** ICI-B advisory relationships for existing P2/R7/P3. No new diagnostic, dose or release authority. */
export type ICIDomain='lab'|'symptom'|'diet'|'gut'|'lifestyle'|'medication'|'supplement'|'history'|'anthropometry'|'physiology';
export interface ICIEvidence {id:string;domain:ICIDomain;signals:string[];sourceIds:string[];reliability:'verified'|'reported'|'unverified'|'derived_review';date?:string;exposure_state?:'proposed'|'recorded_current_needs_review';}
export interface ICIClinicalLink {ruleId:string;title_en:string;title_bn:string;domains:ICIDomain[];supporting:ICIEvidence[];contradictory:ICIEvidence[];reviewRequirements:string[];uniqueSourceIds:string[];alternativeExplanations:string[];review_en:string;review_bn:string;source_urls:string[];relationship:'conditional_review'|'safety_review';temporal_status:'not_established';authorization:'review_only';}
interface Rule {id:string;en:string;bn:string;groups:string[][];context?:string[];counter?:string[];need:string[];alternatives:string[];review:string;bnReview:string;sources:string[];safety?:boolean;}
const ADA='https://diabetesjournals.org/care/article/49/Supplement_1/S89/163932/5-Facilitating-Positive-Health-Behaviors-and-Well-being-to-Improve-Health-Outcomes-Standards-of-Care-in-Diabetes-2026';
const B12='https://ods.od.nih.gov/factsheets/VitaminB12-HealthProfessional/';
const MHRA='https://www.gov.uk/drug-safety-update/metformin-and-reduced-vitamin-b12-levels-new-advice-for-monitoring-patients-at-risk';
const NICE='https://www.nice.org.uk/guidance/ng20/chapter/recommendations';
const A1C='https://www.niddk.nih.gov/health-information/diagnostic-tests/a1c-test';
const GLIM='https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/';
const K='https://ods.od.nih.gov/factsheets/VitaminK-HealthProfessional/';
const WHO='https://www.who.int/publications/i/item/9789240000124';
const THY='https://www.thyroid.org/thyroid-function-tests/';
const KDIGO='https://kdigo.org/guidelines/ckd-evaluation-and-management/';
const D='https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/';
const rules:Rule[]=[
{id:'ICIB-01',en:'Iron/CBC and fatigue context',bn:'রক্তের সূচক ও ক্লান্তি',groups:[['pattern:iron_anemia_review'],['fatigue','pallor','hair_loss','muscle_weakness_or_loss']],context:['low_iron_food_intake','low_protein_food_frequency','med:ppi','diarrhea','gi_bleeding','heavy_menstrual_bleeding'],need:['Bleeding and menstrual history, iron studies and dated symptom course'],alternatives:['Inflammation, hemoglobinopathy, B12/folate status, renal disease, sleep or other causes'],review:'Assess anemia etiology and intake before any iron intervention; Hb or fatigue alone is not proof of iron deficiency.',bnReview:'আয়রন দেওয়ার আগে অ্যানিমিয়ার কারণ, খাদ্য ও রক্তক্ষয়ের ইতিহাস যাচাই করুন।',sources:[WHO]},
{id:'ICIB-02',en:'Iron status and food intake',bn:'আয়রন ও খাদ্য গ্রহণ',groups:[['lab:ferritin:low','pattern:iron_anemia_review'],['low_iron_food_intake','low_red_meat_intake','low_dietary_diversity']],context:['gi_bleeding','diarrhea','med:ppi','heavy_menstrual_bleeding'],need:['Quantified usual dietary iron, ferritin with inflammation, blood loss history'],alternatives:['Absorption, losses, inflammation or hemoglobinopathy rather than intake alone'],review:'Review food sources, tolerance and absorption; do not calculate a nutrient gap from food frequency alone.',bnReview:'আয়রনের খাদ্য উৎস ও পরিমাণ, শোষণ এবং রক্তক্ষয় যাচাই করুন; শুধু FFQ থেকে ঘাটতির পরিমাণ নয়।',sources:[WHO]},
{id:'ICIB-03',en:'B12 and metformin review',bn:'বি১২ ও মেটফরমিন',groups:[['med:metformin'],['lab:vitamin_b12:low','pattern:b12_folate_review','fatigue','paresthesia']],context:['low_b12_food_intake','med:ppi','diarrhea'],need:['Metformin dose/duration, B12 status, CBC, clinician review of symptoms'],alternatives:['Dietary restriction, GI disorders, other causes of neuropathy or fatigue'],review:'Review B12 monitoring and causes; do not stop metformin or authorize B12 dose automatically.',bnReview:'বি১২ ও উপসর্গ যাচাই করুন; মেটফরমিন বন্ধ বা সাপ্লিমেন্ট ডোজ স্বয়ংক্রিয় নয়।',sources:[MHRA,B12]},
{id:'ICIB-04',en:'Acid suppression and nutrient status',bn:'অ্যাসিড-দমনকারী ওষুধ ও পুষ্টি',groups:[['med:ppi'],['lab:vitamin_b12:low','pattern:b12_folate_review','fatigue']],context:['low_b12_food_intake','diarrhea','med:metformin'],need:['Drug indication, duration, dietary B12 and GI history'],alternatives:['Dietary inadequacy, other medication, GI disease'],review:'Review acid-suppressing medication and nutrient status with the prescriber; no medication changes.',bnReview:'ওষুধের সময়কাল ও বি১২ যাচাই করুন; চিকিৎসকের অনুমতি ছাড়া ওষুধ বদল নয়।',sources:[B12]},
{id:'ICIB-05',en:'Possible impaired assimilation',bn:'সম্ভাব্য শোষণজনিত সমস্যা',groups:[['diarrhea','bloating','unintentional_weight_loss'],['lab:vitamin_b12:low','lab:ferritin:low','lab:folate:low','pattern:iron_anemia_review','pattern:b12_folate_review']],context:['med:ppi','low_b12_food_intake','low_iron_food_intake','recent_antibiotic','gi_bleeding'],need:['Symptom duration, weight trend, quantified intake, clinician-directed GI investigations'],alternatives:['Dietary inadequacy, medication, bleeding, infection, coeliac disease or other GI pathology'],review:'Review unexplained GI symptoms and nutrient abnormalities together; consider clinician-directed assessment before elimination diets.',bnReview:'পরিপাক সমস্যা ও পুষ্টি সূচক একসঙ্গে যাচাই করুন; নিজে থেকে বর্জন ডায়েট নয়।',sources:[NICE,GLIM]},
{id:'ICIB-06',en:'Thyroid and fatigue/recovery',bn:'থাইরয়েড ও ক্লান্তি',groups:[['pattern:thyroid_laboratory'],['fatigue','cold_intolerance','low_sleep_hours','poor_sleep_quality','restricted_energy_intake','unintentional_weight_loss']],context:['lab:ferritin:low','med:thyroxine','low_protein_food_frequency'],need:['Thyroid test timing, medication, illness and quantified energy intake'],alternatives:['Nonthyroidal illness, energy restriction, assay or medication effects, anemia or sleep disruption'],review:'Review possible contributors; do not diagnose a conversion defect or prescribe iodine/selenium from this association.',bnReview:'থাইরয়েড রিপোর্টের প্রেক্ষাপট যাচাই করুন; নিশ্চিত কনভার্সন সমস্যা বা স্বয়ংক্রিয় আয়োডিন/সেলেনিয়াম নয়।',sources:[THY]},
{id:'ICIB-07',en:'Glycemic pattern and dietary quality',bn:'গ্লুকোজ ও খাদ্যের গুণমান',groups:[['pattern:glycemic_dysregulation','pattern:insulin_associated_metabolic','condition:t2d_ir'],['high_refined_carbs','high_added_sugar','low_fiber_diet','irregular_meal_timing','meal_skipping']],context:['central_adiposity','low_sleep_hours','sedentary_activity_level','shift_worker','med:hypoglycemic'],need:['Actual portions, glucose measurement timing and current regimen'],alternatives:['Medication, illness, inconsistent meal timing, activity and measurement limitations'],review:'Individualize carbohydrate amount, distribution and food quality against the existing regimen; no fixed macronutrient percentage.',bnReview:'খাদ্যের পরিমাণ ও সময়, গ্লুকোজ এবং ওষুধ অনুযায়ী কার্বোহাইড্রেট ব্যক্তিকেন্দ্রিক করুন।',sources:[ADA]},
{id:'ICIB-08',en:'Metabolic and sleep/activity context',bn:'মেটাবলিক স্বাস্থ্য ও ঘুম-সক্রিয়তা',groups:[['pattern:glycemic_dysregulation','pattern:insulin_associated_metabolic','pattern:atherogenic_lipid','condition:t2d_ir','central_adiposity'],['low_sleep_hours','poor_sleep_quality','shift_worker','sedentary_activity_level','stress_reported']],context:['meal_skipping','irregular_meal_timing','high_refined_carbs'],counter:['adequate_sleep_reported'],need:['Actual sleep and work schedule, exercise capacity, meal and glucose timing'],alternatives:['Medication, illness, apnea or other sleep disorder; association does not establish causation'],review:'Review feasible activity, sleep and meal schedules with clinical constraints; do not infer cortisol or insulin abnormality from stress alone.',bnReview:'ঘুম, কাজ, খাবারের সময় ও ব্যায়ামের সামর্থ্য একসঙ্গে যাচাই করুন।',sources:[ADA]},
{id:'ICIB-09',en:'Hypoglycemia-related meal coordination',bn:'ওষুধ ও খাবারের সময়ের নিরাপত্তা',groups:[['med:hypoglycemic'],['meal_skipping','irregular_meal_timing','shift_worker','postprandial_fatigue']],context:['low_sleep_hours','pattern:glycemic_dysregulation','r20_work_food_no'],need:['Exact regimen, administration timing, glucose at symptoms and meal access'],alternatives:['Symptoms without measured low glucose are not confirmed hypoglycemia'],review:'Reconcile regimen and meals with treating team; avoid unauthorized fasting or medication changes.',bnReview:'ইনসুলিন বা সংশ্লিষ্ট ওষুধের সঙ্গে খাবার ও গ্লুকোজ যাচাই করুন; অননুমোদিত উপবাস নয়।',sources:[ADA],safety:true},
{id:'ICIB-10',en:'HbA1c reliability and glycemic planning',bn:'HbA1c নির্ভরযোগ্যতা ও গ্লুকোজ পরিকল্পনা',groups:[['pattern:glycemic_measurement_reliability'],['condition:t2d_ir','med:hypoglycemic','med:metformin','high_refined_carbs','postprandial_fatigue','lab:fasting_glucose:recorded','family_thalassemia_reported']],context:['pattern:iron_anemia_review','family_thalassemia_reported'],need:['Assay method, RBC turnover and appropriate glucose measures'],alternatives:['Iron deficiency or hemoglobin variant can influence assay/turnover; direction not assumed'],review:'Do not change diet based solely on potentially unreliable HbA1c; review appropriate verified glucose measures.',bnReview:'অনির্ভরযোগ্য HbA1c-এর ওপর এককভাবে খাদ্য পরিকল্পনা বদল নয়; গ্লুকোজ যাচাই করুন।',sources:[A1C,ADA],safety:true},
{id:'ICIB-11',en:'Warfarin and vitamin K exposure',bn:'ওয়ারফারিন ও ভিটামিন কে',groups:[['med:warfarin'],['vitamin_k_intake_change','supp:vitamin_k','low_dietary_diversity']],context:['lab:inr:recorded'],need:['Habitual dietary vitamin K, supplement form/dose and INR/prescriber review'],alternatives:['Other medicines, illness and adherence may affect anticoagulation'],review:'Review consistency of food and supplement vitamin K; no universal target or blanket leafy-green exclusion.',bnReview:'ভিটামিন কে গ্রহণের ধারাবাহিকতা ও INR যাচাই করুন; শাকসবজি একেবারে বাদ নয়।',sources:[K],safety:true},
{id:'ICIB-12',en:'Thyroid medication and mineral supplements',bn:'থাইরয়েড ওষুধ ও খনিজ সাপ্লিমেন্ট',groups:[['med:thyroxine'],['supp:iron','supp:calcium']],context:['pattern:thyroid_laboratory'],need:['Actual medication and supplement formulation/timing, prescriber instructions'],alternatives:['Other causes of altered thyroid results or adherence'],review:'Review product-specific administration spacing with existing drug-nutrient safety rules; no medication change.',bnReview:'ওষুধ ও খনিজ সাপ্লিমেন্টের সময়ের ব্যবধান এবং প্রস্তুতির নির্দেশ যাচাই করুন।',sources:[THY],safety:true},
{id:'ICIB-13',en:'Renal and supplement/mineral exposure',bn:'কিডনি ও খনিজ গ্রহণ',groups:[['pattern:renal_electrolyte_review','condition:ckd_stage_1_3b','condition:hypertension_ckd'],['supp:potassium','supp:phosphorus','supp:magnesium','high_sodium_diet','low_fluid_intake']],context:['lab:potassium:high','lab:phosphorus:high','med:raas'],need:['Renal diagnosis/stage, current lab trends, clinician-authorized limits, actual food/supplement exposure'],alternatives:['Acute kidney change, medication, sampling artifact or intake'],review:'Reconcile actual exposure and renal orders; do not invent potassium, protein or fluid restrictions.',bnReview:'কিডনির অবস্থা, অনুমোদিত সীমা ও মোট গ্রহণ যাচাই করুন; নিজে থেকে নতুন সীমা নয়।',sources:[KDIGO],safety:true},
{id:'ICIB-14',en:'Muscle and nutritional vulnerability',bn:'পেশি ও পুষ্টিগত ঝুঁকি',groups:[['muscle_weakness_or_loss','unintentional_weight_loss'],['low_protein_food_frequency','restricted_energy_intake','pattern:inflammatory_biomarker','diarrhea']],context:['central_adiposity','sedentary_activity_level','fatigue'],need:['Measured serial weight and muscle mass, intake and disease-related inflammation'],alternatives:['Fluid changes, deconditioning, neurological disease or other disease burden'],review:'Review nutrition adequacy and muscle preservation even with high BMI; no automatic aggressive deficit or GLIM diagnosis.',bnReview:'BMI বেশি হলেও পেশি ও পুষ্টির অবস্থা যাচাই করুন; স্বয়ংক্রিয় কঠোর ক্যালোরি ঘাটতি নয়।',sources:[GLIM]},
{id:'ICIB-15',en:'Food-related GI tolerance',bn:'খাদ্য ও পরিপাক সহনশীলতা',groups:[['bloating','diarrhea','constipation'],['dairy_intake','dairy_consumer','loose_stool_post_dairy','low_fiber_diet','low_fluid_intake']],context:['recent_antibiotic','med:ppi','stress_reported'],need:['Specific food, portion, timing, reproducibility and red flags'],alternatives:['Other meal components, GI conditions, medication or infection'],review:'Review dose-dependent tolerance and adequate nutrition; no microbiome diagnosis or blanket food elimination.',bnReview:'খাদ্যের পরিমাণ ও প্রতিক্রিয়া যাচাই করুন; ব্যাপক খাদ্য বর্জন বা মাইক্রোবায়োম রোগনির্ণয় নয়।',sources:[NICE]},
{id:'ICIB-16',en:'Vitamin D and mineral/supplement context',bn:'ভিটামিন ডি ও খনিজের প্রেক্ষাপট',groups:[['pattern:vitamin_d_mineral_review','lab:vitamin_d3:low'],['supp:vitamin_d3','supp:calcium','bone_pain','limited_sun_exposure']],context:['pattern:renal_electrolyte_review','low_protein_food_frequency'],need:['Assay/unit, calcium and renal context, dose, duration and baseline intake'],alternatives:['Sun exposure, intake, absorption, renal disease or other bone conditions'],review:'Reconcile total intake and clinical indications before dosing; no automatic vitamin D or calcium increase.',bnReview:'মোট গ্রহণ, ডোজ ও কিডনি-খনিজের প্রেক্ষাপট যাচাই করুন।',sources:[D]},
{id:'ICIB-17',en:'PCOS and metabolic/lifestyle context',bn:'PCOS ও মেটাবলিক জীবনযাত্রা',groups:[['condition:pcos','menstrual_irregularity'],['pattern:insulin_associated_metabolic','pattern:glycemic_dysregulation','central_adiposity','sedentary_activity_level','high_refined_carbs']],context:['shift_worker','low_sleep_hours','pattern:thyroid_laboratory'],need:['Confirmed reproductive history, glucose/lipid results, intake, activity and goals'],alternatives:['Other causes of menstrual irregularity including thyroid or low energy availability'],review:'Review individual metabolic and reproductive context; this does not diagnose PCOS or insulin resistance.',bnReview:'হরমোন, মেটাবলিক রিপোর্ট ও জীবনযাত্রা যাচাই করুন; নিশ্চিত PCOS বা IR রোগনির্ণয় নয়।',sources:[ADA]},
{id:'ICIB-18',en:'Supplement overlap and clinical context',bn:'সাপ্লিমেন্ট ও মোট গ্রহণ',groups:[['supp:overlap','supp:incomplete'],['pattern:iron_anemia_review','pattern:b12_folate_review','pattern:vitamin_d_mineral_review','pattern:renal_electrolyte_review','low_dietary_diversity']],need:['All current products, chemical forms, actual amounts, diet and clinician authorization'],alternatives:['Draft items are not actual intake; incomplete exposure is not zero'],review:'Reconcile duplicate and missing exposures through R7; do not add a supplement solely because a marker is outside range.',bnReview:'সাপ্লিমেন্টের ডুপ্লিকেট ও অসম্পূর্ণ ডোজ R7 দিয়ে যাচাই করুন; স্বয়ংক্রিয় ডোজ নয়।',sources:[B12,D,K],safety:true}
];
// FN-03 review-only extensions. Distinct IDs deliberately have no automatic draft route.
const fn03Rules:Rule[]=[
 {id:'FN03-01',en:'Borderline B12 and nutritional context',bn:'সীমান্তবর্তী বি১২ ও পুষ্টি',groups:[['fn03:context:vitamin_b12:indeterminate','fn03:optimal:vitamin_b12:low','fn03:context:methylmalonic_acid:high','fn03:context:homocysteine:high','fn03:context:folate:low'],['fatigue','paresthesia','low_b12_food_intake','med:metformin','med:ppi','diarrhea']],need:['Assay, renal function, B12 and folate intake, current supplements, symptom onset'],alternatives:['Renal impairment, dietary restriction, medicine effects or other causes'],review:'Contextual or exploratory range concern; not confirmed deficiency. Review relevant evidence before supplement selection.',bnReview:'অনুসন্ধানমূলক বা প্রেক্ষাপটভিত্তিক সীমা; ঘাটতি নিশ্চিত নয়।',sources:[B12,'https://www.nice.org.uk/guidance/ng239/chapter/Recommendations']},
 {id:'FN03-02',en:'Exploratory glycemic and lifestyle review',bn:'গ্লুকোজ ও জীবনযাত্রার পর্যালোচনা',groups:[['fn03:optimal:fasting_glucose:high','fn03:optimal:fasting_insulin:high','fn03:optimal:hba1c:high','fn03:optimal:triglycerides:high','fn03:context:triglycerides:high','fn03:context:hdl:low'],['high_refined_carbs','high_added_sugar','low_sleep_hours','sedentary_activity_level','shift_worker','low_fiber_diet']],need:['Fasting status, glucose reliability, habitual intake and activity'],alternatives:['Measurement variability, illness, medications and sleep'],review:'Review diet quality, sleep and movement; no insulin resistance diagnosis or automatic carbohydrate change.',bnReview:'খাদ্য, ঘুম ও সক্রিয়তা যাচাই করুন; ইনসুলিন রেজিস্ট্যান্স নিশ্চিত নয়।',sources:[ADA,'https://www.heart.org/en/health-topics/metabolic-syndrome/symptoms-and-diagnosis-of-metabolic-syndrome/']},
 {id:'FN03-03',en:'Iron stores and clinical context',bn:'আয়রন সঞ্চয় ও ক্লিনিক্যাল প্রেক্ষাপট',groups:[['fn03:context:ferritin:low','pattern:fn03_renal_anemia','pattern:fn03_hemoglobin_fraction'],['low_iron_food_intake','fatigue','heavy_menstrual_bleeding','family_thalassemia_reported','gi_bleeding']],need:['CBC, inflammation, renal function, iron studies, losses and hemoglobin assessment'],alternatives:['Inflammation, iron depletion, renal disease or hemoglobin variant'],review:'Review alternative anemia contributors before iron intervention; no automatic supplementation.',bnReview:'আয়রন দেওয়ার আগে অ্যানিমিয়ার বিকল্প কারণ যাচাই করুন।',sources:[WHO]},
 {id:'FN03-04',en:'Thyroid and energy/iron context',bn:'থাইরয়েড, শক্তি ও আয়রন',groups:[['fn03:optimal:tsh:high','fn03:optimal:tsh:low','pattern:fn03_thyroid_iron'],['restricted_energy_intake','fatigue','cold_intolerance','med:thyroxine','low_iron_food_intake']],need:['Medication and assay timing, energy intake, CBC and iron studies'],alternatives:['Nonthyroidal illness, assay variation, medication or undernutrition'],review:'Consider thyroid/energy/iron contributors without diagnosing conversion failure or prescribing minerals.',bnReview:'থাইরয়েড, শক্তি ও আয়রনের প্রেক্ষাপট যাচাই করুন; স্বয়ংক্রিয় খনিজ ডোজ নয়।',sources:[THY]},
 {id:'FN03-05',en:'Vitamin D and renal/mineral context',bn:'ভিটামিন ডি ও কিডনি-খনিজ',groups:[['fn03:context:vitamin_d3:low','fn03:optimal:vitamin_d3:low','pattern:fn03_mineral_pth'],['limited_sun_exposure','bone_pain','supp:vitamin_d3','supp:calcium','condition:hypertension_ckd']],need:['25(OH)D, calcium, phosphate, renal function, PTH and supplement exposure'],alternatives:['Intake, sun exposure, absorption, renal or other bone context'],review:'Assess total exposure and clinician-authorized limits; no automatic dose or restriction.',bnReview:'মোট গ্রহণ ও অনুমোদিত সীমা যাচাই করুন; স্বয়ংক্রিয় ডোজ নয়।',sources:[D,'https://kdigo.org/guidelines/ckd-mbd/']},
 {id:'FN03-06',en:'Hepatic metabolic and dietary review',bn:'লিভার ও মেটাবলিক খাদ্য পর্যালোচনা',groups:[['fn03:optimal:alt:high','pattern:fn03_hepatic_metabolic'],['high_refined_carbs','high_added_sugar','sedentary_activity_level','condition:t2d_ir']],need:['Diet, alcohol, medicine, glucose and liver assessment'],alternatives:['Medication, other liver conditions or measurement variability'],review:'Review metabolic and nutrition context; enzyme changes do not diagnose steatosis.',bnReview:'মেটাবলিক ও খাদ্য প্রেক্ষাপট যাচাই করুন; লিভার রোগ নিশ্চিত নয়।',sources:['https://www.aasld.org/practice-guidelines/clinical-assessment-and-management-metabolic-dysfunction-associated-steatotic']},
 {id:'FN03-07',en:'Mineral and medication/exposure review',bn:'খনিজ ও গ্রহণের প্রেক্ষাপট',groups:[['pattern:fn03_trace_minerals','pattern:fn03_electrolyte_context'],['supp:zinc','supp:copper','med:raas','low_fluid_intake','diarrhea']],need:['Actual exposure, renal function, loss history and authorized fluid/mineral limits'],alternatives:['Medication, GI losses, inflammation, liver or renal context'],review:'Review measured exposure before adjustment; no new fluid or electrolyte prescription.',bnReview:'তরল ও খনিজের প্রকৃত গ্রহণ যাচাই করুন; নতুন সীমা স্বয়ংক্রিয় নয়।',sources:['https://ods.od.nih.gov/factsheets/Copper-HealthProfessional/',KDIGO],safety:true}
];
const fn04Rules:Rule[]=[
 {
  "id": "FN03-08",
  "en": "Renal report and exposure",
  "bn": "কিডনি রিপোর্ট ও গ্রহণ",
  "groups": [
   [
    "pattern:fn03_renal_comparison",
    "fn03:panel:renal"
   ],
   [
    "low_fluid_intake",
    "med:raas",
    "edema_reported"
   ]
  ],
  "need": [
   "Serial renal results, medication and measured fluid intake"
  ],
  "alternatives": [
   "Acute illness, assay differences, hydration"
  ],
  "review": "Review renal trends and current authorized nutrition limits; no new limit. Recorded report presence alone is not abnormal.",
  "bnReview": "কিডনি, ওষুধ ও অনুমোদিত সীমা যাচাই করুন।",
  "sources": [
   "https://kdigo.org/guidelines/ckd-evaluation-and-management/"
  ],
  "counter": [],
  "safety": true
 },
 {
  "id": "FN03-09",
  "en": "Red-cell nutrients and intake",
  "bn": "রক্তকণিকা ও খাদ্য",
  "groups": [
   [
    "pattern:fn03_rbc_vitamin",
    "pattern:fn03_iron_availability",
    "fn03:panel:hematology_iron"
   ],
   [
    "low_b12_food_intake",
    "low_iron_food_intake",
    "fatigue",
    "gi_surgery_reported"
   ]
  ],
  "need": [
   "Actual food intake, CBC, iron/B12 studies and losses"
  ],
  "alternatives": [
   "Absorption, inflammation, renal or medication causes"
  ],
  "review": "Review underlying nutrient status rather than anemia-label prescribing. Check the actual report; presence alone is not abnormal.",
  "bnReview": "অ্যানিমিয়ার সম্ভাব্য কারণ ও পুষ্টি যাচাই করুন।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng239/chapter/Recommendations",
   "https://www.who.int/publications/i/item/9789240000124"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-10",
  "en": "GI serology and intake",
  "bn": "জিআই পরীক্ষা ও খাদ্য",
  "groups": [
   [
    "pattern:fn03_gi_serology",
    "pattern:fn03_fat_soluble_context",
    "fn03:report:fecal_elastase",
    "fn03:report:fecal_calprotectin",
    "fn03:report:ttg_iga",
    "fn03:report:ttg_igg",
    "fn03:report:fecal_occult_blood",
    "fn03:report:stool_microscopy",
    "fn03:report:h_pylori_report",
    "fn03:report:breath_test_report",
    "fn03:report:microbiome_report"
   ],
   [
    "diarrhea",
    "fatty_stool_reported",
    "unintentional_weight_loss",
    "food_avoidance"
   ]
  ],
  "need": [
   "Review actual report, stool/assay context, intake, weight and red flags"
  ],
  "alternatives": [
   "Diet, medication, other GI pathology; report presence does not mean abnormal"
  ],
  "review": "Review report findings and nutrient adequacy before restrictive diets.",
  "bnReview": "রিপোর্টের প্রকৃত ফল ও খাদ্যের পর্যাপ্ততা যাচাই করুন।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng20/chapter/recommendations",
   "https://pubmed.ncbi.nlm.nih.gov/37737818/"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-11",
  "en": "Reproductive hormone and metabolic context",
  "bn": "হরমোন ও মেটাবলিক প্রেক্ষাপট",
  "groups": [
   [
    "pattern:fn03_reproductive_metabolic",
    "fn03:report:total_testosterone",
    "fn03:report:shbg",
    "fn03:report:lh",
    "fn03:report:fsh",
    "fn03:report:estradiol",
    "fn03:report:progesterone",
    "fn03:report:prolactin",
    "fn03:report:dheas",
    "fn03:report:amh",
    "fn03:report:hcg",
    "fn03:report:free_testosterone"
   ],
   [
    "menstrual_irregularity",
    "reproductive_change_reported"
   ]
  ],
  "need": [
   "Cycle/stage, assay, medication, history and metabolic markers"
  ],
  "alternatives": [
   "Normal stage changes, contraceptives, low energy availability"
  ],
  "review": "Review reproductive and nutritional context; report presence alone is not abnormal.",
  "bnReview": "মাসিক, পরীক্ষা ও খাদ্য প্রেক্ষাপট যাচাই করুন।",
  "sources": [
   "https://doi.org/10.1210/clinem/dgad463"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-12",
  "en": "Glycated protein and glucose reliability",
  "bn": "গ্লুকোজ পরীক্ষার নির্ভরযোগ্যতা",
  "groups": [
   [
    "pattern:fn03_glycated_protein_reliability",
    "fn03:report:fructosamine",
    "fn03:report:glycated_albumin",
    "fn03:panel:glycemic"
   ],
   [
    "med:hypoglycemic",
    "med:metformin",
    "condition:t2d_ir",
    "postprandial_fatigue"
   ]
  ],
  "need": [
   "Glucose measures, assay, albumin and RBC context"
  ],
  "alternatives": [
   "Protein turnover, medication, timing"
  ],
  "review": "Check reliability before changing meal carbohydrate; no automatic diagnosis.",
  "bnReview": "কার্বোহাইড্রেট পরিবর্তনের আগে গ্লুকোজ যাচাই করুন।",
  "sources": [
   "https://www.niddk.nih.gov/health-information/diagnostic-tests/a1c-test"
  ],
  "counter": [],
  "safety": true
 },
 {
  "id": "FN03-13",
  "en": "Total thyroid and nutritional context",
  "bn": "থাইরয়েড ও খাদ্য",
  "groups": [
   [
    "pattern:fn03_total_thyroid_context",
    "fn03:report:total_t3",
    "fn03:report:total_t4",
    "fn03:report:trab",
    "fn03:report:reverse_t3",
    "fn03:panel:thyroid"
   ],
   [
    "fatigue",
    "cold_intolerance",
    "restricted_energy_intake",
    "med:thyroxine"
   ]
  ],
  "need": [
   "Actual free hormones, TSH, binding, medicine and illness context"
  ],
  "alternatives": [
   "Assay, binding proteins, illness, energy restriction"
  ],
  "review": "Review thyroid context; no reverse-T3 ratio target or conversion diagnosis.",
  "bnReview": "থাইরয়েড ও শক্তি গ্রহণ যাচাই করুন।",
  "sources": [
   "https://www.thyroid.org/thyroid-function-tests/"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN04-01",
  "en": "Food access and nutrient adequacy",
  "bn": "খাদ্য প্রাপ্যতা ও পুষ্টি",
  "groups": [
   [
    "food_access_barrier",
    "cooking_barrier"
   ],
   [
    "low_appetite",
    "unintentional_weight_loss",
    "fatigue",
    "muscle_loss_reported"
   ]
  ],
  "need": [
   "Budget, portions, kitchen and caregiver support"
  ],
  "alternatives": [
   "Illness, taste, food availability"
  ],
  "review": "Prioritize feasible, adequate nutrition and food access review.",
  "bnReview": "বাস্তবসম্মত খাদ্য ও পুষ্টির পর্যাপ্ততা যাচাই করুন।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/"
  ],
  "counter": [
   "no_food_access_barrier",
   "no_cooking_barrier"
  ],
  "safety": false
 },
 {
  "id": "FN04-02",
  "en": "Reduced intake and GI symptoms",
  "bn": "কম গ্রহণ ও জিআই উপসর্গ",
  "groups": [
   [
    "food_avoidance",
    "restricted_energy_intake"
   ],
   [
    "early_satiety",
    "low_appetite",
    "bloating",
    "diarrhea",
    "unintentional_weight_loss"
   ]
  ],
  "need": [
   "Quantified intake, symptom timing and weight trend"
  ],
  "alternatives": [
   "Disease, medication, food fear"
  ],
  "review": "Review intake and tolerance; do not force food elimination.",
  "bnReview": "খাদ্যগ্রহণ ও সহনশীলতা যাচাই করুন।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/",
   "https://www.nice.org.uk/guidance/ng20/chapter/recommendations"
  ],
  "counter": [
   "no_food_avoidance"
  ],
  "safety": false
 },
 {
  "id": "FN04-03",
  "en": "GI history and nutrient vulnerability",
  "bn": "জিআই ইতিহাস ও পুষ্টি",
  "groups": [
   [
    "gi_surgery_reported",
    "recent_antibiotic"
   ],
   [
    "pattern:iron_anemia_review",
    "pattern:b12_folate_review",
    "pattern:fn03_fat_soluble_context",
    "fatty_stool_reported",
    "diarrhea"
   ]
  ],
  "need": [
   "Procedure, date, actual symptoms, nutrient and GI assessment"
  ],
  "alternatives": [
   "Intake, losses, altered absorption or other disease"
  ],
  "review": "Review absorption history; no automatic microbiome or malabsorption diagnosis.",
  "bnReview": "শোষণের ইতিহাস ও উপসর্গ যাচাই করুন।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng239/chapter/Recommendations",
   "https://pubmed.ncbi.nlm.nih.gov/37737818/"
  ],
  "counter": [
   "no_gi_surgery_reported"
  ],
  "safety": false
 },
 {
  "id": "FN04-04",
  "en": "Fluid-related weight context",
  "bn": "তরল ও ওজন প্রেক্ষাপট",
  "groups": [
   [
    "edema_reported"
   ],
   [
    "pattern:renal_electrolyte_review",
    "pattern:hepatic_biomarker",
    "pattern:fn03_renal_comparison",
    "med:raas"
   ]
  ],
  "need": [
   "Serial weight, swelling, fluid orders and clinical assessment"
  ],
  "alternatives": [
   "Fluid change, renal, cardiac or hepatic context"
  ],
  "review": "Review swelling and weight before changing energy or fluid targets; follow existing escalation rules.",
  "bnReview": "ফোলা ও ওজন যাচাই করে বিদ্যমান নিরাপত্তা নিয়ম মানুন।",
  "sources": [
   "https://kdigo.org/guidelines/ckd-evaluation-and-management/"
  ],
  "counter": [
   "no_edema_reported"
  ],
  "safety": true
 },
 {
  "id": "FN04-05",
  "en": "Muscle and exercise tolerance",
  "bn": "পেশি ও ব্যায়াম সক্ষমতা",
  "groups": [
   [
    "muscle_loss_reported"
   ],
   [
    "exercise_intolerance",
    "fatigue",
    "low_protein_food_frequency",
    "restricted_energy_intake"
   ]
  ],
  "need": [
   "Measured body composition, strength, intake and functional capacity"
  ],
  "alternatives": [
   "Fluid shift, deconditioning, disease or inadequate intake"
  ],
  "review": "Review muscle preservation and safe activity, not automatic calorie deficit.",
  "bnReview": "পেশি সংরক্ষণ ও নিরাপদ সক্রিয়তা যাচাই করুন।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/"
  ],
  "counter": [
   "no_muscle_loss_reported"
  ],
  "safety": false
 },
 {
  "id": "FN04-06",
  "en": "Work schedule and food timing",
  "bn": "কাজের পালা ও খাবারের সময়",
  "groups": [
   [
    "shift_schedule_reported",
    "shift_worker"
   ],
   [
    "meal_skipping",
    "irregular_meal_timing",
    "low_sleep_hours",
    "postprandial_fatigue",
    "med:hypoglycemic"
   ]
  ],
  "need": [
   "Actual shift, meal access, sleep and medication schedule"
  ],
  "alternatives": [
   "Work patterns, sleep disorders or other causes"
  ],
  "review": "Align feasible meals and sleep to the existing regimen; no unauthorized fasting.",
  "bnReview": "খাবার ও ঘুমের সময় বর্তমান চিকিৎসার সঙ্গে মিলিয়ে দেখুন।",
  "sources": [
   "https://diabetesjournals.org/care"
  ],
  "counter": [
   "no_shift_schedule_reported"
  ],
  "safety": true
 },
 {
  "id": "FN04-07",
  "en": "Alcohol and liver context",
  "bn": "অ্যালকোহল ও লিভার",
  "groups": [
   [
    "alcohol_reported"
   ],
   [
    "pattern:hepatic_biomarker",
    "pattern:fn03_hepatic_metabolic",
    "pattern:iron_anemia_review"
   ]
  ],
  "need": [
   "Quantity, frequency, history, intake and clinician assessment"
  ],
  "alternatives": [
   "Other liver conditions, medication or illness"
  ],
  "review": "Review exposure and nutrition; association does not establish cause.",
  "bnReview": "গ্রহণ ও পুষ্টি যাচাই করুন; কারণ নিশ্চিত নয়।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/"
  ],
  "counter": [
   "no_alcohol_reported"
  ],
  "safety": false
 },
 {
  "id": "FN04-08",
  "en": "Family history and metabolic context",
  "bn": "পারিবারিক ও মেটাবলিক ইতিহাস",
  "groups": [
   [
    "family_metabolic_reported",
    "smoking_reported"
   ],
   [
    "pattern:atherogenic_lipid",
    "pattern:glycemic_dysregulation",
    "pattern:insulin_associated_metabolic",
    "central_adiposity"
   ]
  ],
  "need": [
   "Family history details, exposures and measured risk factors"
  ],
  "alternatives": [
   "Lifestyle, medication, inherited or other factors"
  ],
  "review": "Review risk context and feasible nutrition/activity goals.",
  "bnReview": "ঝুঁকি ও বাস্তবসম্মত খাদ্য-সক্রিয়তা যাচাই করুন।",
  "sources": [
   "https://diabetesjournals.org/care"
  ],
  "counter": [
   "no_family_metabolic_reported",
   "no_smoking_reported"
  ],
  "safety": false
 },
 {
  "id": "FN04-09",
  "en": "Supplement response and current review",
  "bn": "সাপ্লিমেন্ট প্রতিক্রিয়া",
  "groups": [
   [
    "supplement_adverse_reported"
   ],
   [
    "fatigue",
    "diarrhea",
    "bloating",
    "pattern:fn03_trace_minerals",
    "pattern:vitamin_d_mineral_review"
   ]
  ],
  "need": [
   "Exact product, dose, timing, symptoms, actual exposure and review"
  ],
  "alternatives": [
   "Other food, illness or medicine effects"
  ],
  "review": "Do not automatically re-challenge; reconcile product with current safety rules.",
  "bnReview": "নিজে থেকে পুনরায় গ্রহণ নয়; পণ্য ও প্রতিক্রিয়া যাচাই করুন।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng239/chapter/Recommendations"
  ],
  "counter": [
   "no_supplement_adverse_reported"
  ],
  "safety": true
 },
 {
  "id": "FN04-10",
  "en": "Prior diet response and tolerance",
  "bn": "আগের খাদ্য পরিকল্পনার প্রতিক্রিয়া",
  "groups": [
   [
    "diet_adverse_reported",
    "food_preference_constraint",
    "ayurveda_preference_reported"
   ],
   [
    "bloating",
    "diarrhea",
    "fatigue",
    "unintentional_weight_loss",
    "low_appetite"
   ]
  ],
  "need": [
   "Prior plan, actual adherence, exact portions, preferences and symptoms"
  ],
  "alternatives": [
   "Other concurrent changes; preference is not biological diagnosis"
  ],
  "review": "Review prior response and acceptable alternatives; Ayurveda preferences cannot override safety.",
  "bnReview": "আগের প্রতিক্রিয়া ও পছন্দ যাচাই করুন; নিরাপত্তা অপরিবর্তিত।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/"
  ],
  "counter": [
   "no_diet_adverse_reported"
  ],
  "safety": false
 },
 {
  "id": "FN04-11",
  "en": "Medication change and symptoms",
  "bn": "ওষুধ পরিবর্তন ও উপসর্গ",
  "groups": [
   [
    "medication_change_reported"
   ],
   [
    "fatigue",
    "paresthesia",
    "diarrhea",
    "postprandial_fatigue",
    "edema_reported"
   ]
  ],
  "need": [
   "Exact medication, dates, dose, symptoms and prescriber instructions"
  ],
  "alternatives": [
   "Illness, diet, other exposures"
  ],
  "review": "Reconcile medicine history with nutrition plan; no medication change.",
  "bnReview": "ওষুধের ইতিহাস ও খাদ্য পরিকল্পনা মিলিয়ে যাচাই করুন।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng239/chapter/Recommendations",
   "https://kdigo.org/guidelines/ckd-evaluation-and-management/"
  ],
  "counter": [
   "no_medication_change_reported"
  ],
  "safety": true
 },
 {
  "id": "FN04-12",
  "en": "Reproductive change and energy context",
  "bn": "প্রজনন পরিবর্তন ও শক্তি",
  "groups": [
   [
    "reproductive_change_reported",
    "menstrual_irregularity"
   ],
   [
    "restricted_energy_intake",
    "low_protein_food_frequency",
    "muscle_loss_reported",
    "pattern:thyroid_laboratory"
   ]
  ],
  "need": [
   "Life stage, cycle, actual intake, weight and clinical context"
  ],
  "alternatives": [
   "Normal stage change, energy inadequacy, hormone or other causes"
  ],
  "review": "Review stage-specific nutrition and energy adequacy; no diagnosis.",
  "bnReview": "জীবনপর্যায় ও শক্তির পর্যাপ্ততা যাচাই করুন।",
  "sources": [
   "https://doi.org/10.1210/clinem/dgad463"
  ],
  "counter": [
   "no_reproductive_change_reported"
  ],
  "safety": false
 },
 {
  "id": "FN03-14",
  "en": "Trace nutrient and electrolyte context",
  "bn": "ট্রেস পুষ্টি ও ইলেক্ট্রোলাইট",
  "groups": [
   [
    "fn03:context:zinc:low",
    "fn03:context:magnesium:low",
    "fn03:panel:vitamins_minerals",
    "fn03:panel:electrolytes"
   ],
   [
    "diarrhea",
    "fatigue",
    "muscle_weakness_or_loss",
    "med:ppi",
    "supplement_adverse_reported",
    "restricted_energy_intake"
   ]
  ],
  "need": [
   "Actual report, intake, supplement exposure, renal and inflammatory context"
  ],
  "alternatives": [
   "Sampling, medication, losses, disease, low intake"
  ],
  "review": "Reconcile actual values and exposure; no inferred deficiency from report presence or new mineral/fluid dose.",
  "bnReview": "প্রকৃত ফল, খাদ্য ও ওষুধ যাচাই করুন; স্বয়ংক্রিয় ডোজ নয়।",
  "sources": [
   "https://ods.od.nih.gov/factsheets/Zinc-HealthProfessional/",
   "https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/"
  ],
  "counter": [],
  "safety": true
 },
 {
  "id": "FN03-15",
  "en": "Lipid risk and family/lifestyle review",
  "bn": "লিপিড ঝুঁকি ও পারিবারিক ইতিহাস",
  "groups": [
   [
    "fn03:context:lpa:high",
    "fn03:panel:lipid"
   ],
   [
    "family_metabolic_reported",
    "smoking_reported",
    "sedentary_activity_level",
    "high_refined_carbs"
   ]
  ],
  "need": [
   "Measured lipid panel, family history, clinical risk and feasible lifestyle"
  ],
  "alternatives": [
   "Genetic, metabolic, medication or dietary contributors"
  ],
  "review": "Review overall risk and food quality; no claim that diet lowers Lp(a) directly.",
  "bnReview": "সামগ্রিক ঝুঁকি ও খাদ্য যাচাই করুন; এলপি(এ) সরাসরি কমানোর দাবি নয়।",
  "sources": [
   "https://www.lipid.org/resource/a-focused-update-to-the-2019-nla-scientific-statement-on-use-of-lipoproteina-in-clinical-practice/"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-16",
  "en": "Hepatic report context",
  "bn": "লিভার রিপোর্ট প্রেক্ষাপট",
  "groups": [
   [
    "fn03:panel:hepatic"
   ],
   [
    "alcohol_reported",
    "unintentional_weight_loss",
    "edema_reported",
    "medication_change_reported"
   ]
  ],
  "need": [
   "Actual report and clinical history, intake and authorized treatment context"
  ],
  "alternatives": [
   "Many possible liver or non-liver contributors"
  ],
  "review": "Review recorded report and clinical context; no automatic diagnosis, drug or nutrient restriction.",
  "bnReview": "প্রকৃত রিপোর্ট ও খাদ্য যাচাই করুন; স্বয়ংক্রিয় রোগনির্ণয় নয়।",
  "sources": [
   "https://www.aasld.org/practice-guidelines/clinical-assessment-and-management-metabolic-dysfunction-associated-steatotic"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-17",
  "en": "Inflammatory report and symptoms",
  "bn": "প্রদাহ রিপোর্ট ও উপসর্গ",
  "groups": [
   [
    "fn03:panel:inflammatory_markers"
   ],
   [
    "diarrhea",
    "fatigue",
    "unintentional_weight_loss",
    "food_avoidance"
   ]
  ],
  "need": [
   "Actual report, assay, infection/inflammation history, intake and symptoms"
  ],
  "alternatives": [
   "Illness, nutritional intake, other clinical causes"
  ],
  "review": "Report presence is not evidence of inflammation or food allergy; review clinical context.",
  "bnReview": "রিপোর্টের উপস্থিতি প্রদাহ বা অ্যালার্জির প্রমাণ নয়।",
  "sources": [
   "https://www.nice.org.uk/guidance/ng20/chapter/recommendations"
  ],
  "counter": [],
  "safety": false
 },
 {
  "id": "FN03-18",
  "en": "Specialist report and nutrition context",
  "bn": "বিশেষজ্ঞ রিপোর্ট ও পুষ্টি",
  "groups": [
   [
    "fn03:report:bone_density_report",
    "fn03:report:body_composition_report",
    "fn03:report:genetic_report",
    "fn03:report:imaging_report",
    "fn03:report:creatine_kinase",
    "fn03:report:cortisol",
    "fn03:report:acth"
   ],
   [
    "muscle_loss_reported",
    "exercise_intolerance",
    "unintentional_weight_loss",
    "fatigue",
    "reproductive_change_reported"
   ]
  ],
  "need": [
   "Actual specialist interpretation, date, assay and functional history"
  ],
  "alternatives": [
   "Normal findings or unrelated conditions; report presence does not imply abnormality"
  ],
  "review": "Review documented specialist findings before changing nutrition; no inference of adrenal fatigue, genetic risk or body composition from report title.",
  "bnReview": "বিশেষজ্ঞের প্রকৃত ফল ও কার্যক্ষমতা যাচাই করুন; শুধু রিপোর্টের নাম থেকে সিদ্ধান্ত নয়।",
  "sources": [
   "https://pmc.ncbi.nlm.nih.gov/articles/PMC12053077/"
  ],
  "counter": [],
  "safety": false
 }
];
const fn04ResponseRules:Rule[]=[
 {id:'FN04-13',en:'Actual meal completion and nutrition vulnerability',bn:'বাস্তব খাবার গ্রহণ ও পুষ্টিগত ঝুঁকি',groups:[['reported_incomplete_meals'],['low_appetite','early_satiety','unintentional_weight_loss','muscle_loss_reported','fatigue']],need:['Actual portions, reasons for incomplete meals, longitudinal weight and nutrition requirement'],alternatives:['Access barriers, tolerance, illness, incomplete recall'],review:'Review actual intake before adjusting the diet; meal completion percentage is not a measured nutrient deficit.',bnReview:'খাবারের বাস্তব পরিমাণ ও কারণ যাচাই করুন; শতকরা গ্রহণ থেকে সরাসরি পুষ্টির ঘাটতি নির্ণয় নয়।',sources:[GLIM]},
 {id:'FN04-14',en:'Historical adverse response and current capacity',bn:'আগের বিরূপ প্রতিক্রিয়া ও বর্তমান সক্ষমতা',groups:[['historical_adverse_review'],['exercise_intolerance','fatigue','diarrhea','bloating','medication_change_reported']],need:['Actual product or activity, amount, timing, symptoms and treating-team assessment'],alternatives:['Diet, medication, activity, illness or unrelated events'],review:'Reconcile previous adverse response before repeating or escalating any intervention; no causal attribution.',bnReview:'পূর্বের বিরূপ প্রতিক্রিয়া যাচাই ছাড়া কোনো হস্তক্ষেপ পুনরাবৃত্তি বা বাড়ানো নয়।',sources:[GLIM],safety:true}
];
export const ICI_B_RULE_IDS=rules.map(r=>r.id);
const normalized=(s:string)=>s.trim().toLowerCase();
export function matchICIClinicalLinks(input:readonly ICIEvidence[]):ICIClinicalLink[]{
 const uniqueAtoms=new Map<string,ICIEvidence>();const disputed=new Set<string>();
 const signature=(a:ICIEvidence)=>JSON.stringify([a.domain,[...new Set(a.signals)].sort(),[...new Set(a.sourceIds)].sort(),a.reliability,a.date||'',a.exposure_state||'']);
 for(const a of input){if(!a.id||!a.sourceIds.length||!a.signals.length)continue;const prior=uniqueAtoms.get(a.id);if(prior&&signature(prior)!==signature(a))disputed.add(a.id);else if(!prior)uniqueAtoms.set(a.id,a);}
 const atoms=[...uniqueAtoms.values()].filter(a=>!disputed.has(a.id));
 const match=(a:ICIEvidence,ss:string[])=>a.signals.some(s=>ss.includes(s));
 return [...rules,...fn03Rules,...fn04Rules,...fn04ResponseRules].flatMap(r=>{const grouped=r.groups.map(g=>atoms.filter(a=>match(a,g)));if(grouped.some(g=>!g.length))return [];
 // A single finding cannot serve as two independent data domains; never count duplicate source IDs.
 if(!grouped[0].some(a=>grouped[1].some(b=>a.domain!==b.domain&&a.sourceIds.every(id=>!b.sourceIds.includes(id)))))return [];
 const supporting=atoms.filter(a=>r.groups.some(g=>match(a,g))||match(a,r.context||[]));
 const contradictory=atoms.filter(a=>match(a,r.counter||[]));
 return [{ruleId:r.id,title_en:r.en,title_bn:r.bn,domains:[...new Set(supporting.map(a=>a.domain))],supporting,contradictory,reviewRequirements:r.need,uniqueSourceIds:[...new Set(supporting.flatMap(a=>a.sourceIds))],alternativeExplanations:r.alternatives,review_en:r.review,review_bn:r.bnReview,source_urls:r.sources,relationship:r.safety?'safety_review':'conditional_review',temporal_status:'not_established',authorization:'review_only'} as ICIClinicalLink];});
}
export function verifiedStatus(s?:string):boolean{return ['lab_confirmed','clinician_verified','lab_document_reviewed'].includes(s||'');}
export function validObservationValue(v:unknown):boolean{return typeof v==='number'?Number.isFinite(v):typeof v==='boolean'||(typeof v==='string'&&!!v.trim()&&!/^(unknown|not_sure|not assessed|not_assessed|not_applicable|uninterpretable|pending|not_tested)$/i.test(v.trim()));}
export function medicalSignals(name:string):string[]{const n=normalized(name);const out:string[]=[];if(/\bmetformin\b/.test(n))out.push('med:metformin');if(/\b(?:omeprazole|esomeprazole|pantoprazole|lansoprazole|rabeprazole|dexlansoprazole)\b/.test(n))out.push('med:ppi');if(/\b(?:insulin|glargine|detemir|degludec|aspart|lispro|glulisine|gliclazide|glimepiride|glipizide|glibenclamide|glyburide|repaglinide|nateglinide)\b/.test(n))out.push('med:hypoglycemic');if(/\bwarfarin\b/.test(n))out.push('med:warfarin');if(/\b(?:levothyroxine|thyroxine)\b/.test(n))out.push('med:thyroxine');if(/\b(?:losartan|valsartan|enalapril|ramipril|lisinopril|spironolactone|eplerenone)\b/.test(n))out.push('med:raas');return out;}
export function reportedAnswerSignals(key:string,value:unknown):{domain:ICIDomain;signals:string[]}|null{
 const yes=value===true||value==='yes';const table:Record<string,[ICIDomain,string]>={low_iron_food_intake:['diet','low_iron_food_intake'],low_red_meat_intake:['diet','low_red_meat_intake'],low_b12_food_intake:['diet','low_b12_food_intake'],low_vegetable_intake:['diet','low_fiber_diet'],low_protein_intake:['diet','low_protein_food_frequency'],meal_skipping:['diet','meal_skipping'],irregular_meal_timing:['lifestyle','irregular_meal_timing'],low_fluid_intake:['diet','low_fluid_intake'],restricted_energy_intake:['diet','restricted_energy_intake'],high_refined_carbs:['diet','high_refined_carbs'],vitamin_k_intake_change:['diet','vitamin_k_intake_change'],family_history_thalassemia:['history','family_thalassemia_reported'],heavy_menstrual_bleeding:['symptom','heavy_menstrual_bleeding'],recent_antibiotic:['history','recent_antibiotic'],cold_intolerance:['symptom','cold_intolerance'],paresthesia:['symptom','paresthesia'],muscle_weakness:['symptom','muscle_weakness_or_loss'],unintentional_weight_loss:['symptom','unintentional_weight_loss'],menstrual_irregularity:['symptom','menstrual_irregularity'],limited_sun_exposure:['lifestyle','limited_sun_exposure'],postprandial_fatigue:['symptom','postprandial_fatigue'],gi_red_flags_blood:['symptom','gi_bleeding'],adequate_sleep:['lifestyle','adequate_sleep_reported'],psychological_stress:['lifestyle','stress_reported']};
 if(yes&&table[key])return {domain:table[key][0],signals:[table[key][1]]};
 if(key==='r20_work_food'&&value==='no')return {domain:'lifestyle',signals:['r20_work_food_no']};
 if(key==='r20_routine'&&value==='night_shift')return {domain:'lifestyle',signals:['shift_worker']};
 if(key==='daily_protein_food_frequency'&&['less_than_one','one_meal'].includes(String(value)))return {domain:'diet',signals:['low_protein_food_frequency']};
 if(key==='chronic_fatigue_pattern'&&['severe_exhaustion','moderate_fluctuating'].includes(String(value)))return {domain:'symptom',signals:['fatigue']};
 if(key==='bloating_post_dairy'&&yes)return {domain:'gut',signals:['bloating','dairy_consumer']};
 if(['q_gi_diarrhea','q_gi_constipation'].includes(key)&&value==='frequent')return {domain:'gut',signals:[key==='q_gi_diarrhea'?'diarrhea':'constipation']};
 if(['sugar_sweetened_beverages','ffq_sweetened_beverages','tea_coffee_with_sugar','ffq_table_sugar_tea'].includes(key)&&['daily','2_plus_daily','22_plus_times','3_plus_cups_with_sugar'].includes(String(value)))return {domain:'diet',signals:['high_added_sugar']};
 return null;
}
export function gutReviewState(stool:unknown,signals:readonly string[]):'uncertain'|'normal'|'delayed_constipation'|'rapid_diarrhea'{const c=stool==='type_1_2'||signals.includes('constipation');const d=stool==='type_5_6_7'||signals.includes('diarrhea')||signals.includes('loose_stool');if(c&&d)return 'uncertain';if(c)return 'delayed_constipation';if(d)return 'rapid_diarrhea';return stool==='type_3_4'?'normal':'uncertain';}
export function classifyGlycemicReview(x:{confirmedDiabetes:boolean;verifiedHigh:boolean;verifiedFastingNormal:boolean;verifiedA1cNormal:boolean;symptoms:boolean;reliabilityConcern:boolean}):'dysglycemia_pattern'|'uncertain'|'stable'{if(x.confirmedDiabetes||x.verifiedHigh)return 'dysglycemia_pattern';if(!x.symptoms&&!x.reliabilityConcern&&x.verifiedFastingNormal&&x.verifiedA1cNormal)return 'stable';return 'uncertain';}
