/** Explicit patient-reported context; answers do not establish deficiency or diagnosis. */
export const ICI_B_QUESTIONS = [
 ['low_iron_food_intake','Does dietary history suggest limited iron-rich foods?','খাদ্য ইতিহাসে আয়রনসমৃদ্ধ খাবার সীমিত কি?'],
 ['low_b12_food_intake','Does dietary history suggest limited vitamin B12 food sources?','খাদ্যে বি১২-এর উৎস সীমিত কি?'],
 ['restricted_energy_intake','Has food/energy intake been deliberately restricted or markedly reduced?','খাদ্য/শক্তি গ্রহণ ইচ্ছাকৃতভাবে সীমিত বা উল্লেখযোগ্যভাবে কমেছে কি?'],
 ['high_refined_carbs','Does the patient report frequent refined carbohydrate intake?','রোগী কি ঘন ঘন পরিশোধিত কার্বোহাইড্রেট গ্রহণের কথা জানান?'],
 ['vitamin_k_intake_change','Has usual vitamin K food or supplement intake recently changed?','স্বাভাবিক ভিটামিন কে গ্রহণে সাম্প্রতিক পরিবর্তন হয়েছে কি?'],
 ['family_history_thalassemia','Is thalassemia reported in the family?','পরিবারে থ্যালাসেমিয়ার ইতিহাস জানা আছে কি?'],
 ['heavy_menstrual_bleeding','If applicable, is unusually heavy menstrual bleeding reported?','প্রযোজ্য হলে অস্বাভাবিক বেশি মাসিক রক্তক্ষয় আছে কি?'],
 ['cold_intolerance','Is unusual cold intolerance reported?','অস্বাভাবিক ঠান্ডা অসহিষ্ণুতা আছে কি?'],
 ['paresthesia','Is tingling or numbness reported?','ঝিনঝিনি বা অবশভাব আছে কি?'],
 ['limited_sun_exposure','Is usual sunlight exposure limited?','স্বাভাবিক সূর্যালোকের সংস্পর্শ সীমিত কি?'],
 ['psychological_stress','Is significant daily stress reported?','উল্লেখযোগ্য দৈনন্দিন মানসিক চাপ আছে কি?'],
 ['adequate_sleep','Does the patient report adequate restorative sleep?','রোগী কি পর্যাপ্ত সতেজতাদায়ক ঘুমের কথা জানান?']
] as const;

/** FN-04 optional context; reported, never automatically verified. */
export const FN04_QUESTIONS = [
 ["fn04_food_access", "Has cost or availability limited usual food intake?", "খরচ বা খাবারের প্রাপ্যতায় স্বাভাবিক খাদ্য গ্রহণ কমেছে কি?"],
 ["fn04_cooking_access", "Is food preparation or cooking access difficult?", "খাবার প্রস্তুত বা রান্নার সুবিধায় সমস্যা আছে কি?"],
 ["fn04_low_appetite", "Is appetite persistently reduced?", "ক্ষুধা দীর্ঘদিন কম কি?"],
 ["fn04_early_satiety", "Is fullness after a small meal reported?", "অল্প খেয়েই পেট ভরে যায় কি?"],
 ["fn04_food_avoidance", "Are multiple foods avoided because of symptoms or fear of symptoms?", "উপসর্গের কারণে একাধিক খাবার বাদ দেওয়া হয় কি?"],
 ["fn04_fatty_stool", "Are greasy or difficult-to-flush stools reported?", "তেলতেলে বা সহজে পরিষ্কার হয় না এমন মল হয় কি?"],
 ["fn04_gi_surgery", "Is gastrointestinal surgery reported?", "পরিপাকতন্ত্রে অস্ত্রোপচারের ইতিহাস আছে কি?"],
 ["fn04_edema", "Is new or worsening swelling reported?", "নতুন বা বাড়তে থাকা ফোলা আছে কি?"],
 ["fn04_muscle_loss", "Is recent muscle loss reported?", "সম্প্রতি পেশি কমার কথা জানা গেছে কি?"],
 ["fn04_exercise_intolerance", "Is unusual fatigue or limited exercise tolerance reported?", "ব্যায়ামে অস্বাভাবিক ক্লান্তি বা সক্ষমতা কম কি?"],
 ["fn04_shift_work", "Does changing work schedule disrupt meals or sleep?", "কাজের পালা বদলে খাবার বা ঘুম ব্যাহত হয় কি?"],
 ["fn04_alcohol", "Is current alcohol intake reported?", "বর্তমানে অ্যালকোহল গ্রহণের ইতিহাস আছে কি?"],
 ["fn04_smoking", "Is current smoking reported?", "বর্তমানে ধূমপানের ইতিহাস আছে কি?"],
 ["fn04_reproductive_context", "Is a recent menstrual or reproductive-stage change reported (if applicable)?", "প্রযোজ্য হলে মাসিক বা প্রজনন পর্যায়ের সাম্প্রতিক পরিবর্তন আছে কি?"],
 ["fn04_family_metabolic", "Is diabetes or premature cardiovascular disease reported in the family?", "পরিবারে ডায়াবেটিস বা অকাল হৃদরোগের ইতিহাস আছে কি?"],
 ["fn04_supplement_adverse", "Was a symptom or adverse response reported after a supplement?", "সাপ্লিমেন্ট গ্রহণের পর কোনো সমস্যা হয়েছে বলে জানা গেছে কি?"],
 ["fn04_diet_adverse", "Did a previous diet plan cause reported symptoms or unwanted weight change?", "আগের খাদ্য পরিকল্পনায় উপসর্গ বা অনাকাঙ্ক্ষিত ওজন পরিবর্তন হয়েছে কি?"],
 ["fn04_ayurveda_preference", "Does the patient request an Ayurvedic food preference?", "রোগী কি আয়ুর্বেদিক খাদ্য পছন্দ বিবেচনা করতে চান?"],
 ["fn04_food_preference", "Do cultural, religious or taste preferences constrain available foods?", "ধর্মীয়, সাংস্কৃতিক বা স্বাদের পছন্দে খাদ্য নির্বাচন সীমিত কি?"],
 ["fn04_medication_change", "Has medication use or timing recently changed?", "ওষুধ গ্রহণ বা সময়ে সাম্প্রতিক পরিবর্তন আছে কি?"]
] as const;
