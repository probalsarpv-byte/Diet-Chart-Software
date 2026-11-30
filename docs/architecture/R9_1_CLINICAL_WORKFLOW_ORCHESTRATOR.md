# SHUDDHO R9.1 — Patient-Centered Clinical Workflow, Live Orchestrator & Pre-Intervention Report (`W01`, `W02`, `W07`)

**Commit Phase:** R9.1-B  
**Modules Added/Updated:**
- `src/engine/r91/workflowOrchestrator.ts`
- `src/components/navigation/Sidebar.tsx`
- `src/components/navigation/ClinicalWorkflowBanner.tsx`
- `src/components/navigation/PersistentPatientBar.tsx`
- `src/components/tabs/PreInterventionReportTab.tsx`
- `src/context/PracticeContext.tsx`
- `src/app/page.tsx`

---

## 1. Navigation Architecture (`W01`)
Sidebar navigation is restructured cleanly into 3 domain-authentic groups without development-phase labels (`R4`, `R5`, `R8`, `R9`, `P1 Engine`, `P2 Decision`):
- **Practice:** Practice Overview (`dashboard`), Patients & Visits (`patients`)
- **Consultation Workflow:**
  1. Demographics & Assessment (`assessment`)
  2. Systems & Medication Safety (`systems_intelligence`)
  3. Clinical Intelligence & Hypotheses (`clinical_intelligence`)
  4. **Pre-Intervention Clinical Report (`pre_intervention_report`)**
  5. Fasting & Diet Prescription (`diet`)
  6. Lifestyle, Exercise & Supplements (`protocol_studio`)
  7. Budget, Kitchen & Recipes (`precision_affordability`)
  8. Patient Prescription & Report Hub (`report`)
  9. Follow-Up & Progress (`followup`)
- **Knowledge & Utilities:** Food & Nutrient Knowledge (`food_knowledge`), Food Price Administration (`price_admin`)

All legacy tab routes and `data-testid="nav-tab-..."` identifiers remain intact.

---

## 2. Live Clinical Workflow Orchestrator (`W02`)
`evaluateClinicalWorkflowOrchestrator` computes real stage states (`not_started`, `in_progress`, `awaiting_verification`, `needs_review`, `approved`, `released`, `blocked`), missing inputs, hard safety blockers, and downstream stale alerts from authoritative React/visit state, rendered live in `ClinicalWorkflowBanner`.

---

## 3. Pre-Intervention Clinical Report Separation (`W07`)
`PreInterventionReportTab` provides the clinician evaluation/referral dossier positioned explicitly **before** Nutrition Prescription. It includes patient overview, demographics/vitals, reconciled medications + insulin/diabetes safety context, laboratory interpretation, 7-domain functional matrix/hypotheses, and clinical sign-off — while strictly excluding the 7-day Diet Chart, recipes, and unproven patient-facing diagnoses.
