# SHUDDHO Personalized Clinical Recipe Intelligence (`R9-G`)

**Architecture Module:** Personalized Clinical Recipe Studio, Diet Chart-to-Recipe Derivation, Ingredient Allocation Ledger & Patient Recipe History  
**Primary Source Files:**
- [personalizedRecipeIntelligence.ts](file:///d:/My%20book/Review/New%20folder/src/engine/r9/personalizedRecipeIntelligence.ts)
- [r9RecipeIntelligence.ts](file:///d:/My%20book/Review/New%20folder/src/types/r9RecipeIntelligence.ts)
- [r8RecipesData.ts](file:///d:/My%20book/Review/New%20folder/src/data/r8RecipesData.ts)
- [FoodKnowledgeWorkspace.tsx](file:///d:/My%20book/Review/New%20folder/src/components/tabs/FoodKnowledgeWorkspace.tsx)
- [PracticeContext.tsx](file:///d:/My%20book/Review/New%20folder/src/context/PracticeContext.tsx)
- [dualReportEngine.ts](file:///d:/My%20book/Review/New%20folder/src/engine/reports/dualReportEngine.ts)
- [PatientDietReportView.tsx](file:///d:/My%20book/Review/New%20folder/src/components/reports/PatientDietReportView.tsx)

---

## 1. Five Integrated Studio Workflows

1. **Clinician-Reviewed Bangladeshi Recipe Library (`ALL_REVIEWED_BD_RECIPES` — 18 Templates):**
   - Preserves all 6 original R8 clinical recipes (`R8_REPRESENTATIVE_RECIPES`) plus 12 additional reviewed Bangladeshi therapeutic templates (`R9_EXTENDED_CLINICAL_RECIPES`), every ingredient mapped to verified FCTB V6 `food_id`s in `src/data/foods.json`.
   - Zero unreviewed templates or fabricated recipe counts are presented.
2. **Custom Recipe Builder:**
   - Allows duplicating or creating patient-scoped custom recipe drafts (`saveCustomRecipe`), adjusting ingredient quantities, servings (`divide_fixed_batch` vs `scale_batch`), and automatic allergen/potassium/clinical propagation (`computeRecipeAnalysis`).
3. **Recipes Derived from Patient Diet Chart (`deriveRecipesFromDietChart`):**
   - Reads the active patient's prescribed weekly meals deterministically, matches reviewed Bangladeshi recipes or constructs a faithful meal-matched combination directly from prescribed raw edible weights.
   - Maintains an explicit **Ingredient Allocation Ledger** (`R9IngredientAllocationEntry`) preventing double counting of cooking oil, salt, spices, or staple ingredients across meals.
   - Separates three explicit application boundaries (`applyRecipeToMealSafely`):
     - `preparation_only`: Attaches cooking instructions strictly to Patient Recipe History without mutating Diet Plan calories/macros or duplicating food weights.
     - `replace_meal_items`: Atomically removes linked source meal items (`locked` items strictly rejected), inserts one composite recipe item, runs `evaluateDailyPlanConstraints` & `evaluateWeeklyPlanClinicalSafety`, and invalidates prior Diet Plan approval.
     - `add_additional_recipe`: Adds as a full clinical recipe item with full daily safety validation and approval invalidation.
4. **Personalized Recipe Recommendations (`recommendPersonalizedRecipes`):**
   - Ranks clinically safe recipes across **Structured**, **Flexible**, and **Hybrid** prescription modes, strictly excluding confirmed allergens, RED Traffic Light items, and clinical contraindications.
5. **Patient Recipe History (`shuddho_recipe_history`):**
   - Persists records scoped by `patient_id` & `visit_id`, deduplicates identical repeated generations via deterministic `computeDietChartSignature`, automatically marks `diet_chart_derived` recipes as `stale_needs_review` (`is_approved: false`) whenever the underlying Diet Chart changes (`markStalePatientRecipesForDietChange`), and keeps approved snapshots immutable (`approvePatientRecipeSnapshot`).

---

## 2. Patient Report Projection & U21 Privacy

- Only explicitly clinician-approved (`status === 'approved' && is_approved === true`) records opted into report inclusion (`include_in_patient_report && report_sections.recipe_and_prep_guide && !clinician_only_analysis_mode`) project to `r9_patient_recipes_guide`.
- Stale or draft recipes never render in released patient output.
- Patient-facing output displays Bangla & English dish names, ingredients in household/gram weights, servings, and cooking steps only — strictly omitting `kcal`, macros, and internal clinical biomarkers (`0 kcal` U21 compliance).

---

## 3. Definitive Safety & Serving Integrity Closures (`R9-II` & `R9-III`)

- **Scoped Authorization (`authorizeAndApprovePatientRecipe`):** Requires live licensed clinician credentials (`ASSISTANT_DIETITIAN` & placeholder strings `'DR_RECIPE_MD'`/`'CLINICIAN_VERIFIED'` rejected), non-stale status, exact `patient_id`/`visit_id`/`plan_id`/`plan_version`/`source_diet_signature` match, and live allergen/renal/R5/R7 revalidation.
- **Visit-Scoped Historical Immutability:** `markStalePatientRecipesForDietChange` accepts `{ visitId, planId }` scope so editing an active consultation plan never corrupts prior finalized visit recipe snapshots.
- **Exact Prescribed Serving Scaling & Unmeasured Yields:** `applyRecipeToMealSafely` strictly rejects non-finite/non-positive `prescribedServings` (including `0`, `-1`, `NaN`, `Infinity`) and cumulative allocation exceedance (`allocationLedger` checks across active meal recipes); patient reports project `ing.raw_weight_g * (prescribed_servings / recipe.servings)` instead of total batch quantities, and derived/partial matches without established cooked yields emit `final_cooked_yield_g: 0` and omit unmeasured cooked gram fabrications (`Adapted ...`).
