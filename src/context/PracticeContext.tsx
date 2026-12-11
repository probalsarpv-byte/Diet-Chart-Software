'use client';

import { buildR1920Handover } from '../engine/r1920/adaptiveIntelligence';
import {hypothesisEvidenceSnapshot,refreshDraftReview} from '@/engine/p2/iciPrescriptionReview';
import {buildICIResponseReview,responseSignature,parseFoodResponse,archiveDisplacedExposures} from '@/engine/p2/iciAdaptiveResponse';
import { stageStorage, markRecoveryRequired } from '../engine/consolidated/verifiedStorage';
import { getR16StorageKey as consolidatedR16StorageKey } from '../engine/r16/r16IntegrationEngine';
import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  FoodItem, 
  MedicineItem, 
  SupplementItem, 
  CandidateSupplement,
  PatientProfile, 
  DietChartMeal, 
  DietChartMealItem, 
  TrafficLightResult, 
  LongitudinalVisit, 
  PatientRecord, 
  ClinicalConditionId,
  FoodExchangeItem,
  FoodSwapResult,
  SupplementOverlapWarning,
  InterventionApproval,
  InterventionRevision,
  InterventionLockState,
  FeedingStatus,
  ClinicalPathway,
  InterventionApprovalStatus,
  ClinicalVisitType,
  ClinicalVisitStatus,
  ClinicalVisit,
  AppointmentStatus,
  FollowUpAppointment,
  ClinicalVisitSnapshot,
  ComparativeProgressReport,
  LongitudinalProgressAnalysis,
  ClinicalProgressPlanningContext,
  DayPlanSummary,
  DayPlan,
  WeeklyDietPlan,
  VisitPrescriptionWorkspace,
  HybridInitializationStrategy
} from '@/types';
import { 
  validateInterventionPlan, 
  ComprehensiveSafetyEvaluation 
} from '@/clinical-safety';
import foodsData from '@/data/foods.json';
import medicinesData from '@/data/medicines.json';
import supplementsData from '@/data/supplements.json';
import { calculateAnthropometrics } from '@/engine/anthropometrics';
import { analyzeFunctionalLabs } from '@/engine/labAnalyzer';
import { resolveConflicts } from '@/engine/conflictResolver';
import { evaluateDNIAndTimeline, DNIEngineResult, checkSupplementOverlaps } from '@/engine/dniEngine';
import { buildAutoScaledDietChart, getCookedDisplay, generateExchangesForFood } from '@/engine/mealScaler';
import { evaluatePatientFoodEligibility } from '@/engine/r8/knowledgeNetwork';
import { computeRecipeAnalysis } from '@/engine/r8/recipeEngine';
import { evaluateDailyPlanConstraints, authorizeDayAlternativesWithScope } from '@/engine/r8/substitutionEngine';
import { getInitialR9PriceSnapshot } from '@/engine/r9/priceRegistry';
import { createInitialHouseholdForPatient } from '@/engine/r9/familyKitchenEngine';
import {
  approveFlexiblePrescriptionSnapshot,
  buildFlexiblePrescriptionDraft,
  computeFlexibleClinicalContextSignature,
  validateAndApplyProposalToWeeklyPlan,
} from '@/engine/r9/affordabilityOptimizer';
import {
  R9FlexibleApprovalResult,
  R9FlexiblePrescriptionSnapshot,
  R9Household,
  R9PatientVisitConfig,
  R9PriceSnapshot,
  R9ProposalApplyResult,
  R9ProposalSubmission,
  R9SavedWhatIfEntry,
} from '@/types/r9Affordability';
import {
  applyRecipeToMealSafely,
  authorizeAndApprovePatientRecipe,
  computeDietChartSignature,
  deriveRecipesFromDietChart,
  executeAtomicRecipeApplicationTransaction,
  getRecipeRecoveryFlagKey,
  hasUnresolvedRecipeRecoveryState,
  markStalePatientRecipesForDietChange,
  RECIPE_HISTORY_STORAGE_KEY,
  reconcileApprovedRecipesOnPlanApproval,
  recoverPendingRecipeTransaction,
  upsertPatientRecipeRecord,
} from '@/engine/r9/personalizedRecipeIntelligence';
import {
  R9AuthorizedSeasoningAllowance,
  R9DietChartRecipeCandidate,
  R9PatientRecipeRecord,
  R9RecipeAllocationMode,
} from '@/types/r9RecipeIntelligence';
import { ALL_REVIEWED_BD_RECIPES } from '@/data/r8RecipesData';
import { R8Recipe } from '@/types/r8FoodKnowledge';
import { 
  generateWeeklyDietPlan, 
  regenerateDayInWeeklyPlan, 
  copyDayInWeeklyPlan, 
  calculateMealTotals,
  invalidateWeeklyPlanApproval,
  approveWeeklyDietPlan,
  validatePortionInput,
  evaluateWeeklyPlanClinicalSafety,
  recalculateDayPlan,
  createPlanMealItem
} from '@/engine/weeklyPlanner';
import { advanceToNextPhase, recordFollowUpVisit, TransitionOptions } from '@/engine/phaseProgression';
import { runP2Analysis } from '@/engine/p2';
import { P2AnalysisResult, ClinicianDecision, P3NutritionPlanningContext } from '@/engine/p2/types';
import { ClinicalAssessment } from '@/types/assessment';
import { 
  executeLongitudinalComparison, 
  buildComparativeProgressReport, 
  constructClinicalProgressPlanningContext,
  validateClinicianCredentials
} from '@/engine/longitudinal/comparisonEngine';
import { safeStorage } from '@/utils/storageManager';
import { migratePatientRecord } from '@/utils/legacyMigration';
import { validateReferentialIntegrity } from '@/utils/referentialIntegrity';
import { 
  createNewVisitTransition, 
  completeVisitTransition,
  restoreVisitState,
  savePatientTransaction
} from '@/engine/visit/visitLifecycle';
import { 
  createClinicalSnapshot, 
  appendSnapshotWithRevisionPolicy, 
  getLatestVisitSnapshot, 
  getApprovedBaselineSnapshot,
  ClinicalObservationsPayload
} from '@/engine/snapshot/snapshotManager';
import { generateEntityId } from '@/utils/idGenerator';
import { ClinicianAuthProfile, isSupabaseConfigured, getSupabaseClient, fetchClinicianProfile } from '@/lib/supabaseClient';
import { AuthState } from '@/lib/authTypes';
import { getPracticeRepository, resetPracticeRepository, PracticeSyncStatus, AuditEventPayload, IPracticeRepository } from '@/repositories';
import { ClinicianAuthModal } from '@/components/auth/ClinicianAuthModal';
import { AuditHistoryModal } from '@/components/audit/AuditHistoryModal';
import { DataMigrationWizard } from '@/components/migration/DataMigrationWizard';
import { ClinicianInvitationModal } from '@/components/intake/ClinicianInvitationModal';
import { IntakeReconciliationModal } from '@/components/intake/IntakeReconciliationModal';
import { R4ProtocolStudioData, ProtocolSectionId, R4SectionWorkspaceContainer } from '@/types/r4Protocol';
import { 
  generateAutomaticProtocolDraft, 
  createManualProtocolTemplate, 
  recalculateProtocolSafety,
  markProtocolReviewedNotIndicated
} from '@/engine/r4ProtocolStudioEngine';
import {
  ClinicalAuthoringMode,
  ClinicalDeliveryMode,
  createEmptyManualWeeklyPlan
} from '@/engine/r91/authoringEngine';
import {
  assertAutomaticGenerationAllowed,
  getAllWorkspaceStatusBadges,
  getSelectedClinicalWorkspaceRecord,
  initializeHybridWorkspace as initializeHybridWorkspaceRecord,
  initializeManualAssistedWorkspace,
  loadOrMigrateVisitWorkspace,
  getWorkspaceIdForMode,
  markAllWorkspacesStaleOnClinicalChange,
  recoverInterruptedWorkspaceWrite,
  recoverPreviousWorkspaceRevision,
  saveWorkspaceRecordDurably,
  selectPrescriptionWorkspace,
  switchVisitWorkspaceMode,
  WorkspaceStatusBadgeInfo
} from '@/engine/r91/prescriptionWorkspaceEngine';
import {
  applySectionDataToProtocol,
  createBlankSectionData,
  extractSectionData,
  loadOrInitializeProtocolSectionWorkspaces,
  saveSectionWorkspaceEntry,
  switchProtocolSectionAuthoringMode
} from '@/engine/r91/protocolWorkspaceEngine';
import type {
  ClinicalUncertaintyRecord,
  EvidenceLifecycleStatus,
  EvidenceRevisionEntry,
  LivingEvidenceRecord,
  R16PersistedState,
  R16UncertaintyAssessment,
  SandboxOperation,
  SandboxSession,
} from '@/types/r16SafetyIntelligence';
import { evaluateClinicalUncertainty, reconcileUncertaintyRecord } from '@/engine/r16/uncertaintyEngine';
import { buildPatientAppliedEvidenceVersions, transitionEvidenceLifecycle } from '@/engine/r16/livingEvidenceEngine';
import {
  checkSandboxStaleness,
  prepareSandboxTransferToDraft,
  runClinicalSafetySandbox,
} from '@/engine/r16/clinicalSafetySandbox';
import {
  clearCorruptedR16StateWithAudit,
  loadR16PersistedState,
  loadSharedEvidenceOverrides,
  saveR16PersistedState,
  saveSharedEvidenceOverrides,
} from '@/engine/r16/r16IntegrationEngine';
import type {
  R17IntegratedNutritionContract,
  R17NutrientPriorityCategory,
  R17NutrientPriorityRecord,
  R17PersistedDecisionsState,
} from '@/types/r17NutrientIntelligence';
import {
  buildR17IntegratedNutritionContract,
  loadR17DecisionsState,
  saveR17DecisionsState,
} from '@/engine/r17/r17IntegrationEngine';
import { validatePriorityOverride } from '@/engine/r17/nutrientPriorityEngine';
import type {
  R18OptimizationCandidate,
  R18OptimizationContract,
  R18SoftObjectiveWeights,
} from '@/types/r18PrecisionOptimization';
import {
  buildR18OptimizationContract,
  DEFAULT_R18_SOFT_OBJECTIVES,
} from '@/engine/r18/optimizationContract';
import { prepareR18CandidateDraftApplication } from '@/engine/r18/r18IntegrationEngine';
import { 
  PatientPathwayState, 
  R5MedicationRecord, 
  ExpandedClinicalPathwayId, 
  R5ClinicalContextPayload,
  R5NutritionAdjustmentContract
} from '@/types/r5Systems';
import { 
  evaluatePathwaySelectionState,
  mapLegacyPathwaysToExpanded,
  mapExpandedPathwaysToLegacy,
  mapPathwaysToConditionIds
} from '@/engine/r5PathwayRegistry';
import {
  normalizeMedicationRecord,
  canonicalToLegacyMedication,
  evaluateMedicationReconciliationStatus
} from '@/engine/r5MedicationSearchEngine';
import { deriveR5PopulationProfile } from '@/engine/r5PopulationEngine';
import { 
  evaluateFunctionalMatrix, 
  buildSystemsNetworkGraph, 
  adaptAssessmentEvidenceToMatrixInput,
  extractLabNumericValue,
  normalizeStructuredLabEntries
} from '@/engine/r5SystemsNetworkEngine';
import { resolveMultimorbidityConflicts } from '@/engine/r5MultimorbidityEngine';
import { buildR5NutritionAdjustmentContract } from '@/engine/r5NutritionContract';
import { analyzeInsulinRegimen } from '@/engine/r5InsulinEngine';
import { evaluateMedicationNutritionInteractions } from '@/engine/r5MedicationNutritionEngine';
import { adaptR5ContextToR4 } from '@/engine/r5ToR4Adapter';
import { evaluateR7LaboratoryIntelligence } from '@/engine/r7/biomarkerIntelligence';
import {
  buildPatientReportProjection,
  validateReportReleaseEligibility
} from '@/engine/reports/dualReportEngine';
import {
  FinalApprovalStorageAdapter,
  FinalPrescriptionSnapshot,
  loadFinalPrescriptionRevisionHistory,
  loadPersistedFinalPrescriptionSnapshot,
  recordFinalPrescriptionApprovalSnapshot,
  computeFinalPrescriptionFingerprint,
} from '@/engine/r91/finalPrescriptionGovernance';
import { LongitudinalPatientRecord } from '@/types/r10Longitudinal';
import {
  loadOrMigrateLongitudinalPatient,
  getR10LongitudinalStorageKey,
  saveLongitudinalPatientRecord
} from '@/engine/r10/longitudinalFoundation';
import { createRevisedDraftFromHistoricalSnapshot } from '@/engine/r10/followUpWorkflowEngine';
import {
  evaluateClinicalWorkflowOrchestrator,
  ClinicalWorkflowOrchestratorState
} from '@/engine/r91/workflowOrchestrator';

export function generateCollisionResistantId(prefix: string): string {
  return generateEntityId(prefix);
}

import { getDhakaTodayDateString } from '@/utils/dhakaDate';
export { getDhakaTodayDateString };

export function refreshAppointmentStatus(apt: FollowUpAppointment): FollowUpAppointment {
  if (apt.status === 'completed' || apt.status === 'cancelled') {
    return apt;
  }
  const today = getDhakaTodayDateString();
  if (apt.scheduled_date === today) {
    return { ...apt, status: 'due_today' };
  } else if (apt.scheduled_date < today) {
    return { ...apt, status: 'overdue' };
  } else {
    return { ...apt, status: apt.rescheduled_from ? 'rescheduled' : 'scheduled' };
  }
}

const CURRENT_SCHEMA_VERSION = 2;

const allFoods = foodsData as FoodItem[];
const allMedicines = medicinesData as MedicineItem[];
const allSupplements = supplementsData as SupplementItem[];

export interface PracticeContextType {
  language: 'bn' | 'en';
  setLanguage: (lang: 'bn' | 'en') => void;
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
  activeTab: 'dashboard' | 'patients' | 'assessment' | 'clinical_intelligence' | 'pre_intervention_report' | 'diet' | 'followup' | 'report' | 'intake' | 'conditions' | 'dni' | 'protocol_studio' | 'systems_intelligence' | 'food_knowledge' | 'precision_affordability' | 'price_admin';
  setActiveTab: (tab: 'dashboard' | 'patients' | 'assessment' | 'clinical_intelligence' | 'pre_intervention_report' | 'diet' | 'followup' | 'report' | 'intake' | 'conditions' | 'dni' | 'protocol_studio' | 'systems_intelligence' | 'food_knowledge' | 'precision_affordability' | 'price_admin') => void;
  workflowOrchestrator: ClinicalWorkflowOrchestratorState;

  r5Pathways: PatientPathwayState;
  r5Medications: R5MedicationRecord[];
  updateR5Pathways: (selectedIds: ExpandedClinicalPathwayId[], isExplicitlyNoPathways: boolean) => void;
  updateR5Medications: (meds: R5MedicationRecord[]) => void;
  syncR5ToR4Protocol: () => void;
  r5NutritionContract: R5NutritionAdjustmentContract;

  r4Protocol: R4ProtocolStudioData | null;
  r4SectionWorkspaces: R4SectionWorkspaceContainer | null;
  switchR4SectionAuthoringMode: (sectionId: ProtocolSectionId, targetMode: ClinicalAuthoringMode, initializeBlankIfMissing?: boolean) => boolean;
  initBlankManualR4Section: (sectionId: ProtocolSectionId) => void;
  isR4ProtocolDirty: boolean;
  generateR4Draft: () => Promise<R4ProtocolStudioData>;
  createManualR4Protocol: () => Promise<R4ProtocolStudioData>;
  markR4ReviewedNotIndicated: (sections?: string[]) => Promise<R4ProtocolStudioData | null>;
  updateR4Protocol: (updated: R4ProtocolStudioData) => void;
  saveR4Protocol: () => Promise<R4ProtocolStudioData | null>;
  approveR4Protocol: (notes?: string) => Promise<R4ProtocolStudioData | null>;

  allFoods: FoodItem[];
  allMedicines: MedicineItem[];
  allSupplements: SupplementItem[];
  foodMap: Map<string, FoodItem>;

  patient: PatientProfile;
  updatePatient: (updates: Partial<PatientProfile>) => void;
  updateLabs: (labUpdates: Partial<PatientProfile['labs']>) => void;
  updateGutProfile: (gutUpdates: Partial<PatientProfile['gut_profile']>) => void;
  toggleCondition: (id: ClinicalConditionId) => void;
  toggleMedication: (id: string) => void;
  addConfirmedAllergy: (allergy: string) => void;
  removeConfirmedAllergy: (allergy: string) => void;
  addClinicianDisallowedFood: (foodIdOrKeyword: string) => void;
  removeClinicianDisallowedFood: (foodIdOrKeyword: string) => void;

  trafficLight: TrafficLightResult;
  dniResult: DNIEngineResult;
  overlapWarnings: SupplementOverlapWarning[];

  // Candidate Supplement Management
  candidateSupplements: CandidateSupplement[];
  approveCandidateSupplement: (id: string, dose?: string, notes?: string) => void;
  rejectCandidateSupplement: (id: string) => void;

  // Clinical Safety & Intervention Governance
  clinicalSafetyEvaluation: ComprehensiveSafetyEvaluation;
  interventionApproval: InterventionApproval;
  interventionRevisions: InterventionRevision[];
  lockState: InterventionLockState;
  approveCurrentIntervention: (clinicianId?: string, rationale?: string) => boolean;
  toggleItemLock: (type: 'food' | 'meal' | 'day' | 'supplement', id: string | number) => void;
  updateFeedingStatus: (status: Partial<FeedingStatus>) => void;
  updateClinicalPathways: (pathways: ClinicalPathway[]) => void;

  // Diet Plan Management
  dietChart: DietChartMeal[];
  isDietPlanDirty: boolean;
  recalculateDietPlan: (preserveManualEdits?: boolean) => void;
  dismissDirtyWarning: () => void;
  updateMealItemRawGrams: (mealId: string, itemId: string, rawGrams: number) => void;
  swapMealItemAlternative: (mealId: string, itemId: string, alt: FoodExchangeItem) => FoodSwapResult;
  removeMealItem: (mealId: string, itemId: string) => void;
  addMealItem: (mealId: string, foodId: string, rawGrams?: number) => void;
  resetDietChartToAutoScaled: () => void;

  // Longitudinal Visits & Phases
  visits: LongitudinalVisit[];
  addVisit: (visit: Partial<LongitudinalVisit>) => void;
  advancePatientPhase: (options?: TransitionOptions) => void;

  // Longitudinal Visits, Appointments, Snapshots & Reports
  clinicalVisits: ClinicalVisit[];
  currentVisit: ClinicalVisit | null;
  followUpAppointments: FollowUpAppointment[];
  visitSnapshots: ClinicalVisitSnapshot[];
  progressReports: ComparativeProgressReport[];
  currentProgressReport: ComparativeProgressReport | null;

  registerNewPatient: (adminData: Partial<PatientProfile>) => PatientProfile | null;
  startNewVisit: (patientId: string, visitType?: ClinicalVisitType, notes?: string) => ClinicalVisit | null;
  selectVisit: (visitId: string) => void;
  selectedReportVisitId: string | null;
  selectReportVisit: (visitId: string) => void;
  completeCurrentVisit: (summary?: string) => void;
  scheduleFollowUp: (appointmentData: Omit<FollowUpAppointment, 'id' | 'appointment_id' | 'created_at' | 'status'> & { appointment_id?: string; status?: AppointmentStatus }) => FollowUpAppointment | null;
  rescheduleFollowUp: (appointmentId: string, newDate: string, newTime?: string, reason?: string) => boolean;
  cancelFollowUp: (appointmentId: string, reason?: string) => boolean;
  completeFollowUp: (appointmentId: string, actualVisitId?: string) => boolean;
  startFollowUpConsultation: (appointmentId: string, targetPatientId: string) => ClinicalVisit | null;
  logFollowUpConsultation: (payload: {
    weight_kg: number;
    waist_cm: number;
    whtr?: number;
    bristol_stool: number;
    energy_score: number;
    symptom_relief_pct: number;
    clinical_observations?: string;
    notes?: string;
  }) => boolean;
  captureVisitSnapshot: (isBaseline?: boolean, amendmentReason?: string, observationPayload?: ClinicalObservationsPayload) => ClinicalVisitSnapshot;
  generateProgressReport: (baselineVisitId: string, comparisonVisitId: string, comparisonMode?: 'baseline_vs_current' | 'previous_vs_current' | 'selected_pair' | 'trend_series') => ComparativeProgressReport | null;
  approveProgressReport: (reportId: string, clinicianId: string, notes?: string) => boolean;
  selectProgressReport: (reportId: string) => void;
  loadDemoPatient: () => void;

  // Patient Records Persistence
  savedPatients: PatientRecord[];
  saveCurrentPatient: () => boolean;
  loadPatient: (id: string) => boolean;
  createNewPatient: () => void;

  // Phase P2 Clinical Intelligence
  p2AnalysisResult: P2AnalysisResult | null;
  previewP2AnalysisResult: P2AnalysisResult | null;
  isAnalyzingP2: boolean;
  currentClinicalAssessment: ClinicalAssessment | null;
  executeP2Analysis: (assessmentOrAnswers?: ClinicalAssessment | Record<string, any>) => P2AnalysisResult | null;
  updateHypothesisDecision: (hypothesisId: string, decision: ClinicianDecision, note?: string) => void;
  approveP2Analysis: (clinicianId: string, notes?: string, targetVisitId?: string) => boolean;
  invalidateP2Approval: (reason?: string) => void;

  // Step 05: 7-Day Personalized Diet Planning & Prescription (E09 Independent Workspaces)
  weeklyDietPlan: WeeklyDietPlan | null;
  visitPrescriptionWorkspace: VisitPrescriptionWorkspace | null;
  workspaceStatusBadges: Record<ClinicalAuthoringMode, WorkspaceStatusBadgeInfo>;
  selectedClinicalWeeklyPlan: WeeklyDietPlan | null;
  selectedClinicalR9Config: R9PatientVisitConfig;
  selectedClinicalFlexibleRx: R9FlexiblePrescriptionSnapshot | null;
  pendingWorkspaceInitMode: 'manual_assisted' | 'hybrid' | null;
  workspaceActionError: string | null;
  clearWorkspaceActionError: () => void;
  dietAuthoringMode: ClinicalAuthoringMode;
  setDietAuthoringMode: (mode: ClinicalAuthoringMode) => boolean;
  dietDeliveryMode: ClinicalDeliveryMode;
  setDietDeliveryMode: (mode: ClinicalDeliveryMode) => void;
  createManualWeeklyPlan: () => WeeklyDietPlan | null;
  initializeHybridWorkspace: (strategy: HybridInitializationStrategy) => WeeklyDietPlan | null;
  confirmResetActiveWorkspace: (varietyMode?:WeeklyDietPlan['food_variety_mode']) => WeeklyDietPlan | null;
  recoverPreviousActiveWorkspaceRevision: () => WeeklyDietPlan | null;
  selectPrescriptionWorkspaceForReport: (mode: ClinicalAuthoringMode) => boolean;
  activeDayNumber: number;
  setActiveDayNumber: (dayNumber: number) => void;
  generateWeeklyPlan: (forceRegenerate?: boolean,varietyMode?:WeeklyDietPlan['food_variety_mode']) => WeeklyDietPlan | null;
  regenerateDay: (dayNumber: number, preserveLocks?: boolean) => WeeklyDietPlan | null;
  updateDayMealItemRawGrams: (dayNumber: number, mealId: string, itemId: string, rawGrams: number) => void;
  swapDayMealItemAlternative: (dayNumber: number, mealId: string, itemId: string, alt: FoodExchangeItem) => FoodSwapResult;
  removeDayMealItem: (dayNumber: number, mealId: string, itemId: string) => void;
  addDayMealItem: (dayNumber: number, mealId: string, foodId: string, rawGrams?: number) => void;
  toggleDayLock: (dayNumber: number) => void;
  toggleMealLockInDay: (dayNumber: number, mealId: string) => void;
  toggleItemLockInDay: (dayNumber: number, itemId: string) => void;
  copyDayPlan: (sourceDayNumber: number, targetDayNumber: number) => boolean;
  approveWeeklyPlan: (clinicianId: string, notes?: string) => boolean;
  weeklyPlanApprovalError: string | null;
  clearWeeklyPlanApprovalError: () => void;
  r8RecipeDrafts: Record<string, R8Recipe>;
  saveR8RecipeDraft: (recipe: R8Recipe) => void;
  includeRecipeInDietPlan: (dayNumber: number, mealId: string, recipe: R8Recipe, prescribedServings?: number) => { ok: boolean; error?: string };

  // R9 Hybrid Affordability & Flexible Prescription Configuration (Opt-In)
  r9PriceSnapshot: R9PriceSnapshot;
  setR9PriceSnapshot: (snapshot: R9PriceSnapshot) => void;
  activeR9Config: R9PatientVisitConfig;
  updateR9Config: (patch: Partial<R9PatientVisitConfig>) => void;
  applyR9ProposalAsDraft: (proposal: R9ProposalSubmission) => R9ProposalApplyResult;
  activeFlexibleRx: R9FlexiblePrescriptionSnapshot | null;
  generateFlexibleRxDraft: () => R9FlexiblePrescriptionSnapshot | null;
  approveFlexibleRx: (
    clinicianId?: string,
    overrideDraft?: R9FlexiblePrescriptionSnapshot
  ) => R9FlexibleApprovalResult;
  invalidateFlexibleRx: (reason: string) => void;
  r9Households: R9Household[];
  activeHousehold: R9Household | null;
  saveHousehold: (household: R9Household) => void;
  deleteHousehold: (householdId: string) => void;
  r9SavedScenarios: R9SavedWhatIfEntry[];
  saveWhatIfScenario: (entry: R9SavedWhatIfEntry) => void;
  deleteWhatIfScenario: (scenarioId: string) => void;
  patientRecipeHistory: R9PatientRecipeRecord[];
  customRecipes: R8Recipe[];
  saveCustomRecipe: (recipe: R8Recipe) => void;
  derivePatientRecipesFromDiet: (dayNumber?: number) => R9DietChartRecipeCandidate[];
  applyDerivedRecipeToDietPlan: (options: {
    candidateOrRecipe: R8Recipe;
    dayNumber: number;
    mealId: string;
    prescribedServings: number;
    mode: R9RecipeAllocationMode;
    sourceItemIdsToReplace?: string[];
    allocationLedger?: R9PatientRecipeRecord['allocation_ledger'];
    authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
    origin?: R9PatientRecipeRecord['origin'];
  }) => { ok: boolean; error?: string; record?: R9PatientRecipeRecord; suggestedModifiedDraft?: { mode: 'add_additional_recipe'; recipe: R8Recipe; prescribedServings: number } };
  approvePatientRecipeHistory: (
    historyId: string,
    clinicianId?: string
  ) => { ok: boolean; reason?: string; record?: R9PatientRecipeRecord };
  togglePatientRecipeReportInclusion: (historyId: string, include: boolean) => void;
  recipeRecoveryRequired: boolean;

  // R2 Backend & Multi-Tenancy Authentication
  authState: AuthState;
  setAuthState: (state: AuthState) => void;
  authError: string | null;
  signOut: () => Promise<void>;
  currentClinician: ClinicianAuthProfile | null;
  setCurrentClinician: (clinician: ClinicianAuthProfile | null) => void;
  syncStatus: PracticeSyncStatus;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  isAuditModalOpen: boolean;
  setIsAuditModalOpen: (open: boolean) => void;
  isMigrationModalOpen: boolean;
  setIsMigrationModalOpen: (open: boolean) => void;
  refreshSyncStatus: () => void;

  // R3 Patient Self-Assessment Portal
  repository: IPracticeRepository;
  clinicianUser: ClinicianAuthProfile;
  isInvitationModalOpen: boolean;
  setIsInvitationModalOpen: (open: boolean) => void;
  isReconciliationModalOpen: boolean;
  setIsReconciliationModalOpen: (open: boolean) => void;
  stagedSubmissionsCount: number;
  refreshStagedSubmissionsCount: () => Promise<void>;

  // Phase R6: Authoritative Report Mode & Print/PDF Release Gate
  reportStudioMode: 'clinician' | 'patient';
  setReportStudioMode: (mode: 'clinician' | 'patient') => void;
  reportReleaseGate: { isEligible: boolean; blockingReasons: string[]; blockingReasons_bn: string[] };
  setReportReleaseGate: (gate: { isEligible: boolean; blockingReasons: string[]; blockingReasons_bn: string[] }) => void;
  finalApprovalSnapshot: FinalPrescriptionSnapshot | null;
  approveFinalPatientPrescription: (clinicianId?: string, notes?: string) => { ok: boolean; error?: string; snapshot?: FinalPrescriptionSnapshot };

  // R10 Longitudinal Nutrition Intelligence & Adaptive Follow-up
  r10LongitudinalRecord: LongitudinalPatientRecord;
  saveR10LongitudinalRecord: (nextRecord: LongitudinalPatientRecord) => { ok: boolean; error?: string };
  r10RevisionHistory: Array<{ snapshot: FinalPrescriptionSnapshot; integrityValid: boolean; legacyIncomplete: boolean }>;
  createRevisedDraftFromHistoricalRevision: (snapshot: FinalPrescriptionSnapshot) => { ok: boolean; error?: string };

  // R16 Clinical Safety, Living Evidence & Uncertainty Intelligence
  r16PersistedState: R16PersistedState;
  r16CorruptionDetected: boolean;
  r16CorruptionReason?: string;
  recoverCorruptedR16State: () => { ok: boolean; error?: string };
  sharedEvidenceOverrides: Record<string, EvidenceRevisionEntry[]>;
  r16UncertaintyAssessment: R16UncertaintyAssessment;
  reconcileR16Uncertainty: (params: {
    record: ClinicalUncertaintyRecord;
    decision: 'clinician_confirmed' | 'deferred' | 'require_reassessment';
    rationale: string;
  }) => { ok: boolean; error?: string };
  updateR16EvidenceLifecycle: (params: {
    record: LivingEvidenceRecord;
    newStatus: EvidenceLifecycleStatus;
    rationale: string;
    newVersion?: string;
  }) => { ok: boolean; error?: string };
  runR16Sandbox: (operations: SandboxOperation[]) => { ok: boolean; session?: SandboxSession; error?: string };
  discardR16Sandbox: (sandboxId: string) => { ok: boolean; error?: string };
  transferR16SandboxToDraft: (sandboxId: string) => { ok: boolean; error?: string };

  // R17 Advanced Nutrient Intelligence (U35–U39)
  r17DecisionsState: R17PersistedDecisionsState;
  r17DecisionsCorrupted: boolean;
  r17Contract: R17IntegratedNutritionContract;
  overrideR17NutrientPriority: (params: {
    record: R17NutrientPriorityRecord;
    newCategory: R17NutrientPriorityCategory;
    rationale: string;
  }) => { ok: boolean; error?: string };
  reconcileR17Conflict: (params: {
    conflictId: string;
    rationale: string;
  }) => { ok: boolean; error?: string };
  acknowledgeR17Reassessment: (triggerId: string) => { ok: boolean; error?: string };

  // R18 Multiobjective Precision Diet Optimization (U40–U42)
  r18SoftObjectives: R18SoftObjectiveWeights;
  setR18SoftObjectives: React.Dispatch<React.SetStateAction<R18SoftObjectiveWeights>>;
  r18Contract: R18OptimizationContract;
  applyR18DraftCandidate: (candidate: R18OptimizationCandidate) => { ok: boolean; error?: string };
}

const PracticeContext = createContext<PracticeContextType | undefined>(undefined);

function createInitialSeedPatient(): PatientProfile {
  const baseCalc = calculateAnthropometrics(
    48, 'female', 152, 74, 92, 'sedentary', 
    ['t2d_ir', 'hypothyroid', 'fatty_liver', 'uric_acid_gout'],
    'adult_standard', undefined, 'clamped_to_bmr'
  );

  const initialLabs = analyzeFunctionalLabs({
    fasting_glucose: 118,
    fasting_insulin: 16,
    triglycerides: 220,
    hdl: 38,
    tsh: 3.8,
    hba1c: 6.8,
    vitamin_d3: 18,
    vitamin_b12: 240,
    uric_acid: 6.8,
    alt: 38,
    lab_flags: []
  }, 'female');

  return {
    schema_version: CURRENT_SCHEMA_VERSION,
    id: 'pt_nasreen_01',
    name: "Mrs. Nasreen Akhter",
    age: 48,
    gender: 'female',
    phone: "01712-345678",
    email: "nasreen.akhter@example.com",
    visit_date: new Date().toISOString().split('T')[0],
    current_phase: 1,
    height_cm: 152,
    weight_kg: 74,
    waist_cm: 92,
    activity_level: 'sedentary',
    sleep_hours: 6,
    shift_worker: false,
    population_group: 'adult_standard',
    bmr_floor_strategy: 'clamped_to_bmr',
    confirmed_allergies: ['shrimp'],
    allergy_reconciliation_status: 'allergies_confirmed',
    clinician_disallowed_foods: [],
    clinician_disallowed_tags: [],
    selected_conditions: ['t2d_ir', 'hypothyroid', 'fatty_liver', 'uric_acid_gout'],
    active_medications: ['med_metformin', 'med_ppi', 'med_levothyroxine'],
    medication_reconciliation_status: 'fully_reconciled',
    medication_records: [
      {
        id: 'med_seed_metformin',
        medication_name: 'Metformin Hydrochloride (Comet 500)',
        generic_name: 'Metformin Hydrochloride',
        brand_name: 'Comet 500',
        prescribed_dose: '500 mg',
        dose: '500 mg',
        dose_unit: 'mg',
        frequency: 'Twice daily',
        timing: 'with_meal',
        route: 'Oral',
        administration_times: ['08:00', '20:00'],
        is_timing_unknown: false,
        relationship_to_meals: 'with_meal',
        is_prn: false,
        status: 'active',
        verification_status: 'clinician_verified',
        rule_coverage: 'interaction_monitored',
        source: 'clinician_entry',
        duration: '3 months',
        duration_bn: '৩ মাস',
        notes: 'Take with morning and evening meals'
      },
      {
        id: 'med_seed_thyrox',
        medication_name: 'Levothyroxine Sodium (Thyrox 50)',
        generic_name: 'Levothyroxine Sodium',
        brand_name: 'Thyrox 50',
        prescribed_dose: '50 mcg',
        dose: '50 mcg',
        dose_unit: 'mcg',
        frequency: 'Once daily morning',
        timing: 'before_meal_empty_stomach',
        route: 'Oral',
        administration_times: ['06:30'],
        is_timing_unknown: false,
        relationship_to_meals: 'before_meal_empty_stomach',
        is_prn: false,
        status: 'active',
        verification_status: 'clinician_verified',
        rule_coverage: 'interaction_monitored',
        source: 'clinician_entry',
        duration: 'Ongoing',
        duration_bn: 'চলমান',
        notes: 'Take 30 minutes before breakfast with plain water'
      },
      {
        id: 'med_seed_seclo',
        medication_name: 'Omeprazole (Seclo 20)',
        generic_name: 'Omeprazole',
        brand_name: 'Seclo 20',
        prescribed_dose: '20 mg',
        dose: '20 mg',
        dose_unit: 'mg',
        frequency: 'Once daily morning',
        timing: 'before_meal_empty_stomach',
        route: 'Oral',
        administration_times: ['07:30'],
        is_timing_unknown: false,
        relationship_to_meals: 'before_meal_empty_stomach',
        is_prn: false,
        status: 'active',
        verification_status: 'clinician_verified',
        rule_coverage: 'interaction_monitored',
        source: 'clinician_entry',
        duration: '4 weeks',
        duration_bn: '৪ সপ্তাহ',
        notes: 'Take 15-30 minutes before breakfast'
      }
    ],
    gut_profile: {
      bloating: 'severe',
      acid_reflux_hypoacidity: true,
      bristol_stool_score: 2,
      energy_score: 4,
      sleep_quality_score: 5,
      digestive_fire_agni: 'mandagni'
    },
    labs: initialLabs,
    calculated: baseCalc,
    custom_clinical_notes: "দীর্ঘদিন ধরে অম্লপিত্ত, মেটফর্মিন ও গ্যাস্ট্রিকের ওষুধ সেবন। থাইরয়েড নিয়ন্ত্রণের চেষ্টা চলছে।",
    is_diet_plan_dirty: false,
    assessment_last_updated_at: new Date().toISOString(),
    diet_plan_generated_at: new Date().toISOString(),
    manual_edits_preserved: false
  };
}


export const PracticeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguage] = useState<'bn' | 'en'>('bn');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [activeTab, setActiveTab] = useState<'dashboard' | 'patients' | 'assessment' | 'clinical_intelligence' | 'pre_intervention_report' | 'diet' | 'followup' | 'report' | 'intake' | 'conditions' | 'dni' | 'protocol_studio' | 'systems_intelligence' | 'food_knowledge' | 'precision_affordability' | 'price_admin'>('dashboard');

  const [r9PriceSnapshot, setR9PriceSnapshotState] = useState<R9PriceSnapshot>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<R9PriceSnapshot>('shuddho_r9_price_snapshot') : null;
      if (saved && Array.isArray(saved.observations)) return saved;
    } catch {}
    return getInitialR9PriceSnapshot();
  });

  const setR9PriceSnapshot = useCallback((snapshot: R9PriceSnapshot) => {
    setR9PriceSnapshotState(snapshot);
    safeStorage.setItem('shuddho_r9_price_snapshot', snapshot);
  }, []);

  const [r9ConfigsMap, setR9ConfigsMap] = useState<Record<string, R9PatientVisitConfig>>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<Record<string, R9PatientVisitConfig>>('shuddho_r9_configs') : null;
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return {};
  });

  const [flexibleRxMap, setFlexibleRxMap] = useState<Record<string, R9FlexiblePrescriptionSnapshot>>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') : null;
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return {};
  });

  const [r9HouseholdsMap, setR9HouseholdsMap] = useState<Record<string, R9Household[]>>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<Record<string, R9Household[]>>('shuddho_r9_households') : null;
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return {};
  });

  const [r9SavedScenariosMap, setR9SavedScenariosMap] = useState<Record<string, R9SavedWhatIfEntry[]>>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<Record<string, R9SavedWhatIfEntry[]>>('shuddho_r9_scenarios') : null;
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return {};
  });

  const [allRecipeHistory, setAllRecipeHistory] = useState<R9PatientRecipeRecord[]>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<R9PatientRecipeRecord[]>('shuddho_recipe_history') : null;
      if (Array.isArray(saved)) return saved;
    } catch {}
    return [];
  });
  const [recipeRecoveryRequired, setRecipeRecoveryRequired] = useState<boolean>(false);
  const [isStorageHydrated, setIsStorageHydrated] = useState<boolean>(false);

  const [customRecipesMap, setCustomRecipesMap] = useState<Record<string, R8Recipe[]>>(() => {
    try {
      const saved = typeof window !== 'undefined' ? safeStorage.getItem<Record<string, R8Recipe[]>>('shuddho_custom_recipes') : null;
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return {};
  });

  const [r4Protocol, setR4Protocol] = useState<R4ProtocolStudioData | null>(null);
  const [r4SectionWorkspaces, setR4SectionWorkspaces] = useState<R4SectionWorkspaceContainer | null>(null);
  const r4SectionWorkspacesRef = useRef<R4SectionWorkspaceContainer | null>(null);
  const [isR4ProtocolDirty, setIsR4ProtocolDirty] = useState<boolean>(false);
  const [reportStudioMode, setReportStudioMode] = useState<'clinician' | 'patient'>('clinician');
  const [reportReleaseGate, setReportReleaseGate] = useState<{
    isEligible: boolean;
    blockingReasons: string[];
    blockingReasons_bn: string[];
  }>({ isEligible: false, blockingReasons: [], blockingReasons_bn: [] });
  const [finalApprovalSnapshot, setFinalApprovalSnapshot] = useState<FinalPrescriptionSnapshot | null>(null);
  const sealFinalSnapshotRef = useRef<((opts?: {
    clinicianId?: string;
    notes?: string;
    nextWeeklyPlan?: WeeklyDietPlan | null;
    nextFlexibleRx?: R9FlexiblePrescriptionSnapshot | null;
    nextR4Protocol?: R4ProtocolStudioData | null;
    nextP2Approved?: boolean;
  }) => { ok: boolean; error?: string; snapshot?: FinalPrescriptionSnapshot }) | null>(null);

  const [patient, setPatient] = useState<PatientProfile>(createInitialSeedPatient);

  // Phase R5: Systems Intelligence & Expanded Pathways State (derived from active patient)
  const [r5Pathways, setR5Pathways] = useState<PatientPathwayState>(() => {
    const init = createInitialSeedPatient();
    if (init.r5_pathways) return init.r5_pathways;
    if (init.clinical_pathways && init.clinical_pathways.length > 0) {
      return evaluatePathwaySelectionState(mapLegacyPathwaysToExpanded(init.clinical_pathways), false);
    }
    return evaluatePathwaySelectionState([]);
  });
  const [r5Medications, setR5Medications] = useState<R5MedicationRecord[]>(() => {
    const init = createInitialSeedPatient();
    return (init.medication_records || []).map(normalizeMedicationRecord);
  });
  const [visits, setVisits] = useState<LongitudinalVisit[]>([]);
  const [clinicalVisits, setClinicalVisits] = useState<ClinicalVisit[]>([]);
  const [currentVisit, setCurrentVisit] = useState<ClinicalVisit | null>(null);
  const [selectedReportVisitId, setSelectedReportVisitId] = useState<string | null>(null);
  const [followUpAppointments, setFollowUpAppointments] = useState<FollowUpAppointment[]>([]);
  const [visitSnapshots, setVisitSnapshots] = useState<ClinicalVisitSnapshot[]>([]);
  const [progressReports, setProgressReports] = useState<ComparativeProgressReport[]>([]);
  const [currentProgressReport, setCurrentProgressReport] = useState<ComparativeProgressReport | null>(null);
  const [dietChart, setDietChart] = useState<DietChartMeal[]>([]);
  const [weeklyDietPlan, setWeeklyDietPlan] = useState<WeeklyDietPlan | null>(null);
  const [visitPrescriptionWorkspace, setVisitPrescriptionWorkspace] = useState<VisitPrescriptionWorkspace | null>(null);
  const visitWorkspaceRef = useRef<VisitPrescriptionWorkspace | null>(null);
  const [dietAuthoringMode, setDietAuthoringModeState] = useState<ClinicalAuthoringMode>('automatic');
  const [dietDeliveryMode, setDietDeliveryModeState] = useState<ClinicalDeliveryMode>('structured');
  const [pendingWorkspaceInitMode, setPendingWorkspaceInitMode] = useState<'manual_assisted' | 'hybrid' | null>(null);
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null);
  const clearWorkspaceActionError = useCallback(() => setWorkspaceActionError(null), []);
  const [activeDayNumber, setActiveDayNumber] = useState<number>(1);
  const [weeklyPlanApprovalError, setWeeklyPlanApprovalError] = useState<string | null>(null);
  const clearWeeklyPlanApprovalError = useCallback(() => setWeeklyPlanApprovalError(null), []);

  // R2 Backend & Multi-Tenancy Authentication State
  const [authState, setAuthState] = useState<AuthState>(() => 
    isSupabaseConfigured() ? 'INITIALIZING' : (process.env.NODE_ENV === 'production' ? 'ERROR' : 'AUTHORIZED')
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [currentClinician, setCurrentClinician] = useState<ClinicianAuthProfile | null>(() => {
    if (!isSupabaseConfigured() && process.env.NODE_ENV !== 'production') {
      return {
        id: 'c0000000-0000-0000-0000-000000000002',
        auth_user_id: 'u0000000-0000-0000-0000-000000000002',
        organization_id: 'a0000000-0000-0000-0000-000000000001',
        name: 'Dr. Tariqul Islam, MD, PhD, CNS',
        email: 'clinical.director@shuddho.clinic',
        role: 'CLINICAL_DIRECTOR',
        license_number: 'BMDC-A-67123',
        is_active: true
      };
    }
    return null;
  });
  const [syncStatus, setSyncStatus] = useState<PracticeSyncStatus>(() => getPracticeRepository().getSyncStatus());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuditModalOpen, setIsAuditModalOpen] = useState(false);
  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState(false);

  // R3 Patient Self-Assessment Portal State
  const [isInvitationModalOpen, setIsInvitationModalOpen] = useState(false);
  const [isReconciliationModalOpen, setIsReconciliationModalOpen] = useState(false);
  const [stagedSubmissionsCount, setStagedSubmissionsCount] = useState(0);

  const repository = useMemo(() => {
    return getPracticeRepository(false, currentClinician?.organization_id);
  }, [currentClinician?.organization_id, syncStatus.state]);

  const clinicianUser: ClinicianAuthProfile = useMemo(() => {
    if (currentClinician) return currentClinician;
    if (!isSupabaseConfigured() && process.env.NODE_ENV !== 'production') {
      return {
        id: 'c0000000-0000-0000-0000-000000000002',
        auth_user_id: 'u0000000-0000-0000-0000-000000000002',
        organization_id: 'a0000000-0000-0000-0000-000000000001',
        name: 'Dr. Tariqul Islam, MD, PhD, CNS',
        email: 'clinical.director@shuddho.clinic',
        role: 'CLINICAL_DIRECTOR',
        license_number: 'BMDC-A-67123',
        is_active: true
      };
    }
    return {
      id: '',
      auth_user_id: '',
      organization_id: '',
      name: 'Unauthenticated Clinician',
      email: '',
      role: 'ASSISTANT_DIETITIAN',
      is_active: false
    };
  }, [currentClinician]);

  const signOut = useCallback(async () => {
    const client = getSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
    resetPracticeRepository();
    setCurrentClinician(null);
    setAuthState('SIGNED_OUT');
    setAuthError(null);
    setPatient(createInitialSeedPatient());
  }, []);

  const refreshStagedSubmissionsCount = useCallback(async () => {
    if (!patient?.id) {
      setStagedSubmissionsCount(0);
      return;
    }
    try {
      const list = await repository.getStagedSubmissions(patient.id);
      setStagedSubmissionsCount(list.length);
    } catch {
      setStagedSubmissionsCount(0);
    }
  }, [patient?.id, repository]);

  useEffect(() => {
    refreshStagedSubmissionsCount();
  }, [patient?.id, refreshStagedSubmissionsCount]);

  const refreshSyncStatus = useCallback(() => {
    setSyncStatus(getPracticeRepository().getSyncStatus());
  }, []);

  // Restore Supabase session on client-side mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isSupabaseConfigured()) {
      setAuthState('AUTHORIZED');
      return;
    }

    const client = getSupabaseClient();
    if (!client) {
      setAuthState('ERROR');
      setAuthError('Supabase client failed to initialize');
      return;
    }

    setAuthState('INITIALIZING');
    client.auth.getSession().then(async ({ data: { session }, error: sessionError }) => {
      if (sessionError) {
        console.error('Session error:', sessionError);
        setAuthState('ERROR');
        setAuthError(sessionError.message);
        return;
      }

      if (!session?.user) {
        setCurrentClinician(null);
        setAuthState('SIGNED_OUT');
        return;
      }

      setAuthState('PROFILE_LOADING');
      const profile = await fetchClinicianProfile(session.user.id);
      if (!profile) {
        setCurrentClinician(null);
        setAuthState('UNAUTHORIZED');
        setAuthError('Account unlinked: No active clinician profile found in database.');
        return;
      }

      setCurrentClinician(profile);
      setAuthState('AUTHORIZED');
      setAuthError(null);
      refreshSyncStatus();
    }).catch((err) => {
      console.error('Auth initialization error:', err);
      setAuthState('ERROR');
      setAuthError(err?.message || 'Authentication error');
    });

    const { data: authListener } = client.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        setCurrentClinician(null);
        setAuthState('SIGNED_OUT');
        refreshSyncStatus();
        return;
      }

      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        setAuthState('PROFILE_LOADING');
        const profile = await fetchClinicianProfile(session.user.id);
        if (!profile) {
          setCurrentClinician(null);
          setAuthState('UNAUTHORIZED');
          setAuthError('Account unlinked: No active clinician profile found in database.');
        } else {
          setCurrentClinician(profile);
          setAuthState('AUTHORIZED');
          setAuthError(null);
        }
        refreshSyncStatus();
      }
    });

    return () => {
      authListener?.subscription.unsubscribe();
    };
  }, [refreshSyncStatus]);

  const getActiveWorkspaceContainer = useCallback((patientId: string, visitId: string, legacyFallbackPlan?: WeeklyDietPlan | null): VisitPrescriptionWorkspace => {
    const effectiveVisitId = visitId || 'default_visit';
    if (
      visitWorkspaceRef.current &&
      visitWorkspaceRef.current.patient_id === patientId &&
      visitWorkspaceRef.current.visit_id === effectiveVisitId
    ) {
      return visitWorkspaceRef.current;
    }
    const loaded = loadOrMigrateVisitWorkspace(patientId, effectiveVisitId, legacyFallbackPlan, safeStorage);
    visitWorkspaceRef.current = loaded;
    setVisitPrescriptionWorkspace(loaded);
    return loaded;
  }, []);

  const persistWeeklyPlan = useCallback((plan: WeeklyDietPlan): boolean => {
    if (!plan || !plan.patient_id) return false;
    const targetVisitId = plan.visit_id || patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const mode = (plan.authoring_mode || dietAuthoringMode || 'automatic') as ClinicalAuthoringMode;
    const container = getActiveWorkspaceContainer(plan.patient_id, targetVisitId, plan);
    const res = saveWorkspaceRecordDurably(
      container,
      mode,
      plan,
      {
        deliveryMode: (plan.delivery_mode || dietDeliveryMode) as ClinicalDeliveryMode,
        selectIfApproved: true
      },
      safeStorage
    );
    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    if (!res.success) {
      setWorkspaceActionError(res.error || 'Failed to persist prescription workspace.');
      return false;
    }
    setWorkspaceActionError(null);
    return true;
  }, [patient?.current_visit_id, currentVisit, dietAuthoringMode, dietDeliveryMode, getActiveWorkspaceContainer]);
  const [candidateSupplements, setCandidateSupplements] = useState<CandidateSupplement[]>([]);
  const [savedPatients, setSavedPatients] = useState<PatientRecord[]>([]);

  // Clinical Safety & Intervention Revision State
  const [revisionNumber, setRevisionNumber] = useState(1);
  const [interventionApproval, setInterventionApproval] = useState<InterventionApproval>({
    intervention_id: `int_${patient.id}_1`,
    revision_number: 1,
    approved_by: '',
    approval_timestamp: '',
    status: 'draft',
    is_valid: false
  });
  const [interventionRevisions, setInterventionRevisions] = useState<InterventionRevision[]>([]);
  const [lockState, setLockState] = useState<InterventionLockState>({
    locked_food_ids: [],
    locked_meal_ids: [],
    locked_days: [],
    locked_supplement_ids: [],
    locked_sections: []
  });

  // Phase P2 Clinical Intelligence State
  const [p2AnalysisResult, setP2AnalysisResult] = useState<P2AnalysisResult | null>(null);
  const [previewP2AnalysisResult, setPreviewP2AnalysisResult] = useState<P2AnalysisResult | null>(null);
  const [currentClinicalAssessment, setCurrentClinicalAssessment] = useState<ClinicalAssessment | null>(null);
  const [r1920AssessmentStale, setR1920AssessmentStale] = useState(true);
  const [isAnalyzingP2, setIsAnalyzingP2] = useState<boolean>(false);

  // Invalidate P2 overall approval when underlying clinical data changes
  const invalidateP2Approval = useCallback((reason = 'Patient clinical data modified after sign-off') => {
    setR1920AssessmentStale(true);
    setP2AnalysisResult(prev => {
      if (!prev || !prev.report?.isApproved) return prev;
      const invalidTimestamp = new Date().toISOString();
      const updated: P2AnalysisResult = {
        ...prev,
        analysisInvalidatedAt: invalidTimestamp,
        report: {
          ...prev.report,
          isApproved: false,
          approvedBy: undefined,
          approvalDate: undefined,
          analysisInvalidatedAt: invalidTimestamp,
          invalidationReason: reason,
          sectionN_clinicianReview: {
            ...prev.report.sectionN_clinicianReview,
            status: 'pending',
            notes: `Prior approval invalidated on ${invalidTimestamp}: ${reason}. Re-evaluation required.`,
          },
        },
        p3PlanningContext: {
          ...prev.p3PlanningContext,
          clinicalAssessmentApproved: false,
          approvedByClinicianId: undefined,
          approvalTimestamp: undefined,
          analysisInvalidatedAt: invalidTimestamp,
          invalidationReason: reason,
        },
      };

      const visitDateClean = (patient.visit_date || '').replace(/[^0-9]/g, '');
      const visitId = prev.visitId || prev.report?.visitId || patient.current_visit_id || `visit_${patient.id}_${visitDateClean}`;
      const storageKey = `shuddho_p2_analysis_${patient.id}_${visitId}`;
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(storageKey, JSON.stringify(updated));
        }
      } catch (err) {
        console.warn('Failed to persist invalidated P2 analysis:', err);
      }
      return updated;
    });

    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    if (patient.id) {
      const container = getActiveWorkspaceContainer(patient.id, targetVisitId, weeklyDietPlan);
      const staledContainer = markAllWorkspacesStaleOnClinicalChange(
        container,
        `Clinical assessment invalidated: ${reason}`,
        safeStorage
      );
      visitWorkspaceRef.current = staledContainer;
      setVisitPrescriptionWorkspace(staledContainer);
      const activeRec = staledContainer.workspaces[staledContainer.active_authoring_mode];
      if (activeRec?.plan) {
        setWeeklyDietPlan(activeRec.plan);
      }
    } else {
      setWeeklyDietPlan(wPrev => {
        if (!wPrev || (!wPrev.is_approved && wPrev.status !== 'approved')) return wPrev;
        const inv = invalidateWeeklyPlanApproval(wPrev, `Clinical assessment invalidated: ${reason}`);
        persistWeeklyPlan(inv);
        return inv;
      });
    }
  }, [patient?.id, patient?.visit_date, patient?.current_visit_id, currentVisit, weeklyDietPlan, getActiveWorkspaceContainer, persistWeeklyPlan]);

  // Load patient-isolated P2 analysis from LocalStorage
  useEffect(() => {
    if (!patient?.id) return;
    const visitDateClean = (patient.visit_date || '').replace(/[^0-9]/g, '');
    const visitId = p2AnalysisResult?.visitId || p2AnalysisResult?.report?.visitId || patient.current_visit_id || `visit_${patient.id}_${visitDateClean}`;
    const storageKey = `shuddho_p2_analysis_${patient.id}_${visitId}`;
    try {
      const saved = typeof window !== 'undefined' ? localStorage.getItem(storageKey) : null;
      if (saved) {
        setP2AnalysisResult(JSON.parse(saved));
      } else {
        const initial = runP2Analysis(patient);
        setP2AnalysisResult(initial);
      }
    } catch (e) {
      console.warn('Could not load P2 analysis from storage:', e);
      const initial = runP2Analysis(patient);
      setP2AnalysisResult(initial);
    }
  }, [patient?.id, patient?.visit_date, patient?.current_visit_id]);

  const executeP2Analysis = useCallback((assessmentOrAnswers?: ClinicalAssessment | Record<string, any>) => {
    if (!patient?.id) return null;
    setIsAnalyzingP2(true);
    try {
      let asmt: ClinicalAssessment | undefined = undefined;
      let answers: Record<string, any> | undefined = undefined;

      if (assessmentOrAnswers && 'questionnaire_version' in assessmentOrAnswers) {
        asmt = assessmentOrAnswers as ClinicalAssessment;
        setCurrentClinicalAssessment(asmt);
      } else if (assessmentOrAnswers) {
        answers = assessmentOrAnswers as Record<string, any>;
      } else if (currentClinicalAssessment) {
        asmt = currentClinicalAssessment;
      }

      const visitDateClean = (patient.visit_date || '').replace(/[^0-9]/g, '');
      const visitId = patient.current_visit_id || asmt?.visit_id || `visit_${patient.id}_${visitDateClean}`;
      const assessmentId = asmt?.assessment_id;

      const isSameVisitAnalysis = Boolean(p2AnalysisResult && p2AnalysisResult.patientId===patient.id && p2AnalysisResult.visitId===visitId);
      const previousApprovals = isSameVisitAnalysis ? p2AnalysisResult?.approvalHistory : undefined;
      const isOverallApproved = false; // Explicit reanalysis requires new sign-off, never auto-carry overall approval.
      const approvedByClinicianId = isSameVisitAnalysis ? p2AnalysisResult?.report?.approvedBy : undefined;
      const approvalTimestamp = isSameVisitAnalysis ? p2AnalysisResult?.report?.approvalDate : undefined;
      const clinicianNotes = isSameVisitAnalysis ? p2AnalysisResult?.report?.clinicianNotes : undefined;

      const longitudinalRecord=safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id));
      const result = runP2Analysis({
        longitudinalRecord,
        longitudinalAsOf:getDhakaTodayDateString(),
        patient,
        assessment: asmt,
        protocol: r4Protocol?.patient_id===patient.id && r4Protocol.visit_id===visitId ? r4Protocol : undefined,
        assessmentAnswers: answers,
        previousApprovals,
        isOverallApproved,
        approvedByClinicianId,
        approvalTimestamp,
        clinicianNotes,
        visitId,
        assessmentId,
      });

      if(isSameVisitAnalysis&&p2AnalysisResult?.report?.isApproved)invalidateP2Approval('New clinical analysis requires sign-off');
      setP2AnalysisResult(result);
      if (assessmentOrAnswers && 'questionnaire_version' in assessmentOrAnswers && asmt?.patient_id === patient.id && asmt.visit_id === visitId) {
        setR1920AssessmentStale(false);
      }
      const storageKey = `shuddho_p2_analysis_${patient.id}_${visitId}`;
      try {
        if (typeof window !== 'undefined') {
          localStorage.setItem(storageKey, JSON.stringify(result));
        }
      } catch (err) {
        console.warn('Failed to persist P2 analysis to localStorage:', err);
      }
      return result;
    } finally {
      setIsAnalyzingP2(false);
    }
  }, [patient, p2AnalysisResult, currentClinicalAssessment, r4Protocol,invalidateP2Approval]);

  const updateHypothesisDecision = useCallback((hypothesisId: string, decision: ClinicianDecision, note?: string) => {
    if (!p2AnalysisResult || p2AnalysisResult.patientId!==patient.id || (patient.current_visit_id&&p2AnalysisResult.visitId!==patient.current_visit_id)) return;
    const decisionHypothesis=p2AnalysisResult.hypotheses.find(h=>h.id===hypothesisId);
    if(!decisionHypothesis)return;
    const updatedHypotheses = p2AnalysisResult.hypotheses.map(h => {
      if (h.id === hypothesisId) {
        return {
          ...h,
          clinicianDecision: decision,
          clinicianNote: note !== undefined ? note : h.clinicianNote,
          clinicianDecidedAt: new Date().toISOString(),
        };
      }
      return h;
    });

    const approvalRecord = {
      targetId: hypothesisId,
      targetType: 'hypothesis' as const,
      decision,
      timestamp: new Date().toISOString(),
      reason: note,
      evidenceSnapshot: hypothesisEvidenceSnapshot(decisionHypothesis,p2AnalysisResult.observations),
      ruleVersion: '2.0.0',
    };

    const newApprovalHistory = [
      ...p2AnalysisResult.approvalHistory.filter(a => a.targetId !== hypothesisId),
      approvalRecord,
    ];

    const iciDraftReview=refreshDraftReview(p2AnalysisResult.p3PlanningContext?.iciDraftReview,p2AnalysisResult.iciClinicalLinks||[],updatedHypotheses,p2AnalysisResult.observations,newApprovalHistory,false);
    const changedP3Context={...p2AnalysisResult.p3PlanningContext,iciDraftReview,clinicalAssessmentApproved:false,approvedByClinicianId:undefined,approvalTimestamp:undefined};
    const updatedResult: P2AnalysisResult = {
      ...p2AnalysisResult,
      hypotheses: updatedHypotheses,
      report:{...p2AnalysisResult.report,sectionI_rootCauseHypotheses:updatedHypotheses},
      p3PlanningContext:changedP3Context,
      dietPlanningContext:changedP3Context,
      approvalHistory: newApprovalHistory,
    };

    setP2AnalysisResult(updatedResult);
    const visitDateClean = (patient.visit_date || '').replace(/[^0-9]/g, '');
    const visitId = p2AnalysisResult?.visitId || p2AnalysisResult?.report?.visitId || patient.current_visit_id || `visit_${patient.id}_${visitDateClean}`;
    const storageKey = `shuddho_p2_analysis_${patient.id}_${visitId}`;
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(storageKey, JSON.stringify(updatedResult));
      }
    } catch (err) {
      console.warn('Failed to persist hypothesis decision:', err);
    }
    if(p2AnalysisResult.report?.isApproved)invalidateP2Approval('Hypothesis decision changed after assessment sign-off');
  }, [patient, p2AnalysisResult,invalidateP2Approval]);

  const approveP2Analysis = useCallback((clinicianId: string, notes?: string, targetVisitId?: string): boolean => {
    // Determine target analysis: preview report (if historical) vs active consultation p2
    const isHistoricalTarget = Boolean(
      (targetVisitId && patient.current_visit_id && targetVisitId !== patient.current_visit_id) ||
      (!targetVisitId && selectedReportVisitId && patient.current_visit_id && selectedReportVisitId !== patient.current_visit_id)
    );

    let targetAnalysis: P2AnalysisResult | null = null;
    if (isHistoricalTarget) {
      if (previewP2AnalysisResult && (!targetVisitId || previewP2AnalysisResult.visitId === targetVisitId || previewP2AnalysisResult.report?.visitId === targetVisitId)) {
        targetAnalysis = previewP2AnalysisResult;
      } else if (targetVisitId) {
        try {
          targetAnalysis = safeStorage.getItem<P2AnalysisResult>(`shuddho_p2_analysis_${patient.id}_${targetVisitId}`);
        } catch {
          targetAnalysis = null;
        }
      }
    } else {
      targetAnalysis = p2AnalysisResult;
    }

    if (!targetAnalysis || !targetAnalysis.report) {
      console.warn('Rejected P2 approval: No active P2 analysis result or report available.');
      return false;
    }

    // 1. Strict validation of clinician identity: prohibit generic placeholders
    const trimmedId = (clinicianId || '').trim();
    const isPlaceholder = [
      'clinician',
      'dr. clinical nutritionist',
      'doctor',
      'nutritionist',
      'admin',
      'user',
      'test',
      'guest'
    ].includes(trimmedId.toLowerCase());

    if (!trimmedId || trimmedId.length < 3 || isPlaceholder) {
      console.warn('Rejected P2 approval: Clinician ID must be a non-placeholder registered practitioner identifier.');
      return false;
    }

    // 2. Authoritative Report Identity Verification
    const reportPatientId = targetAnalysis.patientId || targetAnalysis.report.patientId;
    const reportVisitId = targetAnalysis.visitId || targetAnalysis.report.visitId;
    const reportId = targetAnalysis.report.reportId;

    // Cross-Patient Protection (Scenario D)
    if (!reportPatientId || reportPatientId !== patient.id) {
      console.warn(`Rejected P2 approval: Report patient ID (${reportPatientId}) does not match active patient ID (${patient.id}).`);
      return false;
    }
    if (targetAnalysis.report.patientId && targetAnalysis.report.patientId !== patient.id) {
      console.warn(`Rejected P2 approval: Embedded report patient ID does not match active patient ID.`);
      return false;
    }

    // Missing or Inconsistent Visit Identity (Scenario E)
    if (!reportVisitId || typeof reportVisitId !== 'string' || reportVisitId.trim() === '') {
      console.warn('Rejected P2 approval: Missing or empty report visit ID.');
      return false;
    }
    if (targetAnalysis.report.visitId && targetAnalysis.report.visitId !== reportVisitId) {
      console.warn(`Rejected P2 approval: Inconsistent report visit ID between result (${reportVisitId}) and report (${targetAnalysis.report.visitId}).`);
      return false;
    }
    if (targetVisitId && targetVisitId !== reportVisitId) {
      console.warn(`Rejected P2 approval: Target visit ID (${targetVisitId}) does not match authoritative report visit ID (${reportVisitId}).`);
      return false;
    }

    // Verify visit belongs to patient's clinical visits or active visit
    const visitExists = (clinicalVisits && clinicalVisits.some(v => v.visit_id === reportVisitId || v.id === reportVisitId)) ||
      reportVisitId === patient.current_visit_id ||
      (currentVisit && (reportVisitId === currentVisit.visit_id || reportVisitId === currentVisit.id));
    if (!visitExists) {
      console.warn(`Rejected P2 approval: Report visit ID (${reportVisitId}) is not recognized in patient clinical visits.`);
      return false;
    }

    // Verify reportId
    if (!reportId || typeof reportId !== 'string' || reportId.trim() === '') {
      console.warn('Rejected P2 approval: Missing or empty reportId.');
      return false;
    }

    // 3. Determine whether this is the active consultation visit or a historical visit
    const isCurrentActiveVisit = !isHistoricalTarget && Boolean(
      (patient.current_visit_id && reportVisitId === patient.current_visit_id) ||
      (!patient.current_visit_id && currentVisit && (reportVisitId === currentVisit.visit_id || reportVisitId === currentVisit.id))
    );

    const targetStorageKey = `shuddho_p2_analysis_${reportPatientId}_${reportVisitId}`;

    // 4. Policy Checks
    if (isCurrentActiveVisit) {
      // Active Visit Approval (Scenario A)
      if (targetAnalysis.report.sectionK_clinicalSafety?.hardStops && targetAnalysis.report.sectionK_clinicalSafety.hardStops.length > 0) {
        console.warn('Rejected P2 approval: Active clinical safety hard stops exist. Must be clinically resolved before sign-off.');
        return false;
      }

      // Require complete safety screening if current assessment belongs to active visit
      if (currentClinicalAssessment && (!currentClinicalAssessment.visit_id || currentClinicalAssessment.visit_id === reportVisitId)) {
        if (!currentClinicalAssessment.completion.clinical_safety_completed) {
          console.warn('Rejected P2 approval: Clinical safety assessment is incomplete. Critical safety screening must be resolved.');
          return false;
        }
        if (!currentClinicalAssessment.completion.allergies_reconciled) {
          console.warn('Rejected P2 approval: Allergy history is not explicitly reconciled.');
          return false;
        }
        if (!currentClinicalAssessment.completion.medication_reconciliation_completed) {
          console.warn('Rejected P2 approval: Complete medication reconciliation (dose, frequency, timing, verification) is required.');
          return false;
        }
      }

      // Nutrient restrictions clarification
      if (targetAnalysis.p3PlanningContext?.prescriptions) {
        const unclarified = Object.values(targetAnalysis.p3PlanningContext.prescriptions).filter(p => p.requiresClarification);
        if (unclarified.length > 0) {
          console.warn('Rejected P2 approval: Prescribed nutrient restrictions require clarification before sign-off.');
          return false;
        }
      }
    } else {
      // Historical Visit Approval Policy (Scenario B & C)
      // Preferred Policy: Original saved report must exist in durable storage
      let existingSavedReport: P2AnalysisResult | null = null;
      try {
        existingSavedReport = safeStorage.getItem<P2AnalysisResult>(targetStorageKey);
      } catch (err) {
        console.error('Storage check failed during historical approval:', err);
        return false;
      }
      if (!existingSavedReport) {
        console.warn(`Rejected historical P2 approval: Original saved report does not exist in storage for visit ${reportVisitId}. Cannot approve an unpersisted or fabricated historical report.`);
        return false;
      }

      // Report must not have been invalidated
      if (targetAnalysis.analysisInvalidatedAt || existingSavedReport.analysisInvalidatedAt) {
        console.warn('Rejected historical P2 approval: Historical report was previously invalidated. Cannot sign-off without re-review.');
        return false;
      }

      // Safety review evidence must be available and free of active hard stops
      if (targetAnalysis.report.sectionK_clinicalSafety?.hardStops && targetAnalysis.report.sectionK_clinicalSafety.hardStops.length > 0) {
        console.warn('Rejected historical P2 approval: Active clinical safety hard stops exist in historical report.');
        return false;
      }
      if (existingSavedReport.report.sectionK_clinicalSafety?.hardStops && existingSavedReport.report.sectionK_clinicalSafety.hardStops.length > 0) {
        console.warn('Rejected historical P2 approval: Active clinical safety hard stops exist in saved historical report.');
        return false;
      }

      // Nutrient restrictions clarification
      if (targetAnalysis.p3PlanningContext?.prescriptions) {
        const unclarified = Object.values(targetAnalysis.p3PlanningContext.prescriptions).filter(p => p.requiresClarification);
        if (unclarified.length > 0) {
          console.warn('Rejected historical P2 approval: Unclarified nutrient restrictions in historical context.');
          return false;
        }
      }
    }

    if(isCurrentActiveVisit){
      const liveResponse=buildICIResponseReview(safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id)),patient.id,reportVisitId,getDhakaTodayDateString());
      if(liveResponse.status==='invalid'||((liveResponse.status==='available'||targetAnalysis.iciResponseReview?.status==='available')&&responseSignature(liveResponse)!==responseSignature(targetAnalysis.iciResponseReview))){console.warn('R10 response evidence changed or invalid; re-run P2 before approval.');return false;}
    }
    // 5. Avoid duplicate churn from repeated clicks if already approved with same clinician
    if (targetAnalysis.report.isApproved && targetAnalysis.report.approvedBy === trimmedId) {
      return true;
    }

    // 6. Build Updated Result preserving authoritative identity
    const timestamp = new Date().toISOString();
    const updatedReport = {
      ...targetAnalysis.report,
      patientId: reportPatientId,
      visitId: reportVisitId,
      reportId: reportId,
      isApproved: true,
      approvedBy: trimmedId,
      approvalDate: timestamp,
      clinicianNotes: notes !== undefined ? notes : targetAnalysis.report.clinicianNotes,
      analysisInvalidatedAt: undefined,
      invalidationReason: undefined,
      sectionN_clinicianReview: {
        ...targetAnalysis.report.sectionN_clinicianReview,
        status: 'fully_approved' as const,
        reviewingNutritionist: trimmedId,
        reviewDate: timestamp.split('T')[0],
        notes: notes !== undefined ? notes : targetAnalysis.report.sectionN_clinicianReview.notes,
      },
    };

    const updatedP3Context = {
      ...targetAnalysis.p3PlanningContext,
      iciDraftReview: isCurrentActiveVisit?refreshDraftReview(targetAnalysis.p3PlanningContext?.iciDraftReview,targetAnalysis.iciClinicalLinks||[],targetAnalysis.hypotheses,targetAnalysis.observations,targetAnalysis.approvalHistory,true):targetAnalysis.p3PlanningContext?.iciDraftReview,
      visitId: reportVisitId,
      clinicalAssessmentApproved: true,
      approvedByClinicianId: trimmedId,
      approvalTimestamp: timestamp,
      analysisInvalidatedAt: undefined,
      invalidationReason: undefined,
    };

    const updatedResult: P2AnalysisResult = {
      ...targetAnalysis,
      patientId: reportPatientId,
      visitId: reportVisitId,
      analysisInvalidatedAt: undefined,
      report: updatedReport,
      p3PlanningContext: updatedP3Context,
      dietPlanningContext: updatedP3Context,
      approvalHistory: [
        ...(targetAnalysis.approvalHistory || []),
        {
          targetId: reportId,
          targetType: 'intervention',
          decision: 'approved',
          clinicianId: trimmedId,
          timestamp,
          reason: notes || 'Clinical assessment report approved',
          evidenceSnapshot: JSON.stringify({ patientId: reportPatientId, visitId: reportVisitId }),
          ruleVersion: '2.0.0'
        }
      ]
    };

    // 7. Persist-First Durable Storage with Verification (Scenario F: Storage Failure)
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(targetStorageKey, JSON.stringify(updatedResult));
        const verifiedRaw = window.localStorage.getItem(targetStorageKey);
        if (!verifiedRaw) {
          throw new Error('Verification read-back failed after localStorage write');
        }
        const verifiedObj = JSON.parse(verifiedRaw) as P2AnalysisResult;
        if (
          verifiedObj.patientId !== reportPatientId ||
          verifiedObj.visitId !== reportVisitId ||
          verifiedObj.report?.isApproved !== true ||
          verifiedObj.report?.approvedBy !== trimmedId
        ) {
          throw new Error('Verification read-back validation mismatch');
        }
      }
    } catch (err) {
      console.error('CRITICAL: Failed to persist approved P2 analysis to localStorage:', err);
      // Rollback / do NOT mutate React approval state
      return false;
    }

    // 8. Commit in-memory React state only after storage confirmation
    if (isHistoricalTarget) {
      setPreviewP2AnalysisResult(updatedResult);
      // Active consultation p2AnalysisResult remains strictly untouched
    } else {
      setP2AnalysisResult(updatedResult);
    }
    return true;
  }, [patient, p2AnalysisResult, previewP2AnalysisResult, currentClinicalAssessment, clinicalVisits, currentVisit, selectedReportVisitId]);

  // Pre-index foods in a lookup map for optimal performance
  const foodMap = useMemo(() => new Map(allFoods.map(f => [f.id, f])), []);

  // Reactive Central Clinical Safety Engine
  const clinicalSafetyEvaluation = useMemo(() => {
    return validateInterventionPlan(patient, dietChart, allFoods);
  }, [patient, dietChart]);

  const approveCurrentIntervention = useCallback((clinicianId = 'CLINICIAN_ACTIVE', rationale?: string) => {
    if (!clinicalSafetyEvaluation.isEligibleForApproval) {
      return false;
    }
    const approval: InterventionApproval = {
      intervention_id: `int_${patient.id}_${revisionNumber}`,
      revision_number: revisionNumber,
      approved_by: clinicianId,
      approval_timestamp: new Date().toISOString(),
      status: 'clinician_approved',
      clinical_rationale: rationale,
      is_valid: true
    };
    setInterventionApproval(approval);
    return true;
  }, [clinicalSafetyEvaluation.isEligibleForApproval, patient.id, revisionNumber]);

  const toggleItemLock = useCallback((type: 'food' | 'meal' | 'day' | 'supplement', id: string | number) => {
    setLockState(prev => {
      if (type === 'food') {
        const sid = String(id);
        const exists = prev.locked_food_ids.includes(sid);
        return { ...prev, locked_food_ids: exists ? prev.locked_food_ids.filter(x => x !== sid) : [...prev.locked_food_ids, sid] };
      }
      if (type === 'meal') {
        const sid = String(id);
        const exists = prev.locked_meal_ids.includes(sid);
        return { ...prev, locked_meal_ids: exists ? prev.locked_meal_ids.filter(x => x !== sid) : [...prev.locked_meal_ids, sid] };
      }
      if (type === 'day') {
        const nid = Number(id);
        const exists = prev.locked_days.includes(nid);
        return { ...prev, locked_days: exists ? prev.locked_days.filter(x => x !== nid) : [...prev.locked_days, nid] };
      }
      if (type === 'supplement') {
        const sid = String(id);
        const exists = prev.locked_supplement_ids.includes(sid);
        return { ...prev, locked_supplement_ids: exists ? prev.locked_supplement_ids.filter(x => x !== sid) : [...prev.locked_supplement_ids, sid] };
      }
      return prev;
    });
  }, []);

  const updateFeedingStatus = useCallback((statusUpdates: Partial<FeedingStatus>) => {
    invalidateP2Approval('Feeding status modified');
    setPatient(prev => ({
      ...prev,
      feeding_status: {
        ...(prev.feeding_status || {
          route: 'oral_standard',
          oral_intake_permitted: true,
          requires_specialist_support: false
        }),
        ...statusUpdates
      }
    }));
  }, [invalidateP2Approval]);

  const updateClinicalPathways = useCallback((pathways: ClinicalPathway[]) => {
    invalidateP2Approval('Clinical pathways modified');
    setPatient(prev => ({
      ...prev,
      clinical_pathways: pathways
    }));
  }, [invalidateP2Approval]);

  // Phase R5 + R7: Reactive Nutrition Adjustment Contract (Clinical Intelligence → Diet Engine Bridge)
  const r5NutritionContract = useMemo((): R5NutritionAdjustmentContract => {
    const activeVisitIdForLabs = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id;
    const labAssessmentKey = patient?.id ? `shuddho_assessment_${patient.id}_${activeVisitIdForLabs || 'default_visit'}` : '';
    const storedAssessmentLabs = labAssessmentKey ? safeStorage.getItem<any>(labAssessmentKey)?.labEntries : undefined;
    return buildR5NutritionAdjustmentContract({
      patient,
      currentVisit,
      r5Pathways,
      r5Medications,
      structuredLabEntries: storedAssessmentLabs
    });
  }, [
    patient.id,
    patient.current_visit_id,
    patient.labs,
    patient.assessment_last_updated_at,
    patient.selected_conditions,
    (patient as any).prescriptions,
    (patient as any).is_on_dialysis,
    patient.age,
    patient.calculated?.bmi,
    patient.fluid_prescription?.total_fluid_limit_ml,
    patient.clinical_safety?.fluid_restriction?.limit_ml,
    (patient.clinical_safety as any)?.sodium_restriction?.is_restricted,
    currentVisit,
    r5Pathways,
    r5Medications
  ]);

  // 1. Reactive Traffic Light Conflict Resolver
  // P0-001: Only confirmed clinical conditions activate disease-specific food rules.
  // Broad functional pathways do NOT automatically assign disease diagnoses!
  const trafficLight = useMemo(() => {
    const activeMeds = allMedicines.filter(m => 
      patient.active_medications.some(userMed => 
        userMed === m.id || 
        userMed.toLowerCase().includes(m.generic_name.toLowerCase()) ||
        m.brand_names_bd.some(b => userMed.toLowerCase().includes(b.toLowerCase()))
      )
    );

    const confirmedConditions = (patient.selected_conditions || []) as ClinicalConditionId[];

    return resolveConflicts(
      allFoods,
      confirmedConditions,
      activeMeds,
      patient.confirmed_allergies,
      patient.clinician_disallowed_foods,
      patient.clinician_disallowed_tags,
      patient.current_phase,
      r5NutritionContract,
      patient.labs
    );
  }, [
    patient.selected_conditions,
    patient.active_medications,
    patient.confirmed_allergies,
    patient.clinician_disallowed_foods,
    patient.clinician_disallowed_tags,
    patient.current_phase,
    r5NutritionContract,
    patient.labs
  ]);

  // 2. Reactive DNI & Timeline
  const dniResult = useMemo(() => {
    return evaluateDNIAndTimeline(patient, allMedicines, allSupplements);
  }, [patient.active_medications, patient.selected_conditions, patient.gut_profile.acid_reflux_hypoacidity, patient.labs.tg_hdl_ratio]);

  // Sync candidate supplements when DNI results update, preserving clinician approvals
  useEffect(() => {
    setCandidateSupplements(prev => {
      const approvalMap = new Map(prev.map(s => [s.id, s.approval_status]));
      const doseMap = new Map(prev.map(s => [s.id, s.prescribed_dose]));
      const notesMap = new Map(prev.map(s => [s.id, s.clinician_notes]));

      return dniResult.candidateSupplements.map(item => ({
        ...item,
        approval_status: approvalMap.get(item.id) || item.approval_status,
        prescribed_dose: doseMap.get(item.id) || item.recommended_dose,
        clinician_notes: notesMap.get(item.id)
      }));
    });
  }, [dniResult.candidateSupplements]);

  // Screen overlaps among currently active candidate supplements
  const overlapWarnings = useMemo(() => {
    return checkSupplementOverlaps(candidateSupplements);
  }, [candidateSupplements]);

  // 3. Initialize Diet Chart on first mount
  useEffect(() => {
    if (dietChart.length === 0 && trafficLight.green.length > 0) {
      const generated = buildAutoScaledDietChart(patient, allFoods, trafficLight);
      setDietChart(generated);
    }
  }, []);

  // 4. Load from LocalStorage on mount
  useEffect(() => {
    try {
      const savedLang = localStorage.getItem('shuddho_lang');
      if (savedLang === 'bn' || savedLang === 'en') setLanguage(savedLang);

      const savedTheme = localStorage.getItem('shuddho_theme');
      if (savedTheme === 'light' || savedTheme === 'dark') {
        setTheme(savedTheme);
        document.documentElement.classList.toggle('dark', savedTheme === 'dark');
      } else {
        document.documentElement.classList.add('dark');
      }

      const parsed = safeStorage.getItem<any[]>('shuddho_saved_patients');
      if (parsed && Array.isArray(parsed) && parsed.length > 0) {
        const migrated = parsed.map(migratePatientRecord);
        setSavedPatients(migrated);

        const activeId = safeStorage.getItem<string>('shuddho_active_patient_id');
        const match = activeId ? migrated.find(p => p.patient.id === activeId) : null;
        if (match) {
          setPatient(match.patient);
          setVisits(match.visits || []);
          setClinicalVisits(match.clinical_visits || []);
          const activeVisit = (match.clinical_visits || []).find(
            v => v.visit_id === match.patient.current_visit_id || v.id === match.patient.current_visit_id
          ) || (match.clinical_visits && match.clinical_visits.length > 0 ? match.clinical_visits[0] : null);
          setCurrentVisit(activeVisit);
          setFollowUpAppointments(match.follow_up_appointments || []);
          setVisitSnapshots(match.visit_snapshots || []);
          setProgressReports(match.progress_reports || []);
          setDietChart(match.current_diet_chart || []);

          // Rehydrate P2 analysis for restored patient and active visit
          const targetVisitId = match.patient.current_visit_id || activeVisit?.visit_id || activeVisit?.id;
          const visitDateClean = (match.patient.visit_date || '').replace(/[^0-9]/g, '');
          const p2Key = `shuddho_p2_analysis_${match.patient.id}_${targetVisitId || `visit_${match.patient.id}_${visitDateClean}`}`;
          try {
            const savedP2 = safeStorage.getItem<P2AnalysisResult>(p2Key);
            if (savedP2) {
              setP2AnalysisResult(savedP2);
            }
          } catch (err) {
            console.warn('Failed to rehydrate P2 analysis on mount:', err);
          }

          // Rehydrate Step 05 Independent Prescription Workspaces (E09)
          try {
            const wsContainer = loadOrMigrateVisitWorkspace(
              match.patient.id,
              targetVisitId || 'default_visit',
              match.weekly_diet_plan || null,
              safeStorage
            );
            visitWorkspaceRef.current = wsContainer;
            setVisitPrescriptionWorkspace(wsContainer);
            setDietAuthoringModeState(wsContainer.active_authoring_mode);
            const activeRec = wsContainer.workspaces[wsContainer.active_authoring_mode];
            if (activeRec?.plan) {
              setWeeklyDietPlan(activeRec.plan);
              setDietDeliveryModeState((activeRec.delivery_mode || 'structured') as ClinicalDeliveryMode);
              if (activeRec.plan.days && activeRec.plan.days[0]) {
                setDietChart(activeRec.plan.days[0].meals);
              }
            } else {
              setWeeklyDietPlan(null);
            }
          } catch (err) {
            console.warn('Failed to rehydrate weekly prescription workspace on mount:', err);
          }
        }
      }
    } catch (e) {
      console.warn("LocalStorage access issue:", e);
    } finally {
      setIsStorageHydrated(true);
    }
  }, []);

  // Update theme class on HTML element
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('shuddho_theme', theme);
    } catch (e) {}
  }, [theme]);

  // Save language
  useEffect(() => {
    try {
      localStorage.setItem('shuddho_lang', language);
    } catch (e) {}
  }, [language]);

  // Helper to recompute anthropometrics & labs synchronously
  const applyCalculations = useCallback((p: PatientProfile): PatientProfile => {
    const calculated = calculateAnthropometrics(
      p.age,
      p.gender,
      p.height_cm,
      p.weight_kg,
      p.waist_cm,
      p.activity_level,
      p.selected_conditions,
      p.population_group,
      p.trimester,
      p.bmr_floor_strategy,
      p.custom_calorie_floor
    );
    const labs = analyzeFunctionalLabs(p.labs, p.gender === 'unspecified' ? undefined : p.gender);
    return {
      ...p,
      calculated,
      labs
    };
  }, []);

  const invalidateR4OnClinicalChange = useCallback((reason: string) => {
    setR4Protocol(prevProto => {
      if (prevProto && (prevProto.is_approved || prevProto.status === 'active')) {
        const invalidatedProto: R4ProtocolStudioData = {
          ...prevProto,
          is_approved: false,
          status: 'draft',
          approved_by: undefined,
          approved_at: undefined,
          invalidated_at: new Date().toISOString(),
          previous_approved_version: prevProto.version,
          approval_notes:
            (prevProto.approval_notes ? prevProto.approval_notes + ' | ' : '') +
            `Invalidated due to ${reason}; requires clinician re-evaluation.`,
          approval_metadata: undefined
        } as R4ProtocolStudioData;
        getPracticeRepository().saveLifestylePlan(invalidatedProto).catch(() => {});
        return invalidatedProto;
      }
      return prevProto;
    });
  }, []);

  // Patient Updates with Assessment Dirty State Tracking & P2 Approval Invalidation
  const updatePatient = useCallback((updates: Partial<PatientProfile>) => {
    invalidateP2Approval('Patient demographics or anthropometrics modified');
    const r4SensitiveKeys: Array<keyof PatientProfile> = [
      'population_group',
      'trimester',
      'weight_kg',
      'height_cm',
      'activity_level',
      'fluid_prescription',
      'clinical_safety',
      'mental_health_safety',
      'confirmed_allergies',
      'clinician_disallowed_foods',
      'selected_conditions',
      'confirmed_conditions',
      'fasting_regimen',
      'menstrual_cycle_profile'
    ];
    if (updates && r4SensitiveKeys.some(k => k in updates)) {
      invalidateR4OnClinicalChange('clinical safety or physiological parameter update');
    }
    setPatient(prev => {
      const merged = applyCalculations({ ...prev, ...updates });
      return {
        ...merged,
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, [applyCalculations, invalidateP2Approval, invalidateR4OnClinicalChange]);

  const updateLabs = useCallback((labUpdates: Partial<PatientProfile['labs']>) => {
    const sanitizedUpdates: Record<string, any> = {};
    for (const [k, v] of Object.entries(labUpdates || {})) {
      if (typeof v === 'number') {
        sanitizedUpdates[k] = Number.isFinite(v) && v >= 0 ? v : undefined;
      } else {
        sanitizedUpdates[k] = v;
      }
    }
    invalidateP2Approval('Laboratory biomarkers updated');
    setPatient(prev => {
      const merged = applyCalculations({
        ...prev,
        labs: { ...prev.labs, ...sanitizedUpdates }
      });
      return {
        ...merged,
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });

    // R7-D: Safety-relevant laboratory updates invalidate prior approved R4 supplement/lifestyle protocols
    invalidateR4OnClinicalChange('laboratory biomarker modification');
  }, [applyCalculations, invalidateP2Approval, invalidateR4OnClinicalChange]);

  const updateGutProfile = useCallback((gutUpdates: Partial<PatientProfile['gut_profile']>) => {
    invalidateP2Approval('Gastrointestinal profile modified');
    setPatient(prev => ({
      ...prev,
      gut_profile: { ...prev.gut_profile, ...gutUpdates },
      is_diet_plan_dirty: true,
      assessment_last_updated_at: new Date().toISOString()
    }));
  }, [invalidateP2Approval]);

  const toggleCondition = useCallback((id: ClinicalConditionId) => {
    invalidateP2Approval(`Clinical condition toggled: ${id}`);
    invalidateR4OnClinicalChange(`confirmed clinical diagnosis toggled (${id})`);
    setPatient(prev => {
      const exists = prev.selected_conditions.includes(id);
      const updatedConditions = exists 
        ? prev.selected_conditions.filter(c => c !== id)
        : [...prev.selected_conditions, id];
      const merged = applyCalculations({ ...prev, selected_conditions: updatedConditions });
      return {
        ...merged,
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, [applyCalculations, invalidateP2Approval, invalidateR4OnClinicalChange]);

  const toggleMedication = useCallback((id: string) => {
    invalidateP2Approval(`Active medication changed: ${id}`);
    setPatient(prev => {
      const exists = prev.active_medications.includes(id);
      const updated = exists 
        ? prev.active_medications.filter(m => m !== id)
        : [...prev.active_medications, id];
      return {
        ...prev,
        active_medications: updated,
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, [invalidateP2Approval]);

  const addConfirmedAllergy = useCallback((allergy: string) => {
    const trimmed = allergy.trim().toLowerCase();
    if (!trimmed) return;
    invalidateP2Approval(`Confirmed allergy added: ${trimmed}`);
    setPatient(prev => {
      if (prev.confirmed_allergies.includes(trimmed)) return prev;
      return {
        ...prev,
        confirmed_allergies: [...prev.confirmed_allergies, trimmed],
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, [invalidateP2Approval]);

  const removeConfirmedAllergy = useCallback((allergy: string) => {
    invalidateP2Approval(`Confirmed allergy removed: ${allergy}`);
    setPatient(prev => ({
      ...prev,
      confirmed_allergies: prev.confirmed_allergies.filter(a => a !== allergy),
      is_diet_plan_dirty: true,
      assessment_last_updated_at: new Date().toISOString()
    }));
  }, [invalidateP2Approval]);

  const addClinicianDisallowedFood = useCallback((foodIdOrKeyword: string) => {
    const trimmed = foodIdOrKeyword.trim().toLowerCase();
    if (!trimmed) return;
    invalidateP2Approval(`Disallowed food added: ${trimmed}`);
    setPatient(prev => {
      if (prev.clinician_disallowed_foods.includes(trimmed)) return prev;
      return {
        ...prev,
        clinician_disallowed_foods: [...prev.clinician_disallowed_foods, trimmed],
        is_diet_plan_dirty: true,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, [invalidateP2Approval]);

  const removeClinicianDisallowedFood = useCallback((foodIdOrKeyword: string) => {
    invalidateP2Approval(`Disallowed food removed: ${foodIdOrKeyword}`);
    setPatient(prev => ({
      ...prev,
      clinician_disallowed_foods: prev.clinician_disallowed_foods.filter(f => f !== foodIdOrKeyword),
      is_diet_plan_dirty: true,
      assessment_last_updated_at: new Date().toISOString()
    }));
  }, [invalidateP2Approval]);

  // Candidate Supplement Approval Actions
  const approveCandidateSupplement = useCallback((id: string, dose?: string, notes?: string) => {
    setCandidateSupplements(prev => prev.map(s => {
      if (s.id !== id) return s;
      return {
        ...s,
        approval_status: 'clinician_approved',
        prescribed_dose: dose || s.prescribed_dose || s.recommended_dose,
        clinician_notes: notes || s.clinician_notes
      };
    }));
  }, []);

  const rejectCandidateSupplement = useCallback((id: string) => {
    setCandidateSupplements(prev => prev.map(s => {
      if (s.id !== id) return s;
      return {
        ...s,
        approval_status: 'rejected'
      };
    }));
  }, []);

  // Diet Plan Actions
  const isDietPlanDirty = Boolean(patient.is_diet_plan_dirty);

  const dismissDirtyWarning = useCallback(() => {
    const hasRed = dietChart.some(m => m.items.some(i => i.traffic_status === 'RED'));
    if (hasRed) {
      // Cannot dismiss warning when hard RED contraindications remain in the active chart
      return;
    }
    setPatient(prev => ({ ...prev, is_diet_plan_dirty: false }));
  }, [dietChart]);

  const recalculateDietPlan = useCallback((preserveManualEdits: boolean = false) => {
    if (preserveManualEdits) {
      // Keep existing meals, but update items against current traffic light to highlight any red/yellow items
      const redMap = new Map(trafficLight.red.map(r => [r.id, r]));
      let hasRedContraindications = false;

      setDietChart(prev => prev.map(meal => {
        const updatedItems = meal.items.map(item => {
          const redMatch = redMap.get(item.food_id);
          if (redMatch) {
            hasRedContraindications = true;
            return {
              ...item,
              traffic_status: 'RED' as const,
              contraindicated_reasons: redMatch.reasons.map(r => r.note_en),
              contraindicated_reasons_bn: redMatch.reasons.map(r => r.note_bn)
            };
          }
          const isGreen = trafficLight.green.some(g => g.id === item.food_id);
          return {
            ...item,
            traffic_status: isGreen ? ('GREEN' as const) : ('YELLOW' as const),
            contraindicated_reasons: undefined,
            contraindicated_reasons_bn: undefined
          };
        });

        // Recalculate nutritional totals after modification
        const meal_calories = updatedItems.reduce((sum, i) => sum + i.kcal, 0);
        const meal_protein_g = Math.round(updatedItems.reduce((sum, i) => sum + i.protein_g, 0) * 10) / 10;
        const meal_carbs_g = Math.round(updatedItems.reduce((sum, i) => sum + i.carbs_g, 0) * 10) / 10;
        const meal_fat_g = Math.round(updatedItems.reduce((sum, i) => sum + i.fat_g, 0) * 10) / 10;

        return {
          ...meal,
          items: updatedItems,
          meal_calories,
          meal_protein_g,
          meal_carbs_g,
          meal_fat_g
        };
      }));

      setPatient(prev => ({
        ...prev,
        is_diet_plan_dirty: hasRedContraindications,
        has_unresolved_diet_contraindications: hasRedContraindications,
        diet_plan_generated_at: new Date().toISOString(),
        manual_edits_preserved: preserveManualEdits
      }));
    } else {
      const fresh = buildAutoScaledDietChart(patient, allFoods, trafficLight);
      setDietChart(fresh);
      setPatient(prev => ({
        ...prev,
        is_diet_plan_dirty: false,
        has_unresolved_diet_contraindications: false,
        diet_plan_generated_at: new Date().toISOString(),
        manual_edits_preserved: false
      }));
    }

    if (weeklyDietPlan && (weeklyDietPlan.status === 'approved' || weeklyDietPlan.is_approved)) {
      const targetVisitId = weeklyDietPlan.visit_id || patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
      const container = getActiveWorkspaceContainer(patient.id, targetVisitId, weeklyDietPlan);
      const staled = markAllWorkspacesStaleOnClinicalChange(container, 'Patient profile or nutrition targets updated', safeStorage);
      visitWorkspaceRef.current = staled;
      setVisitPrescriptionWorkspace(staled);
      const activeRec = staled.workspaces[staled.active_authoring_mode];
      if (activeRec?.plan) {
        setWeeklyDietPlan(activeRec.plan);
      }
    }
  }, [patient, trafficLight, weeklyDietPlan, currentVisit, getActiveWorkspaceContainer]);

  const recalculateDayPlanSummary = useCallback((day: DayPlan, patientProfile: PatientProfile, targetMacros?: { calories: number; protein_g: number; carbs_g: number; fat_g: number }): DayPlan => {
    const macros = targetMacros || weeklyDietPlan?.target_macros || {
      calories: patientProfile.calculated.target_calories || 0,
      protein_g: patientProfile.calculated.target_protein_g || 0,
      carbs_g: patientProfile.calculated.target_carbs_g || 0,
      fat_g: patientProfile.calculated.target_fat_g || 0
    };
    return recalculateDayPlan(day, macros, patientProfile, allFoods, p2AnalysisResult?.p3PlanningContext);
  }, [weeklyDietPlan?.target_macros, allFoods, p2AnalysisResult?.p3PlanningContext]);

// P0-004: Typed minimal planning context fallback without synthetic clinical assumptions
function createTypedPlanningContextFallback(
  patient: PatientProfile,
  targetVisitId?: string,
  r5Contract?: R5NutritionAdjustmentContract
): P3NutritionPlanningContext {
  const feedingStatus = patient.feeding_status;
  const rawRoute = String(feedingStatus?.route || patient.clinical_safety?.feeding_route || '').toLowerCase();

  let routeName: string;
  let oralPermitted: boolean;
  let specialistRequired: boolean;

  if (rawRoute.includes('npo') || rawRoute === 'npo_nil_per_os' || feedingStatus?.oral_intake_permitted === false) {
    routeName = 'npo_nil_per_os';
    oralPermitted = false;
    specialistRequired = true;
  } else if (rawRoute.includes('enteral') || rawRoute.includes('parenteral') || rawRoute.includes('peg') || rawRoute.includes('nasogastric') || rawRoute.includes('tpn')) {
    routeName = feedingStatus?.route || 'enteral_tube_nasogastric';
    oralPermitted = false;
    specialistRequired = true;
  } else if (feedingStatus?.oral_intake_permitted === true || rawRoute.includes('oral')) {
    routeName = feedingStatus?.route || 'oral_standard';
    oralPermitted = true;
    specialistRequired = Boolean(feedingStatus?.requires_specialist_support);
  } else {
    // Unknown feeding status: do NOT invent oral intake!
    routeName = 'unknown';
    oralPermitted = false;
    specialistRequired = true;
  }

  return {
    patientId: patient.id,
    visitId: targetVisitId || patient.current_visit_id || '',
    assessmentId: '', // Never fabricate 'asm_current'
    assessmentVersion: '',
    clinicalAssessmentApproved: false,
    confirmedAllergies: patient.confirmed_allergies || [],
    allergyReconciliation: patient.allergy_reconciliation,
    medicationReconciliation: patient.medication_reconciliation,
    feedingRoute: {
      route: routeName,
      oral_intake_permitted: oralPermitted,
      requires_specialist_support: specialistRequired
    },
    hardRestrictions: [],
    prescribedFluidLimit_mL: r5Contract?.nutrient_constraints?.fluid_ml_max,
    prescribedSodiumLimit_mg: r5Contract?.nutrient_constraints?.sodium_mg_max,
    prescribedPotassiumLimit_mg: r5Contract?.nutrient_constraints?.potassium_mg_max,
    prescribedProteinCap_g: r5Contract?.nutrient_constraints?.protein_g_per_kg 
      ? Math.round(r5Contract.nutrient_constraints.protein_g_per_kg * (patient.weight_kg || 60)) 
      : undefined,
    prescriptions: {
      sodium: { nutrient: 'sodium', isRestricted: Boolean(r5Contract?.nutrient_constraints?.sodium_mg_max), hasConfirmedLimit: Boolean(r5Contract?.nutrient_constraints?.sodium_mg_max), numericalLimit: r5Contract?.nutrient_constraints?.sodium_mg_max, unit: 'mg/day', source: 'patient_profile', requiresClarification: false },
      potassium: { nutrient: 'potassium', isRestricted: Boolean(r5Contract?.nutrient_constraints?.potassium_mg_max), hasConfirmedLimit: Boolean(r5Contract?.nutrient_constraints?.potassium_mg_max), numericalLimit: r5Contract?.nutrient_constraints?.potassium_mg_max, unit: 'mg/day', source: 'patient_profile', requiresClarification: false },
      protein: { nutrient: 'protein', isRestricted: Boolean(r5Contract?.nutrient_constraints?.protein_g_per_kg), hasConfirmedLimit: Boolean(r5Contract?.nutrient_constraints?.protein_g_per_kg), numericalLimit: r5Contract?.nutrient_constraints?.protein_g_per_kg, unit: 'g/kg/day', source: 'patient_profile', requiresClarification: false },
      fluid: { nutrient: 'fluid', isRestricted: Boolean(r5Contract?.nutrient_constraints?.fluid_ml_max), hasConfirmedLimit: Boolean(r5Contract?.nutrient_constraints?.fluid_ml_max), numericalLimit: r5Contract?.nutrient_constraints?.fluid_ml_max, unit: 'mL/day', source: 'patient_profile', requiresClarification: false }
    },
    hasSuspectedRenalAbnormality: Boolean(
      (patient.labs as any)?.egfr && (patient.labs as any).egfr < 60 ||
      (patient.labs as any)?.serum_creatinine && (patient.labs as any).serum_creatinine > 1.2
    ),
    hasConfirmedCkdDiagnosis: Boolean(
      patient.selected_conditions?.includes('ckd_stage_1_3b' as any) ||
      patient.selected_conditions?.includes('ckd_dialysis' as any) ||
      patient.selected_conditions?.includes('hypertension_ckd' as any)
    ),
    energyTargetCalories: patient.calculated?.target_calories || 0,
    proteinTargetGrams: patient.calculated?.target_protein_g || 0,
    nutritionalTargets: [],
    carbohydrateConsiderations: [],
    medicationPrecautions: [],
    clinicalSafetyFindings: oralPermitted ? [] : ['Oral nutrition unverified or contraindicated per feeding status assessment'],
    functionalNutritionPriorities: [],
    r5NutritionConstraints: r5Contract,
    dietaryFrequencyFindings: {
      foodGroupFrequency: {},
      summaryInsights_en: [],
      summaryInsights_bn: [],
      riskFlags: [],
      protectiveFactors: []
    } as any,
    ayurvedicContext: {
      primaryPrakriti: ((patient as any).ayurvedic_profile?.prakriti as any) || 'unassessed',
      currentVikritiImbalances: [],
      recommendedTastes: [],
      tastesToModerate: []
    } as any,
    approvedInterventionGoals: [],
    generatedAt: new Date().toISOString(),
    lifeStage: patient.population_group || 'not_yet_assessed',
    medicationConstraints: [],
    foodPreferences: {},
    currentCarePhase: patient.current_phase || 1,
    clinicianApprovedHypotheses: [],
    unconfirmedHypotheses: []
  };
}

  const generateWeeklyPlan = useCallback((forceRegenerate: boolean = false,varietyMode?:WeeklyDietPlan['food_variety_mode']): WeeklyDietPlan | null => {
    if (!patient?.id) return null;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const activeMode = container.active_authoring_mode || dietAuthoringMode || 'automatic';

    // E09 Workspace Safety Guard: never let automatic generation overwrite Manual Assisted workspace
    const guard = assertAutomaticGenerationAllowed(activeMode);
    if (!guard.allowed) {
      setWorkspaceActionError(guard.reason || 'Automatic generation blocked in Manual Assisted workspace.');
      return null;
    }

    const existingForMode = container.workspaces[activeMode]?.plan || null;
    if (!forceRegenerate && existingForMode && existingForMode.patient_id === patient.id && existingForMode.visit_id === targetVisitId) {
      setWeeklyDietPlan(existingForMode);
      if (existingForMode.days?.[0]?.meals) setDietChart(existingForMode.days[0].meals);
      return existingForMode;
    }

    // P0-004 & P1-002: Ensure typed planning context and R5 Nutrition Contract ALWAYS reach Diet Engine
    const effectiveP3Context: P3NutritionPlanningContext = p2AnalysisResult?.p3PlanningContext
      ? { ...p2AnalysisResult.p3PlanningContext, r5NutritionConstraints: r5NutritionContract }
      : createTypedPlanningContextFallback(patient, targetVisitId, r5NutritionContract);

    const plan = generateWeeklyDietPlan(
      patient,
      allFoods,
      trafficLight,
      effectiveP3Context,
      forceRegenerate ? existingForMode : null,
      { preserveLocks: true, forceRegenerate, varietyMode }
    );
    const now = new Date().toISOString();
    const taggedPlan: WeeklyDietPlan = {
      ...plan,
      authoring_mode: activeMode,
      delivery_mode: dietDeliveryMode,
      source_provenance: existingForMode?.source_provenance || {
        initialization_strategy: 'automatic_engine',
        source_mode: activeMode,
        created_at: now
      }
    };

    const res = saveWorkspaceRecordDurably(
      container,
      activeMode,
      taggedPlan,
      {
        deliveryMode: dietDeliveryMode,
        clinicianModified: forceRegenerate,
        previousRevision: forceRegenerate && existingForMode ? existingForMode : undefined
      },
      safeStorage
    );
    if (!res.success || !res.record) {
      setWorkspaceActionError(res.error || 'Failed to save generated diet workspace.');
      return null;
    }
    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    setPendingWorkspaceInitMode(null);
    setWorkspaceActionError(null);
    setWeeklyDietPlan(res.record.plan);
    if (res.record.plan.days && res.record.plan.days.length > 0 && res.record.plan.days[0].meals) {
      setDietChart(res.record.plan.days[0].meals);
    }
    return res.record.plan;
  }, [patient, currentVisit, p2AnalysisResult?.p3PlanningContext, trafficLight, allFoods, r5NutritionContract, dietAuthoringMode, dietDeliveryMode, getActiveWorkspaceContainer]);

  const createManualWeeklyPlan = useCallback((): WeeklyDietPlan | null => {
    if (!patient?.id) return null;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);

    // Save outgoing active workspace first if it is NOT manual_assisted
    if (container.active_authoring_mode !== 'manual_assisted' && weeklyDietPlan && weeklyDietPlan.authoring_mode === container.active_authoring_mode) {
      const outSave = saveWorkspaceRecordDurably(container, container.active_authoring_mode, weeklyDietPlan, {}, safeStorage);
      if (!outSave.success) {
        setWorkspaceActionError(outSave.error || 'Failed to save current workspace before opening Manual Assisted.');
        return null;
      }
    }

    const res = initializeManualAssistedWorkspace(
      visitWorkspaceRef.current || container,
      patient,
      p2AnalysisResult?.p3PlanningContext || null,
      dietDeliveryMode,
      { preservePreviousOnReset: true, r5Contract: r5NutritionContract },
      safeStorage
    );
    if (!res.success || !res.record) {
      setWorkspaceActionError(res.error || 'Failed to create Manual Assisted workspace.');
      return null;
    }

    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    setDietAuthoringModeState('manual_assisted');
    setPendingWorkspaceInitMode(null);
    setWorkspaceActionError(null);
    setWeeklyDietPlan(res.record.plan);
    if (res.record.plan.days && res.record.plan.days.length > 0) {
      setDietChart(res.record.plan.days[0].meals);
    }
    return res.record.plan;
  }, [patient, currentVisit, weeklyDietPlan, p2AnalysisResult?.p3PlanningContext, r5NutritionContract, dietDeliveryMode, getActiveWorkspaceContainer]);

  const initializeHybridWorkspace = useCallback((strategy: HybridInitializationStrategy): WeeklyDietPlan | null => {
    if (!patient?.id) return null;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const effectiveP3Context: P3NutritionPlanningContext = p2AnalysisResult?.p3PlanningContext
      ? { ...p2AnalysisResult.p3PlanningContext, r5NutritionConstraints: r5NutritionContract }
      : createTypedPlanningContextFallback(patient, targetVisitId, r5NutritionContract);

    const res = initializeHybridWorkspaceRecord(
      container,
      strategy,
      patient,
      allFoods,
      trafficLight,
      effectiveP3Context,
      dietDeliveryMode,
      safeStorage
    );
    if (!res.success || !res.record) {
      setWorkspaceActionError(res.error || 'Failed to initialize Hybrid workspace.');
      return null;
    }
    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    setDietAuthoringModeState('hybrid');
    setPendingWorkspaceInitMode(null);
    setWorkspaceActionError(null);
    setWeeklyDietPlan(res.record.plan);
    if (res.record.plan.days?.[0]?.meals) {
      setDietChart(res.record.plan.days[0].meals);
    }
    return res.record.plan;
  }, [patient, currentVisit, p2AnalysisResult?.p3PlanningContext, r5NutritionContract, allFoods, trafficLight, dietDeliveryMode, getActiveWorkspaceContainer]);

  const setDietAuthoringMode = useCallback((mode: ClinicalAuthoringMode): boolean => {
    if (!patient?.id) return false;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const switchRes = switchVisitWorkspaceMode(
      container,
      mode,
      { currentInMemoryPlan: weeklyDietPlan },
      safeStorage
    );
    visitWorkspaceRef.current = switchRes.container;
    setVisitPrescriptionWorkspace(switchRes.container);

    if (!switchRes.success) {
      setWorkspaceActionError(switchRes.error || 'Failed to preserve current workspace before switching modes.');
      return false;
    }

    setWorkspaceActionError(null);
    setDietAuthoringModeState(mode);
    setWeeklyDietPlan(switchRes.activePlan);
    if (switchRes.activePlan?.delivery_mode) {
      setDietDeliveryModeState(switchRes.activePlan.delivery_mode as ClinicalDeliveryMode);
    }
    if (switchRes.activePlan?.days?.[0]?.meals) {
      setDietChart(switchRes.activePlan.days[0].meals);
    } else {
      setDietChart([]);
    }
    setPendingWorkspaceInitMode(
      switchRes.needsInitialization && (mode === 'manual_assisted' || mode === 'hybrid')
        ? mode
        : null
    );
    return true;
  }, [patient?.id, patient?.current_visit_id, currentVisit, weeklyDietPlan, getActiveWorkspaceContainer]);

  const setDietDeliveryMode = useCallback((mode: ClinicalDeliveryMode) => {
    setDietDeliveryModeState(mode);
    // E04 Section 25: Single canonical delivery mode synchronized with active workspace & R9 config
    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updated = { ...prev, delivery_mode: mode, updated_at: new Date().toISOString() };
      persistWeeklyPlan(updated);
      return updated;
    });
    const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || 'default_visit';
    const activeWsId = weeklyDietPlan?.workspace_id || getWorkspaceIdForMode(patient?.id || 'default', activeVisitId, dietAuthoringMode);
    const r9Key = `${patient?.id || 'default'}__${activeVisitId}__${activeWsId}`;
    const legacyR9Key = `${patient?.id || 'default'}__${activeVisitId}`;
    const baseConfigs = safeStorage.getItem<Record<string, R9PatientVisitConfig>>('shuddho_r9_configs') || r9ConfigsMap;
    const existingCfg = baseConfigs[r9Key] || (!visitWorkspaceRef.current?.workspaces || Object.keys(visitWorkspaceRef.current.workspaces).length <= 1 ? baseConfigs[legacyR9Key] : undefined);
    if (existingCfg && existingCfg.prescription_mode !== mode) {
      const updatedCfg: R9PatientVisitConfig = {
        ...existingCfg,
        workspace_id: activeWsId,
        authoring_mode: dietAuthoringMode,
        prescription_mode: mode,
        enable_r9_intelligence: mode !== 'structured' ? true : existingCfg.enable_r9_intelligence,
        report_sections: {
          ...existingCfg.report_sections,
          flexible_food_selection_guide: mode !== 'structured'
        },
        config_version: (existingCfg.config_version || 1) + 1,
        updated_at: new Date().toISOString()
      };
      const updatedMap = { ...baseConfigs, [r9Key]: updatedCfg };
      safeStorage.setItem('shuddho_r9_configs', updatedMap);
      setR9ConfigsMap(updatedMap);
    }
  }, [persistWeeklyPlan, patient?.id, patient?.current_visit_id, currentVisit, r9ConfigsMap, weeklyDietPlan?.workspace_id, dietAuthoringMode]);

  const regenerateDay = useCallback((dayNumber: number, preserveLocks: boolean = true): WeeklyDietPlan | null => {
    if (!weeklyDietPlan || !patient?.id) return null;
    const guard = assertAutomaticGenerationAllowed(dietAuthoringMode);
    if (!guard.allowed) {
      setWorkspaceActionError(guard.reason || 'Day auto-regeneration is disabled in Manual Assisted mode.');
      return null;
    }
    const effectiveP3Context: P3NutritionPlanningContext = p2AnalysisResult?.p3PlanningContext
      ? { ...p2AnalysisResult.p3PlanningContext, r5NutritionConstraints: r5NutritionContract }
      : createTypedPlanningContextFallback(patient, currentVisit?.visit_id || currentVisit?.id, r5NutritionContract);
    const updated = regenerateDayInWeeklyPlan(
      dayNumber,
      weeklyDietPlan,
      patient,
      allFoods,
      trafficLight,
      effectiveP3Context,
      preserveLocks
    );
    const scopedUpdated: WeeklyDietPlan = {
      ...updated,
      authoring_mode: dietAuthoringMode,
      delivery_mode: dietDeliveryMode
    };
    if (!persistWeeklyPlan(scopedUpdated)) {
      return null;
    }
    setWeeklyDietPlan(scopedUpdated);
    if (dayNumber === 1 && scopedUpdated.days && scopedUpdated.days[0]) {
      setDietChart(scopedUpdated.days[0].meals);
    }
    return scopedUpdated;
  }, [weeklyDietPlan, patient, dietAuthoringMode, dietDeliveryMode, currentVisit, r5NutritionContract, p2AnalysisResult?.p3PlanningContext, trafficLight, allFoods, persistWeeklyPlan]);

  const confirmResetActiveWorkspace = useCallback((varietyMode?:WeeklyDietPlan['food_variety_mode']): WeeklyDietPlan | null => {
    if (!patient?.id) return null;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const curWs = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const recovery = recoverInterruptedWorkspaceWrite(patient.id, targetVisitId, safeStorage);
    if (curWs.unresolved_recovery || recovery.unresolved) {
      setWorkspaceActionError('Unresolved prescription workspace recovery threatens verified data; reset is blocked until recovery resolves.');
      return null;
    }
    if (dietAuthoringMode === 'manual_assisted') {
      return createManualWeeklyPlan();
    }
    return generateWeeklyPlan(true,varietyMode);
  }, [patient?.id, patient?.current_visit_id, currentVisit, dietAuthoringMode, createManualWeeklyPlan, generateWeeklyPlan, getActiveWorkspaceContainer]);

  const recoverPreviousActiveWorkspaceRevision = useCallback((): WeeklyDietPlan | null => {
    if (!patient?.id) return null;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const res = recoverPreviousWorkspaceRevision(container, dietAuthoringMode, safeStorage);
    if (!res.success || !res.record) {
      setWorkspaceActionError(res.error || 'No previous revision available to recover.');
      return null;
    }
    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    setWeeklyDietPlan(res.record.plan);
    if (res.record.plan.days?.[0]?.meals) setDietChart(res.record.plan.days[0].meals);
    setWorkspaceActionError(null);
    return res.record.plan;
  }, [patient?.id, patient?.current_visit_id, currentVisit, dietAuthoringMode, getActiveWorkspaceContainer]);

  const selectPrescriptionWorkspaceForReport = useCallback((mode: ClinicalAuthoringMode): boolean => {
    if (!patient?.id) return false;
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
    const res = selectPrescriptionWorkspace(container, mode, safeStorage);
    if (!res.success) {
      setWorkspaceActionError(res.error || 'Failed to select prescription workspace.');
      return false;
    }
    visitWorkspaceRef.current = res.container;
    setVisitPrescriptionWorkspace(res.container);
    setWorkspaceActionError(null);
    return true;
  }, [patient?.id, patient?.current_visit_id, currentVisit, getActiveWorkspaceContainer]);

  const updateDayMealItemRawGrams = useCallback((dayNumber: number, mealId: string, itemId: string, rawGrams: number) => {
    const validation = validatePortionInput(rawGrams);
    if (!validation.is_valid) return;
    const sanitizedGrams = validation.sanitized_grams;

    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const greenIds = new Set(trafficLight.green.map(g => g.id));
      const redIds = new Set(trafficLight.red.map(r => r.id));
      const yellowIds = new Set(trafficLight.yellow.map(y => y.id));

      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        const updatedMeals = day.meals.map(meal => {
          if (meal.id !== mealId) return meal;
          const updatedItems = meal.items.map(item => {
            if (item.id !== itemId) return item;
            const food = foodMap.get(item.food_id);
            const ratio = food?.raw_to_cooked_ratio || 1;
            const per100 = food ? food.per_100g : {
              kcal: (item.kcal / (item.raw_weight_g || 100)) * 100,
              protein_g: (item.protein_g / (item.raw_weight_g || 100)) * 100,
              carbs_g: (item.carbs_g / (item.raw_weight_g || 100)) * 100,
              fat_g: (item.fat_g / (item.raw_weight_g || 100)) * 100,
              fiber_g: (item.fiber_g / (item.raw_weight_g || 100)) * 100
            };
            const cookedG = Math.round(sanitizedGrams * ratio);
            const display = food ? getCookedDisplay(food, sanitizedGrams, cookedG) : { bn: `${cookedG} গ্রাম`, en: `${cookedG}g` };
            const mult = sanitizedGrams / 100;
            return {
              ...item,
              raw_weight_g: sanitizedGrams,
              cooked_weight_g: cookedG,
              cooked_display_bn: display.bn,
              cooked_display_en: display.en,
              kcal: Math.round((per100.kcal ?? 0) * mult),
              protein_g: Math.round((per100.protein_g ?? 0) * mult * 10) / 10,
              carbs_g: Math.round((per100.carbs_g ?? 0) * mult * 10) / 10,
              fat_g: Math.round((per100.fat_g ?? 0) * mult * 10) / 10,
              fiber_g: Math.round((per100.fiber_g ?? 0) * mult * 10) / 10,
              alternatives: food ? generateExchangesForFood(food, sanitizedGrams, allFoods, greenIds, redIds, yellowIds) : item.alternatives
            };
          });

          return {
            ...meal,
            items: updatedItems,
            ...calculateMealTotals(updatedItems, allFoods)
          };
        });

        return recalculateDayPlanSummary({ ...day, meals: updatedMeals }, patient, prev.target_macros);
      });

      const updatedPlan: WeeklyDietPlan = {
        ...prev,
        days: updatedDays,
        updated_at: new Date().toISOString()
      };

      const safetyEval = evaluateWeeklyPlanClinicalSafety(patient, updatedPlan, allFoods, p2AnalysisResult?.p3PlanningContext);
      updatedPlan.overall_safety_status = safetyEval.overall_decision;
      updatedPlan.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;

      const invalidated = invalidateWeeklyPlanApproval(updatedPlan, 'Food quantity modified');
      if (dayNumber === 1 && updatedDays[0]) {
        setDietChart(updatedDays[0].meals);
      }
      persistWeeklyPlan(invalidated);
      return invalidated;
    });

    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: true,
      manual_edits_preserved: true
    }));
  }, [foodMap, patient, trafficLight, allFoods, recalculateDayPlanSummary, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan]);

  const swapDayMealItemAlternative = useCallback((dayNumber: number, mealId: string, itemId: string, alt: FoodExchangeItem): FoodSwapResult => {
    if (!patient || !patient.id) {
      return { ok: false, reason: 'No active patient selected.' };
    }
    const food = foodMap.get(alt.food_id);
    if (!food) {
      return { ok: false, reason: `Replacement food ID "${alt.food_id}" not found in baseline food database.` };
    }
    if (alt.match_status === 'clinically_contraindicated') {
      return { ok: false, reason: 'Clinically contraindicated candidate cannot be applied as a safe replacement.' };
    }
    if (!Number.isFinite(alt.raw_weight_g) || alt.raw_weight_g <= 0) {
      return { ok: false, reason: `Invalid replacement weight (${alt.raw_weight_g} g).` };
    }
    const elig = evaluatePatientFoodEligibility(food, patient, {
      trafficLight,
      r5NutritionContract,
    });
    if (!elig.is_safe_for_patient) {
      return {
        ok: false,
        reason: `Candidate excluded for patient safety: ${elig.exclusion_reasons_en.join('; ')}`,
        clinicalViolations: elig.exclusion_reasons_en,
      };
    }

    if (!weeklyDietPlan) {
      return { ok: false, reason: 'No active weekly diet plan available.' };
    }
    if (weeklyDietPlan.patient_id !== patient.id) {
      return { ok: false, reason: `Plan belongs to patient "${weeklyDietPlan.patient_id}", not active patient "${patient.id}".` };
    }
    const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id;
    if (weeklyDietPlan.visit_id && activeVisitId && weeklyDietPlan.visit_id !== activeVisitId) {
      return { ok: false, reason: `Plan belongs to visit "${weeklyDietPlan.visit_id}", not active visit "${activeVisitId}".` };
    }

    const targetDay = weeklyDietPlan.days.find(d => d.day_number === dayNumber);
    const targetMeal = targetDay?.meals.find(m => m.id === mealId);
    const targetItem = targetMeal?.items.find(i => i.id === itemId);
    if (!targetDay || !targetMeal || !targetItem) {
      return { ok: false, reason: `Target meal item "${itemId}" not found in Day ${dayNumber} / Meal "${mealId}".` };
    }
    if (targetItem.is_recipe_item || targetItem.recipe_reference) {
      return {
        ok: false,
        reason: 'Recipe-derived meal items cannot be replaced as single ingredients via Smart Swap; edit or replace the recipe via Recipe Studio.',
      };
    }

    const rawG = Math.round(alt.raw_weight_g);
    const cookedG = Math.round(rawG * (food.raw_to_cooked_ratio || 1));
    const display = getCookedDisplay(food, rawG, cookedG);
    const mult = rawG / 100;
    const replacementItem: DietChartMealItem = {
      id: targetItem.id,
      food_id: food.id,
      food_name_bn: food.name_bn,
      food_name_en: food.name_en,
      category: food.category,
      raw_weight_g: rawG,
      cooked_weight_g: cookedG,
      cooked_display_bn: display.bn,
      cooked_display_en: display.en,
      kcal: Math.round((food.per_100g.kcal ?? 0) * mult),
      protein_g: Math.round((food.per_100g.protein_g ?? 0) * mult * 10) / 10,
      carbs_g: Math.round((food.per_100g.carbs_g ?? 0) * mult * 10) / 10,
      fat_g: Math.round((food.per_100g.fat_g ?? 0) * mult * 10) / 10,
      fiber_g: Math.round((food.per_100g.fiber_g ?? 0) * mult * 10) / 10,
      prep_note_bn: food.prep_note_bn,
      prep_note_en: food.prep_note_en,
      alternatives: generateExchangesForFood(
        food,
        rawG,
        allFoods,
        new Set(trafficLight.green.map(g => g.id)),
        new Set(trafficLight.red.map(r => r.id)),
        new Set(trafficLight.yellow.map(y => y.id)),
        patient
      ),
      traffic_status: alt.traffic_status,
      is_locked: targetItem.is_locked,
    };

    // Checkpoint G1 & G2: Authoritative daily nutrient exposure check BEFORE commit
    const baselineDailyItems = targetDay.meals.flatMap(m =>
      m.items.map(it => ({
        item_id: it.id,
        meal_id: m.id,
        food_id: it.food_id,
        raw_weight_g: it.raw_weight_g,
        is_recipe_item: it.is_recipe_item,
        recipe_reference: it.recipe_reference,
      }))
    );
    const proposedDailyItems = targetDay.meals.flatMap(m =>
      m.items.map(it =>
        m.id === mealId && it.id === itemId
          ? { item_id: it.id, meal_id: m.id, food_id: food.id, raw_weight_g: rawG }
          : {
              item_id: it.id,
              meal_id: m.id,
              food_id: it.food_id,
              raw_weight_g: it.raw_weight_g,
              is_recipe_item: it.is_recipe_item,
              recipe_reference: it.recipe_reference,
            }
      )
    );
    const baselineCheck = evaluateDailyPlanConstraints({
      daily_items: baselineDailyItems,
      patient,
      r5_nutrition_contract: r5NutritionContract,
      foodPool: allFoods,
    });
    const proposedCheck = evaluateDailyPlanConstraints({
      daily_items: proposedDailyItems,
      baseline_daily_totals: baselineCheck.daily_totals,
      patient,
      r5_nutrition_contract: r5NutritionContract,
      foodPool: allFoods,
    });
    if (proposedCheck.hard_limit_violations_en.length > 0) {
      return {
        ok: false,
        reason: `Proposed substitution violates authorized clinical nutrient constraints: ${proposedCheck.hard_limit_violations_en.join(' ')}`,
        clinicalViolations: proposedCheck.hard_limit_violations_en,
      };
    }

    const updatedDays = weeklyDietPlan.days.map(day => {
      if (day.day_number !== dayNumber) return day;
      const updatedMeals = day.meals.map(meal => {
        if (meal.id !== mealId) return meal;
        const updatedItems = meal.items.map(item => (item.id === itemId ? replacementItem : item));
        return {
          ...meal,
          items: updatedItems,
          ...calculateMealTotals(updatedItems, allFoods),
        };
      });
      return recalculateDayPlanSummary({ ...day, meals: updatedMeals }, patient, weeklyDietPlan.target_macros);
    });

    const updatedPlan: WeeklyDietPlan = {
      ...weeklyDietPlan,
      days: updatedDays,
      updated_at: new Date().toISOString(),
    };

    const safetyEval = evaluateWeeklyPlanClinicalSafety(
      patient,
      updatedPlan,
      allFoods,
      p2AnalysisResult?.p3PlanningContext,
      r5NutritionContract
    );
    updatedPlan.overall_safety_status = safetyEval.overall_decision;
    updatedPlan.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;

    const invalidated = invalidateWeeklyPlanApproval(updatedPlan, 'Food item swapped with alternative');
    setWeeklyDietPlan(invalidated);
    if (dayNumber === 1 && updatedDays[0]) {
      setDietChart(updatedDays[0].meals);
    }
    persistWeeklyPlan(invalidated);

    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: true,
      manual_edits_preserved: true,
    }));

    return { ok: true, updatedItemId: itemId };
  }, [foodMap, patient, currentVisit, weeklyDietPlan, trafficLight, r5NutritionContract, allFoods, recalculateDayPlanSummary, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan]);

  const removeDayMealItem = useCallback((dayNumber: number, mealId: string, itemId: string) => {
    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        const updatedMeals = day.meals.map(meal => {
          if (meal.id !== mealId) return meal;
          const updatedItems = meal.items.filter(i => i.id !== itemId);
          return {
            ...meal,
            items: updatedItems,
            ...calculateMealTotals(updatedItems, allFoods)
          };
        });

        return recalculateDayPlanSummary({ ...day, meals: updatedMeals }, patient, prev.target_macros);
      });

      const updatedPlan: WeeklyDietPlan = {
        ...prev,
        days: updatedDays,
        updated_at: new Date().toISOString()
      };

      const safetyEval = evaluateWeeklyPlanClinicalSafety(patient, updatedPlan, allFoods, p2AnalysisResult?.p3PlanningContext);
      updatedPlan.overall_safety_status = safetyEval.overall_decision;
      updatedPlan.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;

      const invalidated = invalidateWeeklyPlanApproval(updatedPlan, 'Food item removed');
      if (dayNumber === 1 && updatedDays[0]) {
        setDietChart(updatedDays[0].meals);
      }
      persistWeeklyPlan(invalidated);
      return invalidated;
    });

    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: true,
      manual_edits_preserved: true
    }));
  }, [allFoods, patient, recalculateDayPlanSummary, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan]);

  const addDayMealItem = useCallback((dayNumber: number, mealId: string, foodId: string, rawGrams: number = 100) => {
    if (typeof rawGrams !== 'number' || isNaN(rawGrams) || rawGrams <= 0) return;

    const food = foodMap.get(foodId);
    if (!food) return;

    if (trafficLight.red.some(r => r.id === foodId)) {
      alert(language === 'bn' 
        ? "সতর্কতা: এই খাদ্যটি রোগীর স্বাস্থ্য অবস্থা বা অ্যালার্জির কারণে লাল তালিকায় নিষিদ্ধ। এটি যোগ করা সম্ভব নয়।"
        : "Safety Alert: This food is strictly contraindicated (RED) due to patient conditions or allergies."
      );
      return;
    }

    const cookedG = Math.round(rawGrams * (food.raw_to_cooked_ratio || 1));
    const display = getCookedDisplay(food, rawGrams, cookedG);
    const mult = rawGrams / 100;
    const status: 'GREEN' | 'YELLOW' = trafficLight.green.some(g => g.id === foodId) ? 'GREEN' : 'YELLOW';

    const newItem: DietChartMealItem = {
      id: `item_${food.id}_${Date.now()}`,
      food_id: food.id,
      food_name_bn: food.name_bn,
      food_name_en: food.name_en,
      category: food.category,
      raw_weight_g: rawGrams,
      cooked_weight_g: cookedG,
      cooked_display_bn: display.bn,
      cooked_display_en: display.en,
      kcal: Math.round((food.per_100g.kcal ?? 0) * mult),
      protein_g: Math.round((food.per_100g.protein_g ?? 0) * mult * 10) / 10,
      carbs_g: Math.round((food.per_100g.carbs_g ?? 0) * mult * 10) / 10,
      fat_g: Math.round((food.per_100g.fat_g ?? 0) * mult * 10) / 10,
      fiber_g: Math.round((food.per_100g.fiber_g ?? 0) * mult * 10) / 10,
      prep_note_bn: food.prep_note_bn,
      prep_note_en: food.prep_note_en,
      alternatives: generateExchangesForFood(
        food, 
        rawGrams, 
        allFoods, 
        new Set(trafficLight.green.map(g => g.id)),
        new Set(trafficLight.red.map(r => r.id)),
        new Set(trafficLight.yellow.map(y => y.id))
      ),
      traffic_status: status
    };

    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        const updatedMeals = day.meals.map(meal => {
          if (meal.id !== mealId) return meal;
          const updatedItems = [...meal.items, newItem];
          return {
            ...meal,
            items: updatedItems,
            ...calculateMealTotals(updatedItems, allFoods)
          };
        });

        return recalculateDayPlanSummary({ ...day, meals: updatedMeals }, patient, prev.target_macros);
      });

      const updatedPlan: WeeklyDietPlan = {
        ...prev,
        days: updatedDays,
        updated_at: new Date().toISOString()
      };

      const safetyEval = evaluateWeeklyPlanClinicalSafety(patient, updatedPlan, allFoods, p2AnalysisResult?.p3PlanningContext);
      updatedPlan.overall_safety_status = safetyEval.overall_decision;
      updatedPlan.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;

      const invalidated = invalidateWeeklyPlanApproval(updatedPlan, 'Food item added');
      if (dayNumber === 1 && updatedDays[0]) {
        setDietChart(updatedDays[0].meals);
      }
      persistWeeklyPlan(invalidated);
      return invalidated;
    });

    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: true,
      manual_edits_preserved: true
    }));
  }, [foodMap, trafficLight, language, allFoods, patient, recalculateDayPlanSummary, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan]);

  const toggleDayLock = useCallback((dayNumber: number) => {
    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        return { ...day, is_locked: !day.is_locked };
      });
      const updatedPlan: WeeklyDietPlan = { ...prev, days: updatedDays };
      persistWeeklyPlan(updatedPlan);
      return updatedPlan;
    });
    toggleItemLock('day', dayNumber);
  }, [toggleItemLock, persistWeeklyPlan]);

  const toggleMealLockInDay = useCallback((dayNumber: number, mealId: string) => {
    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        const updatedMeals = day.meals.map(meal => {
          if (meal.id !== mealId) return meal;
          return { ...meal, is_locked: !meal.is_locked };
        });
        return { ...day, meals: updatedMeals };
      });
      const updatedPlan: WeeklyDietPlan = { ...prev, days: updatedDays };
      persistWeeklyPlan(updatedPlan);
      return updatedPlan;
    });
    toggleItemLock('meal', mealId);
  }, [toggleItemLock, persistWeeklyPlan]);

  const toggleItemLockInDay = useCallback((dayNumber: number, itemId: string) => {
    setWeeklyDietPlan(prev => {
      if (!prev) return prev;
      const updatedDays = prev.days.map(day => {
        if (day.day_number !== dayNumber) return day;
        const updatedMeals = day.meals.map(meal => {
          const updatedItems = meal.items.map(item => {
            if (item.id !== itemId) return item;
            return { ...item, is_locked: !item.is_locked };
          });
          return { ...meal, items: updatedItems };
        });
        return { ...day, meals: updatedMeals };
      });
      const updatedPlan: WeeklyDietPlan = { ...prev, days: updatedDays };
      persistWeeklyPlan(updatedPlan);
      return updatedPlan;
    });
    toggleItemLock('food', itemId);
  }, [toggleItemLock, persistWeeklyPlan]);

  const copyDayPlan = useCallback((sourceDayNumber: number, targetDayNumber: number): boolean => {
    if (!weeklyDietPlan || !patient?.id) return false;
    const updated = copyDayInWeeklyPlan(
      sourceDayNumber,
      targetDayNumber,
      weeklyDietPlan,
      patient,
      allFoods,
      trafficLight
    );
    const safetyEval = evaluateWeeklyPlanClinicalSafety(patient, updated, allFoods, p2AnalysisResult?.p3PlanningContext);
    updated.overall_safety_status = safetyEval.overall_decision;
    updated.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;
    setWeeklyDietPlan(updated);
    if (targetDayNumber === 1 && updated.days && updated.days[0]) {
      setDietChart(updated.days[0].meals);
    }
    persistWeeklyPlan(updated);
    return true;
  }, [weeklyDietPlan, patient, allFoods, trafficLight, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan]);

  const activeRecipeVisitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
  const recipeStorageKey = `shuddho_r8_recipes_${patient.id}_${activeRecipeVisitId}`;

  const [r8RecipeDrafts, setR8RecipeDrafts] = useState<Record<string, R8Recipe>>({});

  useEffect(() => {
    const stored = safeStorage.getItem<Record<string, R8Recipe>>(recipeStorageKey);
    setR8RecipeDrafts(stored || {});
  }, [recipeStorageKey]);

  const saveR8RecipeDraft = useCallback((recipe: R8Recipe) => {
    setR8RecipeDrafts(prev => {
      const next = { ...prev, [recipe.recipe_id]: recipe };
      safeStorage.setItem(recipeStorageKey, next);
      return next;
    });
  }, [recipeStorageKey]);

  const includeRecipeInDietPlan = useCallback((
    dayNumber: number,
    mealId: string,
    recipe: R8Recipe,
    prescribedServings: number = 1
  ): { ok: boolean; error?: string } => {
    if (!patient || !patient.id) {
      return { ok: false, error: 'No active patient selected.' };
    }
    if (!weeklyDietPlan || weeklyDietPlan.patient_id !== patient.id) {
      return { ok: false, error: 'No active weekly diet plan for this patient.' };
    }
    const targetDay = weeklyDietPlan.days.find(d => d.day_number === dayNumber);
    const targetMeal = targetDay?.meals.find(m => m.id === mealId);
    if (!targetDay || !targetMeal) {
      return { ok: false, error: `Target Day ${dayNumber} / Meal "${mealId}" not found in Diet Plan.` };
    }
    if (typeof prescribedServings !== 'number' || !Number.isFinite(prescribedServings) || prescribedServings <= 0 || prescribedServings > 12) {
      return { ok: false, error: `Invalid prescribed servings (${prescribedServings}); must be finite and > 0.` };
    }

    const analysis = computeRecipeAnalysis(recipe, {
      foods: allFoods,
      patient,
      r5NutritionContract,
      trafficLight,
    });
    if (!analysis.safety.is_safe_for_patient) {
      return {
        ok: false,
        error: analysis.safety.hard_contraindications_en.join('; ') || 'Recipe is unsafe for this patient.',
      };
    }

    const mult = prescribedServings;
    const kcal = Math.round((analysis.nutrients['energy']?.per_serving ?? 0) * mult);
    const protein_g = Math.round((analysis.nutrients['protein']?.per_serving ?? 0) * mult * 10) / 10;
    const carbs_g = Math.round((analysis.nutrients['available_carbohydrate']?.per_serving ?? 0) * mult * 10) / 10;
    const fat_g = Math.round((analysis.nutrients['total_fat']?.per_serving ?? 0) * mult * 10) / 10;
    const fiber_g = Math.round((analysis.nutrients['dietary_fiber']?.per_serving ?? 0) * mult * 10) / 10;
    const rawTotalG = Math.round((analysis.total_raw_ingredient_g / Math.max(1, recipe.servings)) * mult);
    const cookedG = Math.round(analysis.per_serving_weight_g * mult);

    const newItemId = `rec_item_${recipe.recipe_id}_${Date.now()}`;
    const recipeMealItem: DietChartMealItem = {
      id: newItemId,
      // Checkpoint H1: Preserve canonical recipe identity (NEVER use recipe.ingredients[0]?.food_id)
      food_id: recipe.recipe_id,
      food_name_bn: `${recipe.name_bn} (রেসিপি)`,
      food_name_en: `${recipe.name_en} (Recipe)`,
      category: 'vegetables_leafy' as any,
      raw_weight_g: rawTotalG,
      cooked_weight_g: cookedG,
      cooked_display_bn: `${recipe.household_serving_bn} (${mult}x)`,
      cooked_display_en: `${recipe.household_serving_en} (${mult}x)`,
      kcal,
      protein_g,
      carbs_g,
      fat_g,
      fiber_g,
      prep_note_bn: recipe.guidance_bn,
      prep_note_en: recipe.guidance_en,
      alternatives: [],
      traffic_status: analysis.safety.traffic_status,
      is_recipe_item: true,
      recipe_reference: {
        recipe_id: recipe.recipe_id,
        version: recipe.version,
        name_en: recipe.name_en,
        name_bn: recipe.name_bn,
        recipe_servings_base: Math.max(1, recipe.servings),
        prescribed_servings: mult,
        preparation_method: recipe.preparation_method,
        cooked_yield_g: recipe.final_cooked_yield_g > 0 ? recipe.final_cooked_yield_g : null,
        is_nutrition_incomplete: analysis.is_nutrition_incomplete,
        ingredients_snapshot: recipe.ingredients.map(i => ({ food_id: i.food_id, raw_weight_g: i.raw_weight_g })),
      },
    };

    // Checkpoint H4: Evaluate FULL daily plan (existing meals + new recipe item at prescribed_servings) BEFORE inclusion
    const proposedDailyItems = [
      ...targetDay.meals.flatMap(m =>
        m.items.map(it => ({
          item_id: it.id,
          meal_id: m.id,
          food_id: it.food_id,
          raw_weight_g: it.raw_weight_g,
          is_recipe_item: it.is_recipe_item,
          recipe_reference: it.recipe_reference,
        }))
      ),
      {
        item_id: recipeMealItem.id,
        meal_id: mealId,
        food_id: recipeMealItem.food_id,
        raw_weight_g: recipeMealItem.raw_weight_g,
        is_recipe_item: true,
        recipe_reference: recipeMealItem.recipe_reference,
      },
    ];
    const dailyEval = evaluateDailyPlanConstraints({
      daily_items: proposedDailyItems,
      patient,
      r5_nutrition_contract: r5NutritionContract,
      foodPool: allFoods,
    });
    if (dailyEval.hard_limit_violations_en.length > 0) {
      return {
        ok: false,
        error: `Including recipe violates patient daily nutrient constraints: ${dailyEval.hard_limit_violations_en.join(' ')}`,
      };
    }

    saveR8RecipeDraft(recipe);

    const updatedDays = weeklyDietPlan.days.map(day => {
      if (day.day_number !== dayNumber) return day;
      const updatedMeals = day.meals.map(meal => {
        if (meal.id !== mealId) return meal;
        const updatedItems = [...meal.items, recipeMealItem];
        return {
          ...meal,
          items: updatedItems,
          ...calculateMealTotals(updatedItems, allFoods),
        };
      });
      return recalculateDayPlanSummary({ ...day, meals: updatedMeals }, patient, weeklyDietPlan.target_macros);
    });
    const updatedPlan: WeeklyDietPlan = {
      ...weeklyDietPlan,
      days: updatedDays,
      updated_at: new Date().toISOString(),
    };
    const safetyEval = evaluateWeeklyPlanClinicalSafety(
      patient,
      updatedPlan,
      allFoods,
      p2AnalysisResult?.p3PlanningContext,
      r5NutritionContract
    );
    updatedPlan.overall_safety_status = safetyEval.overall_decision;
    updatedPlan.unresolved_hard_stops = safetyEval.unresolved_hard_stops.length > 0 ? safetyEval.unresolved_hard_stops : undefined;
    const invalidated = invalidateWeeklyPlanApproval(updatedPlan, `Recipe "${recipe.name_en}" included in plan`);
    setWeeklyDietPlan(invalidated);
    if (dayNumber === 1 && updatedDays[0]) {
      setDietChart(updatedDays[0].meals);
    }
    persistWeeklyPlan(invalidated);

    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: true,
      manual_edits_preserved: true,
    }));

    return { ok: true };
  }, [patient, weeklyDietPlan, allFoods, r5NutritionContract, trafficLight, saveR8RecipeDraft, p2AnalysisResult?.p3PlanningContext, persistWeeklyPlan, recalculateDayPlanSummary]);

  const approveWeeklyPlan = useCallback((clinicianId: string, notes?: string): boolean => {
    // Step A — Clinical Governance & Identity Verification
    // 1. Patient & Visit Identity
    if (!patient || !patient.id) {
      const err = 'No active patient selected.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id;
    if (!activeVisitId) {
      const err = 'No active clinical visit selected.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    if (!weeklyDietPlan || weeklyDietPlan.patient_id !== patient.id) {
      const err = 'Weekly diet plan does not belong to active patient.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    if (hasUnresolvedRecipeRecoveryState(safeStorage, patient.id, activeVisitId) || recipeRecoveryRequired) {
      const err = 'Unresolved recipe/diet persistence recovery state detected; clinician recovery verification required before plan approval.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      setRecipeRecoveryRequired(true);
      return false;
    }

    // 2. Clinician Authorization
    if (!validateClinicianCredentials(clinicianId)) {
      const err = 'Invalid licensed clinician credentials. Sign-off requires an authorized clinician with valid license/credentials.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    if (currentClinician && currentClinician.role === 'ASSISTANT_DIETITIAN') {
      const err = 'Approval blocked: Assistant Dietitians are not authorized to approve clinical nutrition plans (Requires Treating Nutritionist or Clinical Director).';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    // 3. P2 Clinical Governance Prerequisite
    if (!p2AnalysisResult || !p2AnalysisResult.report || !p2AnalysisResult.report.isApproved || p2AnalysisResult.analysisInvalidatedAt || p2AnalysisResult.report.analysisInvalidatedAt) {
      const err = 'Cannot approve 7-day diet prescription without an approved Phase 2 Clinical Assessment.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    if (p2AnalysisResult.patientId && p2AnalysisResult.patientId !== patient.id) {
      const err = 'P2 Clinical Assessment does not match active patient.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    if (p2AnalysisResult.visitId && p2AnalysisResult.visitId !== activeVisitId) {
      const err = 'P2 Clinical Assessment visit does not match active clinical visit.';
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    // Step B — Comprehensive 7-Day Clinical Safety Revalidation (including R8 nutrient constraints)
    const safetyEval = evaluateWeeklyPlanClinicalSafety(
      patient,
      weeklyDietPlan,
      allFoods,
      p2AnalysisResult?.p3PlanningContext,
      r5NutritionContract
    );

    if (!safetyEval.is_eligible_for_approval || safetyEval.overall_decision === 'HARD_STOP') {
      const reason = safetyEval.unresolved_hard_stops.length > 0 
        ? safetyEval.unresolved_hard_stops.join('; ')
        : 'Clinical safety contraindications detected across weekly plan.';
      const err = `Clinical safety validation failed: ${reason}`;
      console.warn(`[Weekly Diet Plan Approval Blocked] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    // Step C — Persist-First Sequence (E09 scoped workspace persistence)
    const targetVisitId = weeklyDietPlan.visit_id || activeVisitId;
    const activeMode = (weeklyDietPlan.authoring_mode || dietAuthoringMode || 'automatic') as ClinicalAuthoringMode;
    const container = getActiveWorkspaceContainer(weeklyDietPlan.patient_id, targetVisitId, weeklyDietPlan);
    const previousPlanVersion = weeklyDietPlan.version;
    const nextApprovedVersion = weeklyDietPlan.status === 'approved' ? weeklyDietPlan.version : weeklyDietPlan.version + 1;
    const r7ForApproval = evaluateR7LaboratoryIntelligence({
      patient,
      visitId: targetVisitId,
    });

    const resolvedPlanIdForScope = container.workspaces[activeMode]?.prescription_id || weeklyDietPlan.plan_id;
    const planWithAuthorizedAlts: WeeklyDietPlan = {
      ...weeklyDietPlan,
      plan_id: resolvedPlanIdForScope,
      days: weeklyDietPlan.days.map(day =>
        authorizeDayAlternativesWithScope({
          day,
          planId: resolvedPlanIdForScope,
          nextPlanVersion: nextApprovedVersion,
          patient,
          visitId: targetVisitId,
          trafficLight,
          r5NutritionContract,
          r7LabSummary: r7ForApproval,
          foodPool: allFoods,
        })
      ),
    };

    const approvedPlan = approveWeeklyDietPlan(planWithAuthorizedAlts, clinicianId, notes);

    // Reconcile approved recipes bound to the same plan & unchanged diet signature (version bump e.g. v2 -> v3)
    const reconciledRecipes = reconcileApprovedRecipesOnPlanApproval({
      records: allRecipeHistory,
      patientId: patient.id,
      visitId: targetVisitId,
      previousPlanVersion,
      approvedPlan,
      patient,
      flexiblePrescription: flexibleRxMap[`${patient.id}__${targetVisitId}__${approvedPlan.workspace_id || getWorkspaceIdForMode(patient.id, targetVisitId, activeMode)}`] || null,
      r5Contract: r5NutritionContract,
      r7LabSummary: r7ForApproval,
      trafficLight,
      foodPool: allFoods,
    });

    // 1 & 2. Durable workspace persistence + read-back verification
    const wsSave = saveWorkspaceRecordDurably(
      container,
      activeMode,
      approvedPlan,
      {
        selectForPrescription: true,
        isDirty: false
      },
      safeStorage
    );
    if (!wsSave.success || !wsSave.record) {
      const err = wsSave.error || 'Storage failure: Failed to persist approved prescription workspace.';
      console.error(`[Weekly Diet Plan Approval Persistence Error] ${err}`);
      setWeeklyPlanApprovalError(err);
      return false;
    }

    const persistedApprovedPlan = wsSave.record.plan;

    // 2b. Persist rebound/staled recipe history atomically with rollback if history write/verify fails
    if (reconciledRecipes.reboundCount > 0 || reconciledRecipes.staledCount > 0) {
      const histSaved = safeStorage.setItem(RECIPE_HISTORY_STORAGE_KEY, reconciledRecipes.updatedRecords);
      const histReadBack = histSaved ? safeStorage.getItem<R9PatientRecipeRecord[]>(RECIPE_HISTORY_STORAGE_KEY) : null;
      if (!histSaved || !Array.isArray(histReadBack) || histReadBack.length !== reconciledRecipes.updatedRecords.length) {
        const rbRes = saveWorkspaceRecordDurably(wsSave.container, activeMode, weeklyDietPlan, {}, safeStorage);
        if (!rbRes.success) {
          safeStorage.setItem(getRecipeRecoveryFlagKey(patient.id, targetVisitId), {
            recovery_required: true,
            reason: 'Failed to persist reconciled recipe history and failed to roll back approved plan.',
            detected_at: new Date().toISOString(),
          });
          setRecipeRecoveryRequired(true);
        }
        const err = 'Atomic persistence failed while updating Patient Recipe History on plan approval; plan approval rolled back.';
        console.error(`[Weekly Diet Plan Approval Persistence Error] ${err}`);
        setWeeklyPlanApprovalError(err);
        return false;
      }
      setAllRecipeHistory(reconciledRecipes.updatedRecords);
    }

    visitWorkspaceRef.current = wsSave.container;
    setVisitPrescriptionWorkspace(wsSave.container);

    // 3. Update saved_patients record in storage
    const currentSaved = safeStorage.getItem<PatientRecord[]>('shuddho_saved_patients') || savedPatients;
    const existingPatientRecord = currentSaved.find(p => p.patient.id === patient.id);
    if (existingPatientRecord) {
      const updatedRecord: PatientRecord = {
        ...existingPatientRecord,
        patient: {
          ...existingPatientRecord.patient,
          is_diet_plan_dirty: false,
        },
        weekly_diet_plan: {
          ...persistedApprovedPlan,
          days: persistedApprovedPlan.days.map(d => ({
            ...d,
            meals: d.meals.map(m => ({
              ...m,
              items: m.items.map(it => ({ ...it, alternatives: [] }))
            }))
          }))
        },
        updated_at: persistedApprovedPlan.updated_at
      };
      const tx = savePatientTransaction({
        currentRecord: updatedRecord,
        storageEngine: safeStorage,
        action: { type: 'SAVE_RECORD' },
        savedPatientsList: currentSaved
      });
      if (tx.success) {
        setSavedPatients(tx.committedPatientsList);
      }
    }

    // 4. ONLY commit in-memory React state after verified persistence
    setWeeklyDietPlan(persistedApprovedPlan);
    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: false,
    }));
    setWeeklyPlanApprovalError(null);

    // 5. Emit authoritative clinical audit event
    try {
      getPracticeRepository().logAuditEvent({
        event_type: 'PLAN_APPROVED',
        entity_type: 'approval_record',
        entity_id: approvedPlan.plan_id,
        patient_id: patient.id,
        clinician_name: clinicianId,
        payload_after: {
          version: approvedPlan.version,
          clinician_name: clinicianId,
          notes
        }
      }).catch(e => console.warn('Could not record approval audit event:', e));
    } catch (e) {
      console.warn('Audit trail emission error:', e);
    }

    return true;
  }, [patient, currentVisit, weeklyDietPlan, p2AnalysisResult, allFoods, foodMap, savedPatients, currentClinician, trafficLight, r5NutritionContract, allRecipeHistory, flexibleRxMap, recipeRecoveryRequired]);

  // -------------------------------------------------------------------
  // R4 Protocol Studio Orchestration & Non-Destructive Section Workspaces (E09)
  // -------------------------------------------------------------------

  const generateR4Draft = useCallback(async (): Promise<R4ProtocolStudioData> => {
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const iciReview=p2AnalysisResult&&p2AnalysisResult.patientId===patient.id&&p2AnalysisResult.visitId===visitId?p2AnalysisResult.p3PlanningContext?.iciDraftReview:undefined;
    const safeICIReview=iciReview&&p2AnalysisResult?.analysisInvalidatedAt?{...iciReview,blocked:true,foodPriority:'none' as const,blockingReasons:['Clinical assessment invalidated; re-run and review before protocol generation.']}:iciReview;
    const recordedResponse=p2AnalysisResult?.patientId===patient.id&&p2AnalysisResult.visitId===visitId?p2AnalysisResult.iciResponseReview:undefined;
    const liveResponse=buildICIResponseReview(safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id)),patient.id,visitId,getDhakaTodayDateString());
    const response=(liveResponse.status==='available'||recordedResponse?.status==='available')&&responseSignature(liveResponse)!==responseSignature(recordedResponse)?{...liveResponse,status:'invalid' as const,reviewReasons:[...liveResponse.reviewReasons,'Re-run current integrated assessment before using updated response context.']}:liveResponse;
    const draft = generateAutomaticProtocolDraft({...patient,current_visit_id:visitId}, currentClinician || undefined, undefined, safeICIReview,response,weeklyDietPlan);
    setR4Protocol(draft);
    const ws = loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, draft, safeStorage);
    // Persist each automatic section into section workspaces without erasing manual/hybrid backups
    let updatedWs = ws;
    for (const sec of ['lifestyle', 'exercise', 'sleep', 'hydration', 'supplements', 'stress_management', 'chrononutrition'] as ProtocolSectionId[]) {
      updatedWs.active_modes[sec] = 'automatic';
      updatedWs = saveSectionWorkspaceEntry(updatedWs, sec, 'automatic', extractSectionData(draft, sec), 'saved_draft', safeStorage).container;
    }
    r4SectionWorkspacesRef.current = updatedWs;
    setR4SectionWorkspaces(updatedWs);
    setIsR4ProtocolDirty(true);
    try {
      await getPracticeRepository().saveLifestylePlan(draft);
      setIsR4ProtocolDirty(false);
    } catch (e) {
      console.warn('Failed to auto-save R4 draft:', e);
    }
    return draft;
  }, [patient, currentVisit, currentClinician, p2AnalysisResult,weeklyDietPlan]);

  const createManualR4Protocol = useCallback(async (): Promise<R4ProtocolStudioData> => {
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    // Non-destructively archive existing automatic protocol sections BEFORE switching all sections to blank manual
    if (r4Protocol) {
      let ws = r4SectionWorkspacesRef.current || loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, r4Protocol, safeStorage);
      for (const sec of ['lifestyle', 'exercise', 'sleep', 'hydration', 'supplements', 'stress_management', 'chrononutrition'] as ProtocolSectionId[]) {
        const mode = ws.active_modes[sec] || 'automatic';
        ws = saveSectionWorkspaceEntry(ws, sec, mode, extractSectionData(r4Protocol, sec), r4Protocol.is_approved ? 'approved' : 'saved_draft', safeStorage).container;
      }
      r4SectionWorkspacesRef.current = ws;
    }
    const template = createManualProtocolTemplate(patient, currentClinician || undefined);
    let nextWs = r4SectionWorkspacesRef.current || loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, template, safeStorage);
    for (const sec of ['lifestyle', 'exercise', 'sleep', 'hydration', 'supplements', 'stress_management', 'chrononutrition'] as ProtocolSectionId[]) {
      nextWs.active_modes[sec] = 'manual_assisted';
      nextWs = saveSectionWorkspaceEntry(nextWs, sec, 'manual_assisted', extractSectionData(template, sec), 'saved_draft', safeStorage).container;
    }
    r4SectionWorkspacesRef.current = nextWs;
    setR4SectionWorkspaces(nextWs);
    setR4Protocol(template);
    setIsR4ProtocolDirty(true);
    try {
      await getPracticeRepository().saveLifestylePlan(template);
    } catch {}
    return template;
  }, [patient, currentVisit, currentClinician, r4Protocol]);

  const switchR4SectionAuthoringMode = useCallback((
    sectionId: ProtocolSectionId,
    targetMode: ClinicalAuthoringMode,
    initializeBlankIfMissing: boolean = false
  ): boolean => {
    if (!r4Protocol || !patient?.id) return false;
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const ws = r4SectionWorkspacesRef.current || loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, r4Protocol, safeStorage);
    const res = switchProtocolSectionAuthoringMode(
      ws,
      r4Protocol,
      sectionId,
      targetMode,
      { initializeBlankIfMissing },
      safeStorage
    );
    if (!res.success) return false;
    r4SectionWorkspacesRef.current = res.container;
    setR4SectionWorkspaces(res.container);
    const safeUpdated = recalculateProtocolSafety(res.updatedProtocol, patient);
    setR4Protocol(safeUpdated);
    setIsR4ProtocolDirty(true);
    getPracticeRepository().saveLifestylePlan(safeUpdated).catch(() => {});
    return true;
  }, [r4Protocol, patient, currentVisit]);

  const initBlankManualR4Section = useCallback((sectionId: ProtocolSectionId) => {
    switchR4SectionAuthoringMode(sectionId, 'manual_assisted', true);
  }, [switchR4SectionAuthoringMode]);

  const markR4ReviewedNotIndicated = useCallback(async (sections?: string[]): Promise<R4ProtocolStudioData | null> => {
    if (!r4Protocol) return null;
    const updated = markProtocolReviewedNotIndicated(r4Protocol, currentClinician?.name, sections);
    setR4Protocol(updated);
    setIsR4ProtocolDirty(false);
    try {
      await getPracticeRepository().saveLifestylePlan(updated);
    } catch {}
    return updated;
  }, [r4Protocol, currentClinician?.name]);

  const updateR4Protocol = useCallback((updated: R4ProtocolStudioData) => {
    let draft = { ...updated };
    // If editing a previously approved protocol: preserve previous version, clear approval metadata, create new draft revision
    if (r4Protocol?.is_approved) {
      draft = {
        ...draft,
        is_approved: false,
        status: 'draft',
        approved_by: undefined,
        approved_at: undefined,
        approval_notes: undefined,
        previous_approved_version: r4Protocol.version,
        updated_at: new Date().toISOString()
      };
      if (typeof window !== 'undefined') {
        try {
          const archiveKey = `shuddho_lifestyle_archive_${r4Protocol.patient_id}_v${r4Protocol.version}`;
          localStorage.setItem(archiveKey, JSON.stringify(r4Protocol));
        } catch {
          // Ignore quota error
        }
      }
    }
    const safeDraft = recalculateProtocolSafety(draft, patient);
    setR4Protocol(safeDraft);
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    if (patient?.id) {
      let ws = r4SectionWorkspacesRef.current || loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, safeDraft, safeStorage);
      for (const sec of ['lifestyle', 'exercise', 'sleep', 'hydration', 'supplements', 'stress_management', 'chrononutrition'] as ProtocolSectionId[]) {
        const mode = safeDraft.section_authoring_modes?.[sec] || ws.active_modes[sec] || 'automatic';
        ws = saveSectionWorkspaceEntry(ws, sec, mode, extractSectionData(safeDraft, sec), 'saved_draft', safeStorage).container;
      }
      r4SectionWorkspacesRef.current = ws;
      setR4SectionWorkspaces(ws);
    }
    setIsR4ProtocolDirty(true);
  }, [r4Protocol, patient, currentVisit]);

  const saveR4Protocol = useCallback(async (): Promise<R4ProtocolStudioData | null> => {
    if (!r4Protocol) return null;
    const saved = await getPracticeRepository().saveLifestylePlan(r4Protocol);
    setR4Protocol(saved);
    setIsR4ProtocolDirty(false);
    return saved;
  }, [r4Protocol]);

  const approveR4Protocol = useCallback(async (notes?: string): Promise<R4ProtocolStudioData | null> => {
    if (!r4Protocol) return null;
    const isConfigured = isSupabaseConfigured();

    if (isConfigured && !currentClinician) {
      throw new Error('Authentication required: Formal cloud protocol approval requires an active authenticated clinician session.');
    }

    const activeClinician: ClinicianAuthProfile = currentClinician || {
      id: 'demo-clinician-simulation',
      auth_user_id: 'auth-demo-unverified',
      organization_id: 'org-demo-simulation',
      email: 'demo@shuddho.local',
      name: 'Demo Clinician (Local Simulation — Non-Authoritative)',
      role: 'CLINICAL_DIRECTOR',
      license_number: 'DEMO-SIMULATION-UNVERIFIED',
      is_active: true
    };

    const approved = await getPracticeRepository().approveLifestylePlan(r4Protocol, activeClinician, notes);
    setR4Protocol(approved);
    setIsR4ProtocolDirty(false);
    return approved;
  }, [r4Protocol, currentClinician]);

  // Phase R5: Systems Intelligence Actions
  const updateR5Pathways = useCallback((selectedIds: ExpandedClinicalPathwayId[], isExplicitlyNoPathways: boolean) => {
    const newState = evaluatePathwaySelectionState(selectedIds, isExplicitlyNoPathways);
    setR5Pathways(newState);
    const legacyPathways = isExplicitlyNoPathways || selectedIds.length === 0
      ? []
      : mapExpandedPathwaysToLegacy(selectedIds);
    setPatient(prev => {
      return {
        ...prev,
        clinical_pathways: legacyPathways,
        // P0-001: Preserve confirmed conditions exactly as entered.
        // Never auto-inject unconfirmed disease diagnoses from broad pathway selections!
        selected_conditions: prev.selected_conditions || [],
        r5_pathways: newState,
        assessment_last_updated_at: new Date().toISOString()
      };
    });
  }, []);

  const updateR5Medications = useCallback((meds: R5MedicationRecord[]) => {
    const normalized = meds.map(normalizeMedicationRecord);
    setR5Medications(normalized);
    const legacyRecords = normalized.map(canonicalToLegacyMedication);

    const activeNames = Array.from(new Set(
      normalized
        .filter(m => (m.status || 'active') === 'active')
        .map(m => m.brand_name || m.generic_name || (m as any).medication_name || '')
        .filter(Boolean)
    ));

    setPatient(prev => {
      const verifiedNoMeds = Boolean(prev.medication_reconciliation?.verified_no_medications && normalized.length === 0);
      const reconEval = evaluateMedicationReconciliationStatus(normalized, verifiedNoMeds);

      return {
        ...prev,
        medication_records: legacyRecords,
        active_medications: activeNames,
        medication_reconciliation_status: reconEval.status,
        medication_reconciliation: {
          status: reconEval.status,
          reconciled_records: legacyRecords,
          verified_no_medications: verifiedNoMeds,
          reconciled_by: currentClinician?.name || prev.medication_reconciliation?.reconciled_by || undefined,
          reconciled_at: reconEval.status === 'fully_reconciled' ? new Date().toISOString() : prev.medication_reconciliation?.reconciled_at,
          missing_elements: reconEval.missing_elements
        },
        assessment_last_updated_at: new Date().toISOString()
      };
    });

    // E01: Mark all clinical diet workspaces stale when active medications or insulin regimens change
    if (patient?.id) {
      const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
      const container = getActiveWorkspaceContainer(patient.id, targetVisitId, weeklyDietPlan);
      const staledWs = markAllWorkspacesStaleOnClinicalChange(
        container,
        'Medication or insulin regimen updated — review coordinated meal times & CHO targets.',
        safeStorage
      );
      visitWorkspaceRef.current = staledWs;
      setVisitPrescriptionWorkspace(staledWs);
      const activeRec = staledWs.workspaces[staledWs.active_authoring_mode];
      if (activeRec?.plan) {
        setWeeklyDietPlan(activeRec.plan);
      }
    }

    // Invalidate previously approved R4 protocol if medications change (P1-007: preserve history & clear stale sign-off)
    setR4Protocol(prevProto => {
      if (prevProto && (prevProto.is_approved || prevProto.status === 'active')) {
        return {
          ...prevProto,
          is_approved: false,
          status: 'draft',
          approved_by: undefined,
          approved_at: undefined,
          invalidated_at: new Date().toISOString(),
          previous_approved_version: prevProto.version,
          approval_notes: (prevProto.approval_notes ? prevProto.approval_notes + ' | ' : '') + 'Invalidated due to medication list modification; requires clinician re-approval.',
          approval_metadata: undefined
        } as R4ProtocolStudioData;
      }
      return prevProto;
    });
  }, [currentClinician, patient?.id, patient?.current_visit_id, currentVisit, weeklyDietPlan, getActiveWorkspaceContainer]);

  const syncR5ToR4Protocol = useCallback(() => {
    const pop = deriveR5PopulationProfile(patient);
    const targetVisitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const storageKey = `shuddho_assessment_${patient.id}_${targetVisitId}`;
    const persistedAssessment = safeStorage.getItem<any>(storageKey);
    const assessmentAnswers = persistedAssessment?.answers || (patient as any)?.assessment_answers || {};
    const labEntries = persistedAssessment?.labEntries || patient.labs || {};
    const ffqHabits = persistedAssessment?.ffqHabits;

    const r7LabSummary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId: targetVisitId,
      structuredEntries: persistedAssessment?.labEntries
    });
    const matrixInput = adaptAssessmentEvidenceToMatrixInput(
      patient,
      assessmentAnswers,
      labEntries,
      ffqHabits,
      r5Pathways.selected_pathways,
      r5Medications
    );
    (matrixInput as any).r7_lab_summary = r7LabSummary;
    const matrix = evaluateFunctionalMatrix(matrixInput);
    const graph = buildSystemsNetworkGraph(matrix, r5Pathways.selected_pathways, r5Medications, r7LabSummary);
    const conflicts = resolveMultimorbidityConflicts({
      pathway_ids: r5Pathways.selected_pathways,
      medications: r5Medications,
      lab_markers: {
        ...(patient.labs as Record<string, any> || {}),
        reported_egfr:
          r7LabSummary.observations.reported_egfr?.normalized_value ??
          (patient.labs as any)?.reported_egfr ??
          (patient.labs as any)?.egfr,
        potassium:
          r7LabSummary.observations.potassium?.normalized_value ??
          (patient.labs as any)?.potassium ??
          (patient.labs as any)?.serum_potassium
      },
      has_fluid_restriction: Boolean(patient.fluid_prescription?.total_fluid_limit_ml || patient.clinical_safety?.fluid_restriction?.limit_ml),
      is_on_dialysis: Boolean((patient as any).is_on_dialysis),
      condition_ids: patient.selected_conditions
    });
    const insulin = analyzeInsulinRegimen(r5Medications);
    const dni = evaluateMedicationNutritionInteractions(r5Medications, patient, { labSummary: r7LabSummary });

    const payload: R5ClinicalContextPayload & { r7_lab_summary?: any } = {
      population: pop,
      pathways: r5Pathways,
      functional_findings: Object.values(matrix.domains).flat(),
      medications: r5Medications,
      insulin_context: insulin.regimen_context,
      dni_findings: dni,
      multimorbidity_resolutions: conflicts,
      systems_graph: graph,
      r7_lab_summary: r7LabSummary,
      stale_r4_sections: [],
      generated_at: new Date().toISOString()
    };

    const res = adaptR5ContextToR4(payload, r4Protocol || undefined);
    if (r4Protocol) {
      // Merge & deduplicate supplements across repeated R5->R4 sync calls
      const existingSupps = r4Protocol.supplements || [];
      const mergedSupps = [...existingSupps];
      for (const incoming of (res.updated_draft.supplements || [])) {
        const alreadyPresent = mergedSupps.some(
          s =>
            s.id === incoming.id ||
            ((s.generic_nutrient || '').trim().toLowerCase() === (incoming.generic_nutrient || '').trim().toLowerCase() &&
              (s.chemical_form || '').trim().toLowerCase() === (incoming.chemical_form || '').trim().toLowerCase())
        );
        if (!alreadyPresent) {
          mergedSupps.push(incoming);
        }
      }
      updateR4Protocol({
        ...r4Protocol,
        ...res.updated_draft,
        supplements: mergedSupps,
        status: r4Protocol.is_approved ? 'active' : 'draft'
      });
    }
  }, [patient, currentVisit, r5Pathways, r5Medications, r4Protocol, updateR4Protocol]);

  // Rehydrate or lazily initialize R4 protocol & independent per-section workspaces on patient/visit changes
  useEffect(() => {
    let isCancelled = false;
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || 'default_visit';
    const historicalResponse=buildICIResponseReview(safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id)),patient.id,visitId,getDhakaTodayDateString());
    async function loadProtocol() {
      try {
        const repo = getPracticeRepository();
        const existing = await repo.getLifestylePlan(patient.id, patient.current_visit_id);
        if (!isCancelled) {
          const proto = existing || generateAutomaticProtocolDraft({...patient,current_visit_id:visitId}, currentClinician || undefined, undefined, undefined, historicalResponse);
          setR4Protocol(proto);
          const ws = loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, proto, safeStorage);
          r4SectionWorkspacesRef.current = ws;
          setR4SectionWorkspaces(ws);
          setIsR4ProtocolDirty(false);
          if (!existing) {
            repo.saveLifestylePlan(proto).catch(() => {});
          }
        }
      } catch (err) {
        if (!isCancelled) {
          const autoDraft = generateAutomaticProtocolDraft({...patient,current_visit_id:visitId}, currentClinician || undefined, undefined, undefined, historicalResponse);
          setR4Protocol(autoDraft);
          const ws = loadOrInitializeProtocolSectionWorkspaces(patient.id, visitId, autoDraft, safeStorage);
          r4SectionWorkspacesRef.current = ws;
          setR4SectionWorkspaces(ws);
          setIsR4ProtocolDirty(false);
        }
      }
    }
    loadProtocol();
    return () => { isCancelled = true; };
  }, [patient.id, patient.current_visit_id]);

  const updateMealItemRawGrams = useCallback((mealId: string, itemId: string, rawGrams: number) => {
    if (weeklyDietPlan) {
      updateDayMealItemRawGrams(activeDayNumber, mealId, itemId, rawGrams);
      return;
    }
    setDietChart(prev => prev.map(meal => {
      if (meal.id !== mealId) return meal;
      const updatedItems = meal.items.map(item => {
        if (item.id !== itemId) return item;
        const food = foodMap.get(item.food_id);
        const ratio = food?.raw_to_cooked_ratio || 1;
        const per100 = food ? food.per_100g : {
          kcal: (item.kcal / (item.raw_weight_g || 100)) * 100,
          protein_g: (item.protein_g / (item.raw_weight_g || 100)) * 100,
          carbs_g: (item.carbs_g / (item.raw_weight_g || 100)) * 100,
          fat_g: (item.fat_g / (item.raw_weight_g || 100)) * 100,
          fiber_g: (item.fiber_g / (item.raw_weight_g || 100)) * 100
        };
        const cookedG = Math.round(rawGrams * ratio);
        const display = food ? getCookedDisplay(food, rawGrams, cookedG) : { bn: `${cookedG} গ্রাম`, en: `${cookedG}g` };
        const mult = rawGrams / 100;
        return {
          ...item,
          raw_weight_g: rawGrams,
          cooked_weight_g: cookedG,
          cooked_display_bn: display.bn,
          cooked_display_en: display.en,
          kcal: Math.round((per100.kcal ?? 0) * mult),
          protein_g: Math.round((per100.protein_g ?? 0) * mult * 10) / 10,
          carbs_g: Math.round((per100.carbs_g ?? 0) * mult * 10) / 10,
          fat_g: Math.round((per100.fat_g ?? 0) * mult * 10) / 10,
          fiber_g: Math.round((per100.fiber_g ?? 0) * mult * 10) / 10
        };
      });

      const meal_calories = updatedItems.reduce((sum, i) => sum + i.kcal, 0);
      const meal_protein_g = Math.round(updatedItems.reduce((sum, i) => sum + i.protein_g, 0) * 10) / 10;
      const meal_carbs_g = Math.round(updatedItems.reduce((sum, i) => sum + i.carbs_g, 0) * 10) / 10;
      const meal_fat_g = Math.round(updatedItems.reduce((sum, i) => sum + i.fat_g, 0) * 10) / 10;

      return {
        ...meal,
        items: updatedItems,
        meal_calories,
        meal_protein_g,
        meal_carbs_g,
        meal_fat_g
      };
    }));
  }, [foodMap, weeklyDietPlan, activeDayNumber, updateDayMealItemRawGrams]);

  const activeR9VisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || 'default_visit';
  const activeR9WorkspaceId = weeklyDietPlan?.workspace_id || getWorkspaceIdForMode(patient?.id || 'default', activeR9VisitId, dietAuthoringMode);
  const legacyR9ConfigKey = `${patient?.id || 'default'}__${activeR9VisitId}`;
  const activeR9ConfigKey = `${patient?.id || 'default'}__${activeR9VisitId}__${activeR9WorkspaceId}`;
  const selectedClinicalWorkspaceMeta = useMemo(() => {
    const curWs = visitPrescriptionWorkspace || visitWorkspaceRef.current;
    const selMode = curWs?.selected_authoring_mode;
    if (selMode && curWs?.workspaces?.[selMode]) {
      const rec = curWs.workspaces[selMode]!;
      return {
        mode: selMode,
        workspaceId: rec.workspace_id,
        planId: rec.plan?.plan_id,
        deliveryMode: rec.delivery_mode,
        hasExplicitSelection: true,
      };
    }
    return {
      mode: dietAuthoringMode,
      workspaceId: activeR9WorkspaceId,
      planId: weeklyDietPlan?.plan_id,
      deliveryMode: dietDeliveryMode,
      hasExplicitSelection: false,
    };
  }, [visitPrescriptionWorkspace, activeR9WorkspaceId, dietAuthoringMode, weeklyDietPlan?.plan_id, dietDeliveryMode]);

  const selectedR9WorkspaceId = selectedClinicalWorkspaceMeta.workspaceId;
  const selectedR9ConfigKey = `${patient?.id || 'default'}__${activeR9VisitId}__${selectedR9WorkspaceId}`;

  const activeR9Config: R9PatientVisitConfig = useMemo(() => {
    const existing = r9ConfigsMap[activeR9ConfigKey];
    if (existing) return existing;
    const legacy = r9ConfigsMap[legacyR9ConfigKey];
    const curWs = visitWorkspaceRef.current;
    const wsCount = Object.keys(curWs?.workspaces || {}).length;
    const isLegacyOwner = Boolean(
      legacy &&
      (!legacy.workspace_id || legacy.workspace_id === activeR9WorkspaceId) &&
      (wsCount <= 1 || dietAuthoringMode === (curWs?.active_authoring_mode || 'automatic')) &&
      (!legacy.plan_id || !weeklyDietPlan?.plan_id || legacy.plan_id === weeklyDietPlan.plan_id)
    );
    if (isLegacyOwner && legacy) {
      return { ...legacy, workspace_id: activeR9WorkspaceId, authoring_mode: dietAuthoringMode };
    }
    return {
      patient_id: patient?.id || 'default',
      visit_id: activeR9VisitId,
      workspace_id: activeR9WorkspaceId,
      authoring_mode: dietAuthoringMode,
      plan_id: weeklyDietPlan?.plan_id,
      clinician_id: currentClinician?.name,
      config_version: 1,
      prescription_mode: 'structured',
      enable_r9_intelligence: false,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: true,
        flexible_food_selection_guide: false,
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
        recipe_and_prep_guide: false,
      },
      created_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
    };
  }, [r9ConfigsMap, activeR9ConfigKey, legacyR9ConfigKey, activeR9WorkspaceId, activeR9VisitId, dietAuthoringMode, patient?.id, weeklyDietPlan?.plan_id, currentClinician?.name]);

  const activeFlexibleRx = useMemo<R9FlexiblePrescriptionSnapshot | null>(() => {
    const scoped = flexibleRxMap[activeR9ConfigKey];
    if (scoped) return scoped;
    const legacy = flexibleRxMap[legacyR9ConfigKey];
    if (!legacy) return null;
    // Non-destructive legacy fallback: never duplicate one legacy Flexible Rx into multiple workspaces
    const curWs = visitWorkspaceRef.current;
    const wsCount = Object.keys(curWs?.workspaces || {}).length;
    const matchesPlan = Boolean(legacy.source_plan_id && weeklyDietPlan?.plan_id && legacy.source_plan_id === weeklyDietPlan.plan_id);
    const unambiguousSingleWs = !legacy.source_plan_id && wsCount <= 1 && dietAuthoringMode === 'automatic';
    if (matchesPlan || unambiguousSingleWs) {
      return { ...legacy, workspace_id: activeR9WorkspaceId, authoring_mode: dietAuthoringMode };
    }
    return null;
  }, [flexibleRxMap, activeR9ConfigKey, legacyR9ConfigKey, weeklyDietPlan?.plan_id, dietAuthoringMode, activeR9WorkspaceId]);

  const selectedClinicalR9Config: R9PatientVisitConfig = useMemo(() => {
    if (selectedR9ConfigKey === activeR9ConfigKey) return activeR9Config;
    const existing = r9ConfigsMap[selectedR9ConfigKey];
    if (existing) return existing;
    const legacy = r9ConfigsMap[legacyR9ConfigKey];
    const curWs = visitPrescriptionWorkspace || visitWorkspaceRef.current;
    const wsCount = Object.keys(curWs?.workspaces || {}).length;
    const isLegacyOwner = Boolean(
      legacy &&
      (!legacy.workspace_id || legacy.workspace_id === selectedR9WorkspaceId) &&
      (wsCount <= 1 || selectedClinicalWorkspaceMeta.mode === (curWs?.active_authoring_mode || 'automatic')) &&
      (!legacy.plan_id || !selectedClinicalWorkspaceMeta.planId || legacy.plan_id === selectedClinicalWorkspaceMeta.planId)
    );
    if (isLegacyOwner && legacy) {
      return { ...legacy, workspace_id: selectedR9WorkspaceId, authoring_mode: selectedClinicalWorkspaceMeta.mode };
    }
    // C03: Never fall back to an unrelated active workspace configuration.
    const defaultPrescriptionMode =
      selectedClinicalWorkspaceMeta.deliveryMode === 'hybrid'
        ? 'hybrid'
        : selectedClinicalWorkspaceMeta.deliveryMode === 'flexible'
        ? 'flexible'
        : 'structured';
    return {
      patient_id: patient?.id || 'default',
      visit_id: activeR9VisitId,
      workspace_id: selectedR9WorkspaceId,
      authoring_mode: selectedClinicalWorkspaceMeta.mode,
      plan_id: selectedClinicalWorkspaceMeta.planId,
      clinician_id: currentClinician?.name,
      config_version: 1,
      prescription_mode: defaultPrescriptionMode,
      enable_r9_intelligence: false,
      show_affordability_classification: false,
      use_regional_market_prices: false,
      enable_nutrient_cost_intelligence: false,
      enable_budget_optimization: false,
      enable_family_kitchen: false,
      generate_grocery_list: false,
      enable_meal_prep_planning: false,
      enable_what_if_simulator: false,
      include_affordability_in_patient_report: false,
      clinician_only_analysis_mode: false,
      selected_division: 'Dhaka',
      report_sections: {
        structured_diet_chart: defaultPrescriptionMode !== 'flexible',
        flexible_food_selection_guide: defaultPrescriptionMode !== 'structured',
        food_sensitivity_tolerance_guide: true,
        traffic_light_guide: true,
        food_exchange_guide: true,
        individual_portion_guide: true,
        affordability_labels: false,
        budget_guidance: false,
        family_kitchen_instructions: false,
        grocery_list: false,
        meal_preparation_instructions: false,
        recipe_and_prep_guide: false,
      },
      created_at: '2026-11-28T00:00:00Z',
      updated_at: '2026-11-28T00:00:00Z',
    };
  }, [selectedR9ConfigKey, activeR9ConfigKey, activeR9Config, r9ConfigsMap, legacyR9ConfigKey, visitPrescriptionWorkspace, selectedR9WorkspaceId, selectedClinicalWorkspaceMeta, patient?.id, activeR9VisitId, currentClinician?.name]);

  const selectedClinicalFlexibleRx = useMemo<R9FlexiblePrescriptionSnapshot | null>(() => {
    if (selectedR9ConfigKey === activeR9ConfigKey) return activeFlexibleRx;
    const scoped = flexibleRxMap[selectedR9ConfigKey];
    if (scoped) return scoped;
    const legacy = flexibleRxMap[legacyR9ConfigKey];
    if (!legacy) return null;
    const curWs = visitPrescriptionWorkspace || visitWorkspaceRef.current;
    const wsCount = Object.keys(curWs?.workspaces || {}).length;
    const matchesPlan = Boolean(legacy.source_plan_id && selectedClinicalWorkspaceMeta.planId && legacy.source_plan_id === selectedClinicalWorkspaceMeta.planId);
    const unambiguousSingleWs = !legacy.source_plan_id && wsCount <= 1 && selectedClinicalWorkspaceMeta.mode === 'automatic';
    if (matchesPlan || unambiguousSingleWs) {
      return { ...legacy, workspace_id: selectedR9WorkspaceId, authoring_mode: selectedClinicalWorkspaceMeta.mode };
    }
    return null;
  }, [selectedR9ConfigKey, activeR9ConfigKey, activeFlexibleRx, flexibleRxMap, legacyR9ConfigKey, visitPrescriptionWorkspace, selectedClinicalWorkspaceMeta, selectedR9WorkspaceId]);

  const invalidateFlexibleRx = useCallback((reason: string) => {
    const baseMap = safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') || flexibleRxMap;
    const cur = baseMap[activeR9ConfigKey];
    if (!cur || !cur.is_approved) return;
    const updated = {
      ...baseMap,
      [activeR9ConfigKey]: {
        ...cur,
        status: 'requires_review' as const,
        is_approved: false,
        invalidated_at: new Date().toISOString(),
        invalidation_reason: reason,
        updated_at: new Date().toISOString(),
      },
    };
    safeStorage.setItem('shuddho_flexible_rx', updated);
    setFlexibleRxMap(updated);
  }, [flexibleRxMap, activeR9ConfigKey]);

  const getStoredAssessmentLabsForVisit = useCallback(
    (patientId?: string, visitId?: string) => {
      if (!patientId) return undefined;
      const labAssessmentKey = `shuddho_assessment_${patientId}_${visitId || 'default_visit'}`;
      return safeStorage.getItem<any>(labAssessmentKey)?.labEntries;
    },
    []
  );

  const generateFlexibleRxDraft = useCallback((): R9FlexiblePrescriptionSnapshot | null => {
    if (!patient?.id) return null;
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const storedLabs = getStoredAssessmentLabsForVisit(patient.id, visitId);
    const r7Summary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId,
      structuredEntries: storedLabs,
    });
    const draft = buildFlexiblePrescriptionDraft({
      patient,
      visitId,
      mode: activeR9Config.prescription_mode,
      weeklyDietPlan,
      trafficLight,
      r5_contract: r5NutritionContract,
      r7_lab_summary: r7Summary,
      snapshot: r9PriceSnapshot,
      division: activeR9Config.selected_division,
      include_affordability_labels:
        activeR9Config.enable_r9_intelligence &&
        !activeR9Config.clinician_only_analysis_mode &&
        activeR9Config.include_affordability_in_patient_report &&
        activeR9Config.report_sections.affordability_labels,
      existingVersion: activeFlexibleRx?.version || 0,
      foodPool: allFoods,
    });
    const scopedDraft: R9FlexiblePrescriptionSnapshot = {
      ...draft,
      workspace_id: activeR9WorkspaceId,
      authoring_mode: dietAuthoringMode
    };
    const baseMap = safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') || flexibleRxMap;
    const updated = { ...baseMap, [activeR9ConfigKey]: scopedDraft };
    if (safeStorage.setItem('shuddho_flexible_rx', updated)) {
      setFlexibleRxMap(updated);
    }
    return scopedDraft;
  }, [patient, currentVisit, getStoredAssessmentLabsForVisit, activeR9Config, weeklyDietPlan, trafficLight, r5NutritionContract, r9PriceSnapshot, activeFlexibleRx?.version, allFoods, flexibleRxMap, activeR9ConfigKey, activeR9WorkspaceId, dietAuthoringMode]);

  const liveFlexibleContextSignature = useMemo(() => {
    if (!patient?.id) return '';
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const storedLabs = getStoredAssessmentLabsForVisit(patient.id, visitId);
    const r7Summary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId,
      structuredEntries: storedLabs,
    });
    return computeFlexibleClinicalContextSignature({
      patient,
      visitId,
      r5_contract: r5NutritionContract,
      r7_lab_summary: r7Summary,
      weeklyDietPlan,
    });
  }, [patient, currentVisit, getStoredAssessmentLabsForVisit, r5NutritionContract, weeklyDietPlan]);

  useEffect(() => {
    if (!isStorageHydrated || !activeFlexibleRx || !activeFlexibleRx.is_approved || !liveFlexibleContextSignature) return;
    if (
      activeFlexibleRx.patient_id === patient?.id &&
      activeFlexibleRx.clinical_context_signature &&
      activeFlexibleRx.clinical_context_signature !== liveFlexibleContextSignature
    ) {
      invalidateFlexibleRx('Clinical context (labs, allergies, R5 limits, targets, or diet plan) changed after sign-off.');
    }
  }, [isStorageHydrated, activeFlexibleRx, liveFlexibleContextSignature, patient?.id, invalidateFlexibleRx]);

  const approveFlexibleRx = useCallback((clinicianId?: string, overrideDraft?: R9FlexiblePrescriptionSnapshot): R9FlexibleApprovalResult => {
    if (!currentClinician && (!clinicianId || clinicianId.trim().length < 3)) {
      return { ok: false, code: 'validation_failed', reason: 'Active licensed clinician authentication is required to authorize flexible prescriptions.' };
    }
    if (currentClinician?.role === 'ASSISTANT_DIETITIAN') {
      return { ok: false, code: 'validation_failed', reason: 'Assistant Dietitians cannot approve clinical flexible prescriptions.' };
    }
    const effectiveClinician = (clinicianId && clinicianId.trim()) ? clinicianId.trim() : (currentClinician?.name || '');
    const targetDraft = overrideDraft || activeFlexibleRx || generateFlexibleRxDraft();
    if (!targetDraft || !patient?.id) {
      return { ok: false, code: 'validation_failed', reason: 'No active patient/visit flexible draft available.' };
    }
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const storedLabs = getStoredAssessmentLabsForVisit(patient.id, visitId);
    const r7Summary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId,
      structuredEntries: storedLabs,
    });
    const res = approveFlexiblePrescriptionSnapshot({
      draft: targetDraft,
      clinicianId: effectiveClinician,
      clinicianRole: currentClinician?.role,
      patient,
      visitId,
      r5_contract: r5NutritionContract,
      r7_lab_summary: r7Summary,
      weeklyDietPlan,
      foodPool: allFoods,
    });
    if (!res.ok) {
      if (res.corrected_draft) {
        const baseMap = safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') || flexibleRxMap;
        const draftMap = { ...baseMap, [activeR9ConfigKey]: res.corrected_draft };
        if (safeStorage.setItem('shuddho_flexible_rx', draftMap)) {
          setFlexibleRxMap(draftMap);
        }
      }
      return res;
    }
    const baseMap = safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') || flexibleRxMap;
    const scopedApproved: R9FlexiblePrescriptionSnapshot = {
      ...res.approved,
      workspace_id: activeR9WorkspaceId,
      authoring_mode: dietAuthoringMode
    };
    const nextMap = { ...baseMap, [activeR9ConfigKey]: scopedApproved };
    if (!safeStorage.setItem('shuddho_flexible_rx', nextMap)) {
      return { ok: false, code: 'validation_failed', reason: 'Local persistence verification failed while saving Flexible Prescription.' };
    }
    setFlexibleRxMap(nextMap);
    return { ...res, approved: scopedApproved };
  }, [currentClinician, activeFlexibleRx, generateFlexibleRxDraft, patient, currentVisit, getStoredAssessmentLabsForVisit, r5NutritionContract, weeklyDietPlan, allFoods, flexibleRxMap, activeR9ConfigKey, activeR9WorkspaceId, dietAuthoringMode]);

  const updateR9Config = useCallback((patch: Partial<R9PatientVisitConfig>) => {
    const modeChanged =
      patch.prescription_mode !== undefined && patch.prescription_mode !== activeR9Config.prescription_mode;
    const defaultFlexGuidePatch =
      modeChanged && patch.report_sections?.flexible_food_selection_guide === undefined
        ? { flexible_food_selection_guide: patch.prescription_mode !== 'structured' }
        : {};
    const nextConfig: R9PatientVisitConfig = {
      ...activeR9Config,
      ...patch,
      workspace_id: activeR9WorkspaceId,
      authoring_mode: dietAuthoringMode,
      report_sections: {
        ...activeR9Config.report_sections,
        ...defaultFlexGuidePatch,
        ...(patch.report_sections || {}),
      },
      config_version: activeR9Config.config_version + 1,
      updated_at: new Date().toISOString(),
    };
    const baseConfigs = safeStorage.getItem<Record<string, R9PatientVisitConfig>>('shuddho_r9_configs') || r9ConfigsMap;
    const updatedConfigs = { ...baseConfigs, [activeR9ConfigKey]: nextConfig };
    safeStorage.setItem('shuddho_r9_configs', updatedConfigs);
    setR9ConfigsMap(updatedConfigs);
    if (modeChanged && patch.prescription_mode) {
      setDietDeliveryModeState(patch.prescription_mode as ClinicalDeliveryMode);
      setWeeklyDietPlan(prev => {
        if (!prev || prev.delivery_mode === patch.prescription_mode) return prev;
        const synced = { ...prev, delivery_mode: patch.prescription_mode as ClinicalDeliveryMode, updated_at: new Date().toISOString() };
        persistWeeklyPlan(synced);
        return synced;
      });
      invalidateFlexibleRx('Prescription mode changed; reauthorization required.');
    }
  }, [activeR9Config, r9ConfigsMap, activeR9ConfigKey, invalidateFlexibleRx, persistWeeklyPlan]);

  const applyR9ProposalAsDraft = useCallback((proposal: R9ProposalSubmission): R9ProposalApplyResult => {
    const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || '';
    const storedLabs = getStoredAssessmentLabsForVisit(patient?.id, activeVisitId);
    const r7LabSummary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId: activeVisitId,
      structuredEntries: storedLabs,
    });
    const res = validateAndApplyProposalToWeeklyPlan({
      proposal,
      weeklyDietPlan,
      patient,
      activeVisitId,
      allFoods,
      trafficLight,
      r5Contract: r5NutritionContract,
      r7LabSummary,
    });
    if (!res.ok) {
      return { ok: false, reason: res.reason, failed_checks: res.failed_checks };
    }

    if (!persistWeeklyPlan(res.updatedPlan)) {
      return {
        ok: false,
        reason: 'Atomic persistence check failed while saving drafted Diet Plan; previous state preserved.',
        failed_checks: ['Local storage write-back failed'],
      };
    }

    setWeeklyDietPlan(res.updatedPlan);
    if (res.updatedPlan.days[0]) setDietChart(res.updatedPlan.days[0].meals);
    setPatient(prev => ({ ...prev, is_diet_plan_dirty: true }));
    invalidateFlexibleRx('Weekly Diet Plan updated via R9 proposal.');
    return {
      ok: true,
      updated_plan_version: res.updatedPlan.version,
      applied_count: res.applied_count,
      draft_plan_id: res.updatedPlan.plan_id,
      message_en: `Applied ${res.applied_count} validated R9 change(s) to draft plan v${res.updatedPlan.version}; clinician reapproval required.`,
    };
  }, [currentVisit, patient, weeklyDietPlan, allFoods, trafficLight, r5NutritionContract, getStoredAssessmentLabsForVisit, persistWeeklyPlan, invalidateFlexibleRx]);

  const activePatientHouseholdsKey = patient?.id || 'default';
  const r9Households = useMemo<R9Household[]>(() => {
    if (!activeR9Config.enable_r9_intelligence || !activeR9Config.enable_family_kitchen) return [];
    const list = r9HouseholdsMap[activePatientHouseholdsKey];
    if (list && list.length > 0) return list;
    return [createInitialHouseholdForPatient(patient, activeR9Config.selected_division || 'Dhaka')];
  }, [r9HouseholdsMap, activePatientHouseholdsKey, patient, activeR9Config.enable_r9_intelligence, activeR9Config.enable_family_kitchen, activeR9Config.selected_division]);

  const activeHousehold = r9Households[0] || null;

  const saveHousehold = useCallback((hh: R9Household) => {
    const nowIso = new Date().toISOString();
    const normalized: R9Household = {
      ...hh,
      owner_patient_id: hh.owner_patient_id || activePatientHouseholdsKey,
      updated_at: nowIso,
      created_at: hh.created_at || nowIso,
    };
    setR9HouseholdsMap(prev => {
      const existing = prev[activePatientHouseholdsKey] || [];
      const idx = existing.findIndex(x => x.household_id === normalized.household_id);
      const nextList =
        idx >= 0
          ? existing.map((x, i) => (i === idx ? normalized : x))
          : [normalized, ...existing];
      const updated = { ...prev, [activePatientHouseholdsKey]: nextList };
      safeStorage.setItem('shuddho_r9_households', updated);
      return updated;
    });
  }, [activePatientHouseholdsKey]);

  const deleteHousehold = useCallback((householdId: string) => {
    setR9HouseholdsMap(prev => {
      const existing = prev[activePatientHouseholdsKey] || [];
      const updated = {
        ...prev,
        [activePatientHouseholdsKey]: existing.filter(x => x.household_id !== householdId),
      };
      safeStorage.setItem('shuddho_r9_households', updated);
      return updated;
    });
  }, [activePatientHouseholdsKey]);

  const r9SavedScenarios = useMemo<R9SavedWhatIfEntry[]>(() => {
    return r9SavedScenariosMap[activeR9ConfigKey] || [];
  }, [r9SavedScenariosMap, activeR9ConfigKey]);

  const saveWhatIfScenario = useCallback((entry: R9SavedWhatIfEntry) => {
    setR9SavedScenariosMap(prev => {
      const existing = prev[activeR9ConfigKey] || [];
      const nextList = [entry, ...existing.filter(e => e.scenario.scenario_id !== entry.scenario.scenario_id)].slice(0, 12);
      const updated = { ...prev, [activeR9ConfigKey]: nextList };
      safeStorage.setItem('shuddho_r9_scenarios', updated);
      return updated;
    });
  }, [activeR9ConfigKey]);

  const deleteWhatIfScenario = useCallback((scenarioId: string) => {
    setR9SavedScenariosMap(prev => {
      const existing = prev[activeR9ConfigKey] || [];
      const updated = {
        ...prev,
        [activeR9ConfigKey]: existing.filter(e => e.scenario.scenario_id !== scenarioId),
      };
      safeStorage.setItem('shuddho_r9_scenarios', updated);
      return updated;
    });
  }, [activeR9ConfigKey]);

  const patientRecipeHistory = useMemo(
    () => allRecipeHistory.filter(r =>
      r.patient_id === patient?.id &&
      (!r.visit_id || r.visit_id === activeR9VisitId) &&
      (!r.workspace_id || r.workspace_id === activeR9WorkspaceId)
    ),
    [allRecipeHistory, patient?.id, activeR9VisitId, activeR9WorkspaceId]
  );

  const customRecipes = useMemo(
    () => customRecipesMap[patient?.id || 'default'] || [],
    [customRecipesMap, patient?.id]
  );

  const saveCustomRecipe = useCallback((recipe: R8Recipe) => {
    const pid = patient?.id || 'default';
    const nextRec: R8Recipe = { ...recipe, patient_id: pid, visit_id: currentVisit?.visit_id || currentVisit?.id };
    setCustomRecipesMap(prev => {
      const existing = prev[pid] || [];
      const nextList = [nextRec, ...existing.filter(r => r.recipe_id !== nextRec.recipe_id)];
      const updated = { ...prev, [pid]: nextList };
      safeStorage.setItem('shuddho_custom_recipes', updated);
      return updated;
    });
    saveR8RecipeDraft(nextRec);
  }, [patient?.id, currentVisit?.visit_id, currentVisit?.id, saveR8RecipeDraft]);

  const activeDietSignature = useMemo(
    () => (weeklyDietPlan && weeklyDietPlan.patient_id === patient?.id ? computeDietChartSignature(weeklyDietPlan) : 'no_plan'),
    [weeklyDietPlan, patient?.id]
  );

  // Automatic staleness detection whenever underlying Diet Plan changes for active visit/plan (historical visits remain immutable)
  useEffect(() => {
    if (!isStorageHydrated || !patient?.id || activeDietSignature === 'no_plan' || !weeklyDietPlan) return;
    const activeVisitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    setAllRecipeHistory(prev => {
      const updated = markStalePatientRecipesForDietChange(
        prev,
        patient.id,
        activeDietSignature,
        'Prescribed Diet Chart items or portions were modified; review and re-approve recipe.',
        { visitId: activeVisitId, planId: weeklyDietPlan.plan_id }
      );
      if (updated === prev) return prev;
      const anyChanged = updated.some((r, idx) => r !== prev[idx]);
      if (!anyChanged) return prev;
      if (!safeStorage.setItem('shuddho_recipe_history', updated)) return prev;
      return updated;
    });
  }, [isStorageHydrated, patient?.id, patient?.current_visit_id, currentVisit?.visit_id, currentVisit?.id, weeklyDietPlan, activeDietSignature]);

  // Startup / visit-switch transaction recovery for pending two-phase recipe writes (W09-B strict patient/visit isolation)
  useEffect(() => {
    if (!isStorageHydrated || !patient?.id || typeof window === 'undefined') return;
    const activeVId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const recRes = recoverPendingRecipeTransaction(safeStorage, patient.id, activeVId);
    if (recRes.recovered && recRes.recoveredForActiveContext) {
      if (recRes.restoredHistory) setAllRecipeHistory(recRes.restoredHistory);
      if (
        recRes.restoredPlan &&
        recRes.restoredPlan.patient_id === patient.id &&
        (!recRes.restoredPlan.visit_id || recRes.restoredPlan.visit_id === activeVId)
      ) {
        setWeeklyDietPlan(recRes.restoredPlan);
        const d = recRes.restoredPlan.days?.[0];
        if (d) setDietChart(d.meals);
      }
      if (recRes.restoredFlexibleRxMap) setFlexibleRxMap(recRes.restoredFlexibleRxMap);
    }
    setRecipeRecoveryRequired(
      recRes.recoveryRequired || hasUnresolvedRecipeRecoveryState(safeStorage, patient.id, activeVId)
    );
  }, [isStorageHydrated, patient?.id, patient?.current_visit_id, currentVisit?.visit_id, currentVisit?.id]);

  const derivePatientRecipesFromDiet = useCallback((dayNumber?: number): R9DietChartRecipeCandidate[] => {
    if (!weeklyDietPlan || !patient?.id) return [];
    const library = [...customRecipes, ...Object.values(r8RecipeDrafts || {}), ...ALL_REVIEWED_BD_RECIPES];
    return deriveRecipesFromDietChart({
      weeklyDietPlan,
      dayNumber,
      patient,
      r5Contract: r5NutritionContract,
      trafficLight,
      snapshot: r9PriceSnapshot,
      division: activeR9Config.selected_division || 'Dhaka',
      templateLibrary: library,
      foodPool: allFoods,
    });
  }, [weeklyDietPlan, patient, customRecipes, r8RecipeDrafts, r5NutritionContract, trafficLight, r9PriceSnapshot, activeR9Config.selected_division, allFoods]);

  const applyDerivedRecipeToDietPlan = useCallback((options: {
    candidateOrRecipe: R8Recipe;
    dayNumber: number;
    mealId: string;
    prescribedServings: number;
    mode: R9RecipeAllocationMode;
    sourceItemIdsToReplace?: string[];
    allocationLedger?: R9PatientRecipeRecord['allocation_ledger'];
    authorizedSeasoningAllowances?: R9AuthorizedSeasoningAllowance[];
    origin?: R9PatientRecipeRecord['origin'];
  }): { ok: boolean; error?: string; record?: R9PatientRecipeRecord; suggestedModifiedDraft?: { mode: 'add_additional_recipe'; recipe: R8Recipe; prescribedServings: number } } => {
    if (!weeklyDietPlan || !patient?.id) {
      return { ok: false, error: 'No active patient or weekly diet plan.' };
    }
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    if (recipeRecoveryRequired || hasUnresolvedRecipeRecoveryState(safeStorage, patient.id, visitId)) {
      setRecipeRecoveryRequired(true);
      return {
        ok: false,
        error: 'Unresolved persistence recovery state blocks recipe operations until clinician recovery verification completes.',
      };
    }
    const applyRes = applyRecipeToMealSafely({
      weeklyDietPlan,
      dayNumber: options.dayNumber,
      mealId: options.mealId,
      recipe: options.candidateOrRecipe,
      prescribedServings: options.prescribedServings,
      mode: options.mode,
      sourceItemIdsToReplace: options.sourceItemIdsToReplace,
      allocationLedger: options.allocationLedger,
      authorizedSeasoningAllowances: options.authorizedSeasoningAllowances,
      existingHistory: allRecipeHistory,
      patient,
      r5Contract: r5NutritionContract,
      trafficLight,
      foodPool: allFoods,
    });
    if (!applyRes.ok) {
      return { ok: false, error: applyRes.error, suggestedModifiedDraft: applyRes.suggestedModifiedDraft };
    }

    const resultingPlan = applyRes.updatedPlan || weeklyDietPlan;
    const sig = computeDietChartSignature(resultingPlan);
    const upserted = upsertPatientRecipeRecord(allRecipeHistory, {
      patient_id: patient.id,
      visit_id: visitId,
      workspace_id: resultingPlan.workspace_id || activeR9WorkspaceId,
      plan_id: resultingPlan.plan_id,
      plan_version: resultingPlan.version,
      source_diet_signature: sig,
      recipe: options.candidateOrRecipe,
      origin: options.origin || 'diet_chart_derived',
      allocation_mode: options.mode,
      linked_day_number: options.dayNumber,
      linked_meal_id: options.mealId,
      linked_source_item_ids: options.sourceItemIdsToReplace,
      allocation_ledger: options.allocationLedger,
      prescribed_servings: options.prescribedServings,
      resulting_recipe_item_id: applyRes.resultingRecipeItemId,
      original_plan_id: applyRes.mode === 'replace_meal_items' ? weeklyDietPlan.plan_id : undefined,
      original_plan_version: applyRes.mode === 'replace_meal_items' ? weeklyDietPlan.version : undefined,
      original_source_items_snapshot: applyRes.originalSourceItemsSnapshot,
      flexible_prescription_id: activeR9Config.prescription_mode === 'flexible' ? activeFlexibleRx?.prescription_id : undefined,
      flexible_prescription_version: activeR9Config.prescription_mode === 'flexible' ? activeFlexibleRx?.version : undefined,
      flexible_selection_fingerprint: activeR9Config.prescription_mode === 'flexible' ? activeFlexibleRx?.selection_fingerprint : undefined,
      status: 'draft',
      is_approved: false,
      include_in_patient_report: false,
    });

    const nextFlexMap =
      applyRes.updatedPlan && activeFlexibleRx?.is_approved
        ? {
            ...flexibleRxMap,
            [activeR9ConfigKey]: {
              ...activeFlexibleRx,
              status: 'requires_review' as const,
              is_approved: false,
              invalidated_at: new Date().toISOString(),
              invalidation_reason: 'Diet Plan modified by recipe application.',
              updated_at: new Date().toISOString(),
            },
          }
        : undefined;

    const txRes = executeAtomicRecipeApplicationTransaction({
      storage: safeStorage,
      patientId: patient.id,
      visitId,
      nextPlan: applyRes.updatedPlan || null,
      nextHistory: upserted.list,
      expectedRecordId: upserted.record.history_id,
      nextFlexibleRxMap: nextFlexMap,
    });
    if (!txRes.ok) {
      if (txRes.recoveryRequired) {
        setRecipeRecoveryRequired(true);
      }
      return { ok: false, error: txRes.error };
    }

    // Commit React state ONLY after two-phase atomic storage persistence succeeds cleanly
    if (applyRes.updatedPlan) {
      persistWeeklyPlan(applyRes.updatedPlan);
      setWeeklyDietPlan(applyRes.updatedPlan);
      const d = applyRes.updatedPlan.days.find(x => x.day_number === options.dayNumber) || applyRes.updatedPlan.days[0];
      if (d) setDietChart(d.meals);
      setPatient(prev => ({ ...prev, is_diet_plan_dirty: true }));
      if (nextFlexMap) setFlexibleRxMap(nextFlexMap);
    }
    setAllRecipeHistory(upserted.list);

    return { ok: true, record: upserted.record };
  }, [weeklyDietPlan, patient, currentVisit, recipeRecoveryRequired, allRecipeHistory, activeFlexibleRx, flexibleRxMap, activeR9ConfigKey, r5NutritionContract, trafficLight, allFoods]);

  const approvePatientRecipeHistory = useCallback((historyId: string, clinicianId?: string) => {
    if (!patient?.id) {
      return { ok: false, reason: 'No active patient context.' };
    }
    if (currentClinician?.role === 'ASSISTANT_DIETITIAN') {
      return { ok: false, reason: 'Assistant Dietitians are not authorized to approve clinical patient recipes.' };
    }
    const actor = (clinicianId && clinicianId.trim()) ? clinicianId.trim() : (currentClinician?.name || '');
    if (!actor || actor.length < 3 || actor === 'CLINICIAN_VERIFIED' || actor === 'DR_RECIPE_MD') {
      return { ok: false, reason: 'Active licensed clinician credentials required to approve patient recipes.' };
    }
    const target = allRecipeHistory.find(r => r.history_id === historyId);
    if (!target) {
      return { ok: false, reason: `Recipe history record "${historyId}" not found.` };
    }
    const visitId = currentVisit?.visit_id || currentVisit?.id || patient.current_visit_id || 'default_visit';
    const storedLabs = getStoredAssessmentLabsForVisit(patient.id, visitId);
    const r7Summary = evaluateR7LaboratoryIntelligence({
      patient,
      visitId,
      structuredEntries: storedLabs,
    });
    const authRes = authorizeAndApprovePatientRecipe({
      record: target,
      clinicianId: actor,
      clinicianRole: currentClinician?.role,
      patient,
      visitId,
      weeklyDietPlan,
      flexiblePrescription: activeFlexibleRx,
      r5Contract: r5NutritionContract,
      r7LabSummary: r7Summary,
      trafficLight,
      foodPool: allFoods,
    });
    if (!authRes.ok) {
      return { ok: false, reason: authRes.reason };
    }
    const updatedList = allRecipeHistory.map(r => (r.history_id === historyId ? authRes.record : r));
    if (!safeStorage.setItem('shuddho_recipe_history', updatedList)) {
      return { ok: false, reason: 'Local storage write-back failed while saving approved recipe snapshot.' };
    }
    setAllRecipeHistory(updatedList);
    return { ok: true, record: authRes.record };
  }, [patient, currentVisit, currentClinician, allRecipeHistory, getStoredAssessmentLabsForVisit, weeklyDietPlan, activeFlexibleRx, r5NutritionContract, trafficLight, allFoods]);

  const togglePatientRecipeReportInclusion = useCallback((historyId: string, include: boolean) => {
    setAllRecipeHistory(prev => {
      const updated = prev.map(r => (r.history_id === historyId ? { ...r, include_in_patient_report: include, updated_at: new Date().toISOString() } : r));
      safeStorage.setItem('shuddho_recipe_history', updated);
      return updated;
    });
  }, []);

  const swapMealItemAlternative = useCallback((mealId: string, itemId: string, alt: FoodExchangeItem): FoodSwapResult => {
    if (weeklyDietPlan) {
      return swapDayMealItemAlternative(activeDayNumber, mealId, itemId, alt);
    }
    const food = foodMap.get(alt.food_id);
    if (!food) {
      return { ok: false, reason: `Replacement food ID "${alt.food_id}" not found.` };
    }
    if (alt.match_status === 'clinically_contraindicated') {
      return { ok: false, reason: 'Clinically contraindicated candidate cannot be applied.' };
    }
    const elig = evaluatePatientFoodEligibility(food, patient, { trafficLight, r5NutritionContract });
    if (!elig.is_safe_for_patient) {
      return { ok: false, reason: elig.exclusion_reasons_en.join('; '), clinicalViolations: elig.exclusion_reasons_en };
    }
    if (!Number.isFinite(alt.raw_weight_g) || alt.raw_weight_g <= 0) {
      return { ok: false, reason: 'Invalid portion weight.' };
    }

    setDietChart(prev => prev.map(meal => {
      if (meal.id !== mealId) return meal;
      const updatedItems = meal.items.map(item => {
        if (item.id !== itemId || item.is_recipe_item || item.recipe_reference) return item;
        const rawG = alt.raw_weight_g;
        const cookedG = Math.round(rawG * (food.raw_to_cooked_ratio || 1));
        const display = getCookedDisplay(food, rawG, cookedG);
        const mult = rawG / 100;
        return {
          id: item.id,
          food_id: food.id,
          food_name_bn: food.name_bn,
          food_name_en: food.name_en,
          category: food.category,
          raw_weight_g: rawG,
          cooked_weight_g: cookedG,
          cooked_display_bn: display.bn,
          cooked_display_en: display.en,
          kcal: Math.round((food.per_100g.kcal ?? 0) * mult),
          protein_g: Math.round((food.per_100g.protein_g ?? 0) * mult * 10) / 10,
          carbs_g: Math.round((food.per_100g.carbs_g ?? 0) * mult * 10) / 10,
          fat_g: Math.round((food.per_100g.fat_g ?? 0) * mult * 10) / 10,
          fiber_g: Math.round((food.per_100g.fiber_g ?? 0) * mult * 10) / 10,
          prep_note_bn: food.prep_note_bn,
          prep_note_en: food.prep_note_en,
          alternatives: generateExchangesForFood(
            food,
            rawG,
            allFoods,
            new Set(trafficLight.green.map(g => g.id)),
            new Set(trafficLight.red.map(r => r.id)),
            new Set(trafficLight.yellow.map(y => y.id)),
            patient
          ),
          traffic_status: alt.traffic_status
        };
      });

      const meal_calories = updatedItems.reduce((sum, i) => sum + i.kcal, 0);
      const meal_protein_g = Math.round(updatedItems.reduce((sum, i) => sum + i.protein_g, 0) * 10) / 10;
      const meal_carbs_g = Math.round(updatedItems.reduce((sum, i) => sum + i.carbs_g, 0) * 10) / 10;
      const meal_fat_g = Math.round(updatedItems.reduce((sum, i) => sum + i.fat_g, 0) * 10) / 10;

      return {
        ...meal,
        items: updatedItems,
        meal_calories,
        meal_protein_g,
        meal_carbs_g,
        meal_fat_g
      };
    }));
    return { ok: true, updatedItemId: itemId };
  }, [foodMap, patient, r5NutritionContract, trafficLight, weeklyDietPlan, activeDayNumber, swapDayMealItemAlternative, allFoods]);

  const removeMealItem = useCallback((mealId: string, itemId: string) => {
    if (weeklyDietPlan) {
      removeDayMealItem(activeDayNumber, mealId, itemId);
      return;
    }
    setDietChart(prev => prev.map(meal => {
      if (meal.id !== mealId) return meal;
      const updatedItems = meal.items.filter(i => i.id !== itemId);
      return {
        ...meal,
        items: updatedItems,
        meal_calories: updatedItems.reduce((sum, i) => sum + i.kcal, 0),
        meal_protein_g: Math.round(updatedItems.reduce((sum, i) => sum + i.protein_g, 0) * 10) / 10,
        meal_carbs_g: Math.round(updatedItems.reduce((sum, i) => sum + i.carbs_g, 0) * 10) / 10,
        meal_fat_g: Math.round(updatedItems.reduce((sum, i) => sum + i.fat_g, 0) * 10) / 10
      };
    }));
  }, [weeklyDietPlan, activeDayNumber, removeDayMealItem]);

  const addMealItem = useCallback((mealId: string, foodId: string, rawGrams: number = 100) => {
    if (weeklyDietPlan) {
      addDayMealItem(activeDayNumber, mealId, foodId, rawGrams);
      return;
    }
    const food = foodMap.get(foodId);
    if (!food) return;

    // Safety guard: prevent adding RED foods
    if (trafficLight.red.some(r => r.id === foodId)) {
      alert(language === 'bn' 
        ? "সতর্কতা: এই খাদ্যটি রোগীর স্বাস্থ্য অবস্থা বা অ্যালার্জির কারণে লাল তালিকায় নিষিদ্ধ। এটি যোগ করা সম্ভব নয়।"
        : "Safety Alert: This food is strictly contraindicated (RED) due to patient conditions or allergies."
      );
      return;
    }

    const cookedG = Math.round(rawGrams * (food.raw_to_cooked_ratio || 1));
    const display = getCookedDisplay(food, rawGrams, cookedG);
    const mult = rawGrams / 100;
    const status: 'GREEN' | 'YELLOW' = trafficLight.green.some(g => g.id === foodId) ? 'GREEN' : 'YELLOW';

    const newItem: DietChartMealItem = {
      id: `item_${food.id}_${Date.now()}`,
      food_id: food.id,
      food_name_bn: food.name_bn,
      food_name_en: food.name_en,
      category: food.category,
      raw_weight_g: rawGrams,
      cooked_weight_g: cookedG,
      cooked_display_bn: display.bn,
      cooked_display_en: display.en,
      kcal: Math.round((food.per_100g.kcal ?? 0) * mult),
      protein_g: Math.round((food.per_100g.protein_g ?? 0) * mult * 10) / 10,
      carbs_g: Math.round((food.per_100g.carbs_g ?? 0) * mult * 10) / 10,
      fat_g: Math.round((food.per_100g.fat_g ?? 0) * mult * 10) / 10,
      fiber_g: Math.round((food.per_100g.fiber_g ?? 0) * mult * 10) / 10,
      prep_note_bn: food.prep_note_bn,
      prep_note_en: food.prep_note_en,
      alternatives: generateExchangesForFood(
        food, 
        rawGrams, 
        allFoods, 
        new Set(trafficLight.green.map(g => g.id)),
        new Set(trafficLight.red.map(r => r.id)),
        new Set(trafficLight.yellow.map(y => y.id))
      ),
      traffic_status: status
    };

    setDietChart(prev => prev.map(meal => {
      if (meal.id !== mealId) return meal;
      const updatedItems = [...meal.items, newItem];
      return {
        ...meal,
        items: updatedItems,
        meal_calories: updatedItems.reduce((sum, i) => sum + i.kcal, 0),
        meal_protein_g: Math.round(updatedItems.reduce((sum, i) => sum + i.protein_g, 0) * 10) / 10,
        meal_carbs_g: Math.round(updatedItems.reduce((sum, i) => sum + i.carbs_g, 0) * 10) / 10,
        meal_fat_g: Math.round(updatedItems.reduce((sum, i) => sum + i.fat_g, 0) * 10) / 10
      };
    }));
  }, [foodMap, trafficLight, language, weeklyDietPlan, activeDayNumber, addDayMealItem]);

  const resetDietChartToAutoScaled = useCallback(() => {
    const fresh = buildAutoScaledDietChart(patient, allFoods, trafficLight);
    setDietChart(fresh);
    setPatient(prev => ({
      ...prev,
      is_diet_plan_dirty: false,
      diet_plan_generated_at: new Date().toISOString(),
      manual_edits_preserved: false
    }));
  }, [patient, trafficLight]);

  // Longitudinal Visits
  const addVisit = useCallback((visitData: Partial<LongitudinalVisit>) => {
    const currentRec: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      current_diet_chart: dietChart,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    };
    const updatedRec = recordFollowUpVisit(currentRec, visitData);
    setVisits(updatedRec.visits);
  }, [patient, visits, dietChart, candidateSupplements, dniResult.timeline]);

  const advancePatientPhase = useCallback((options?: TransitionOptions) => {
    const currentRec: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      current_diet_chart: dietChart,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    };

    const advanced = advanceToNextPhase(currentRec, options);
    setPatient(advanced.patient);
    setVisits(advanced.visits);

    // Auto-scale new diet chart with the advanced phase rules
    const newTrafficLight = resolveConflicts(
      allFoods,
      advanced.patient.selected_conditions,
      allMedicines.filter(m => advanced.patient.active_medications.includes(m.id)),
      advanced.patient.confirmed_allergies,
      advanced.patient.clinician_disallowed_foods,
      advanced.patient.clinician_disallowed_tags,
      advanced.patient.current_phase
    );
    const freshChart = buildAutoScaledDietChart(advanced.patient, allFoods, newTrafficLight);
    setDietChart(freshChart);
  }, [patient, visits, dietChart, candidateSupplements, dniResult.timeline]);

  // Persistence Actions
  const saveCurrentPatient = useCallback((): boolean => {
    let currentSnapshots = visitSnapshots;
    const isBaselineVisit = !currentVisit || currentVisit.is_baseline || currentVisit.visit_type === 'baseline_consultation';
    const hasBaselineSnapshot = currentSnapshots.some(s => s.is_baseline);

    // If on baseline visit and no snapshot exists or existing baseline snapshot is still unapproved draft, ensure snapshot reflects current measurements
    if (isBaselineVisit && (!hasBaselineSnapshot || currentSnapshots.some(s => s.is_baseline && s.approval_status === 'draft'))) {
      const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || generateCollisionResistantId(`vis_${patient.id}`);
      const baseSnap = createClinicalSnapshot({
        patient,
        visitId,
        visitType: 'baseline_consultation',
        isBaseline: true,
        approvalStatus: p2AnalysisResult?.report?.isApproved ? 'approved' : 'draft',
        approvedBy: p2AnalysisResult?.report?.approvedBy,
        relatedAssessmentId: currentClinicalAssessment?.assessment_id,
        clinicalSafetyEvaluation,
        p2AnalysisResult
      });
      currentSnapshots = appendSnapshotWithRevisionPolicy(currentSnapshots, baseSnap);
      setVisitSnapshots(currentSnapshots);
    }

    const record: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      clinical_visits: clinicalVisits,
      follow_up_appointments: followUpAppointments,
      visit_snapshots: currentSnapshots,
      progress_reports: progressReports,
      current_diet_chart: dietChart,
      weekly_diet_plan: weeklyDietPlan || undefined,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    };

    if (weeklyDietPlan) {
      persistWeeklyPlan(weeklyDietPlan);
    }

    const tx = savePatientTransaction({
      currentRecord: record,
      storageEngine: safeStorage,
      action: { type: 'SAVE_RECORD' },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[Save Error] Transaction failed:', tx.error);
      return false;
    }

    // Only commit in-memory state after storage write succeeded
    setSavedPatients(tx.committedPatientsList);
    return true;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, weeklyDietPlan, candidateSupplements, dniResult.timeline, savedPatients, persistWeeklyPlan]);

  const loadPatient = useCallback((id: string): boolean => {
    // 1. Flush/save currently active patient first to avoid data loss on patient switch
    if (patient && patient.id && patient.id !== id) {
      const saveSucceeded = saveCurrentPatient();
      if (!saveSucceeded) {
        console.error(`[Patient Switch Error] Failed to persist current patient (${patient.id}) before switching to ${id}. Aborting switch.`);
        if (typeof window !== 'undefined') {
          alert(language === 'bn' 
            ? 'রোগী পরিবর্তন স্থগিত: বর্তমান রোগীর তথ্য সংরক্ষণে ব্যর্থতা (স্টোরেজ ত্রুটি বা কোটা অতিক্রান্ত)। তথ্য সুরক্ষার স্বার্থে রোগী পরিবর্তন বাতিল করা হলো।' 
            : 'Patient switch aborted: Failed to persist current patient data to storage (quota exceeded or storage error). Switch was blocked to prevent data loss.');
        }
        return false;
      }
    }

    const currentSaved = safeStorage.getItem<PatientRecord[]>('shuddho_saved_patients') || savedPatients;
    const match = currentSaved.find(p => p.patient.id === id);
    if (!match) {
      console.warn(`[Load Patient] Target patient "${id}" not found in saved records.`);
      return false;
    }

    const migrated = migratePatientRecord(match);
    setPatient(migrated.patient);
    setVisits(migrated.visits || []);
    setClinicalVisits(migrated.clinical_visits || []);

    // Restore active visit: prefer migrated.patient.current_visit_id
    const activeVisit = (migrated.clinical_visits || []).find(
      v => v.visit_id === migrated.patient.current_visit_id || v.id === migrated.patient.current_visit_id
    ) || (migrated.clinical_visits && migrated.clinical_visits.length > 0 ? migrated.clinical_visits[0] : null);

    setCurrentVisit(activeVisit);
    setFollowUpAppointments(migrated.follow_up_appointments || []);
    setVisitSnapshots(migrated.visit_snapshots || []);
    setProgressReports(migrated.progress_reports || []);
    setCurrentProgressReport(migrated.progress_reports && migrated.progress_reports.length > 0 ? migrated.progress_reports[0] : null);
    setDietChart(migrated.current_diet_chart || []);
    if (migrated.current_supplements && migrated.current_supplements.length > 0) {
      setCandidateSupplements(migrated.current_supplements);
    }
    setCurrentClinicalAssessment(null);
    setSelectedReportVisitId(null);
    setPreviewP2AnalysisResult(null);

    // Rehydrate or isolate P2 analysis for newly loaded patient and visit
    const targetVisitId = migrated.patient.current_visit_id || activeVisit?.visit_id || activeVisit?.id;
    const visitDateClean = (migrated.patient.visit_date || '').replace(/[^0-9]/g, '');
    const p2Key = `shuddho_p2_analysis_${migrated.patient.id}_${targetVisitId || `visit_${migrated.patient.id}_${visitDateClean}`}`;
    try {
      const savedP2 = safeStorage.getItem<P2AnalysisResult>(p2Key);
      if (savedP2) {
        setP2AnalysisResult(savedP2);
      } else {
        setP2AnalysisResult(runP2Analysis(migrated.patient));
      }
    } catch {
      setP2AnalysisResult(runP2Analysis(migrated.patient));
    }

    // Rehydrate Step 05 Independent Prescription Workspaces (E09)
    try {
      const wsContainer = loadOrMigrateVisitWorkspace(
        migrated.patient.id,
        targetVisitId || 'default_visit',
        migrated.weekly_diet_plan || null,
        safeStorage
      );
      visitWorkspaceRef.current = wsContainer;
      setVisitPrescriptionWorkspace(wsContainer);
      setDietAuthoringModeState(wsContainer.active_authoring_mode);
      const activeRec = wsContainer.workspaces[wsContainer.active_authoring_mode];
      const loadedPlan = activeRec?.plan || null;
      setWeeklyDietPlan(loadedPlan);
      if (activeRec?.delivery_mode) {
        setDietDeliveryModeState(activeRec.delivery_mode as ClinicalDeliveryMode);
      }
      setActiveDayNumber(1);
      if (loadedPlan && loadedPlan.days && loadedPlan.days[0]) {
        setDietChart(loadedPlan.days[0].meals);
      } else {
        setDietChart(migrated.current_diet_chart || []);
      }
      setPendingWorkspaceInitMode(
        !activeRec && (wsContainer.active_authoring_mode === 'manual_assisted' || wsContainer.active_authoring_mode === 'hybrid')
          ? wsContainer.active_authoring_mode
          : null
      );
    } catch {
      setWeeklyDietPlan(migrated.weekly_diet_plan || null);
      setActiveDayNumber(1);
    }

    // Rehydrate R5 Pathways and Medications from loaded patient record (zero leakage)
    if (migrated.patient.r5_pathways) {
      setR5Pathways(migrated.patient.r5_pathways);
    } else if (migrated.patient.clinical_pathways && migrated.patient.clinical_pathways.length > 0) {
      const expanded = mapLegacyPathwaysToExpanded(migrated.patient.clinical_pathways);
      setR5Pathways(evaluatePathwaySelectionState(expanded, false));
    } else {
      setR5Pathways(evaluatePathwaySelectionState([], false));
    }

    const loadedMeds = (migrated.patient.medication_records || []).map(normalizeMedicationRecord);
    setR5Medications(loadedMeds);

    safeStorage.setItem('shuddho_active_patient_id', id);
    return true;
  }, [savedPatients, patient, saveCurrentPatient, language]);

  // Dedicated Patient Registration without fictional labs or placeholder anthropometrics
  const registerNewPatient = useCallback((adminData: Partial<PatientProfile>): PatientProfile | null => {
    const newId = generateCollisionResistantId('pt');
    const today = getDhakaTodayDateString();
    const initialVisitId = generateCollisionResistantId(`vis_${newId}`);

    const isAgeUnentered = adminData.age === undefined || adminData.age === null || adminData.age === 0;
    const isGenderUnentered = !adminData.gender || adminData.gender === ('unspecified' as any);
    const isSleepHoursUnentered = adminData.sleep_hours === undefined || adminData.sleep_hours === null;
    const isActivityUnentered = !adminData.activity_level;
    const isPopulationUnentered = !adminData.population_group;
    const isDemographicsIncomplete = isAgeUnentered || isGenderUnentered || (!adminData.height_cm) || (!adminData.weight_kg);

    const unmeasuredCalc = calculateAnthropometrics(
      adminData.age ?? 0,
      adminData.gender || 'unspecified',
      adminData.height_cm ?? 0,
      adminData.weight_kg ?? 0,
      adminData.waist_cm ?? 0,
      adminData.activity_level || 'sedentary',
      [],
      adminData.population_group || 'adult_standard',
      adminData.trimester,
      'clamped_to_bmr'
    );

    const freshPatient: PatientProfile = {
      schema_version: CURRENT_SCHEMA_VERSION,
      id: newId,
      name: adminData.name || "New Patient",
      age: adminData.age ?? 0,
      is_age_unentered: isAgeUnentered,
      gender: adminData.gender || 'unspecified',
      is_gender_unentered: isGenderUnentered,
      phone: adminData.phone || "",
      email: adminData.email || "",
      visit_date: today,
      current_visit_id: initialVisitId,
      current_phase: 1,
      height_cm: adminData.height_cm ?? 0,
      weight_kg: adminData.weight_kg ?? 0,
      waist_cm: adminData.waist_cm ?? 0,
      activity_level: adminData.activity_level || 'sedentary',
      is_activity_unentered: isActivityUnentered,
      sleep_hours: adminData.sleep_hours ?? 0,
      is_sleep_unentered: isSleepHoursUnentered,
      shift_worker: Boolean(adminData.shift_worker),
      population_group: adminData.population_group || 'adult_standard',
      is_population_unentered: isPopulationUnentered,
      is_demographics_incomplete: isDemographicsIncomplete,
      bmr_floor_strategy: 'clamped_to_bmr',
      confirmed_allergies: [],
      allergy_reconciliation_status: 'not_assessed',
      clinician_disallowed_foods: [],
      clinician_disallowed_tags: [],
      selected_conditions: [],
      active_medications: [],
      medication_records: [],
      medication_reconciliation_status: 'not_assessed',
      gut_profile: {
        bloating: 'none',
        acid_reflux_hypoacidity: false,
        bristol_stool_score: 4,
        energy_score: 7,
        sleep_quality_score: 7,
        digestive_fire_agni: 'unassessed'
      },
      labs: {
        lab_flags: []
      },
      calculated: unmeasuredCalc,
      is_diet_plan_dirty: false,
      assessment_last_updated_at: new Date().toISOString(),
      diet_plan_generated_at: new Date().toISOString(),
      manual_edits_preserved: false
    };

    const initialVisit: ClinicalVisit = {
      visit_id: initialVisitId,
      id: initialVisitId,
      patient_id: newId,
      visit_number: 1,
      visit_type: 'baseline_consultation',
      visit_date: today,
      created_at: new Date().toISOString(),
      status: 'in_progress',
      notes: 'Initial clinical registration'
    };

    const newRecord: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient: freshPatient,
      visits: [],
      clinical_visits: [initialVisit],
      follow_up_appointments: [],
      visit_snapshots: [],
      progress_reports: [],
      current_diet_chart: [],
      current_supplements: [],
      timeline: [],
      updated_at: new Date().toISOString(),
      created_at: new Date().toISOString()
    };

    const tx = savePatientTransaction({
      currentRecord: newRecord,
      storageEngine: safeStorage,
      action: { type: 'REGISTER_PATIENT', payload: newRecord },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[Registration Error] Failed to persist new patient:', tx.error);
      return null;
    }

    setPatient(freshPatient);
    setClinicalVisits([initialVisit]);
    setCurrentVisit(initialVisit);
    setFollowUpAppointments([]);
    setVisitSnapshots([]);
    setProgressReports([]);
    setCurrentProgressReport(null);
    setVisits([]);
    setDietChart([]);
    setWeeklyDietPlan(null);
    setActiveDayNumber(1);
    setCandidateSupplements([]);
    setR5Pathways(evaluatePathwaySelectionState([], false));
    setR5Medications([]);
    setP2AnalysisResult(null);
    setCurrentClinicalAssessment(null);
    setSelectedReportVisitId(null);
    setPreviewP2AnalysisResult(null);
    setSavedPatients(tx.committedPatientsList);
    safeStorage.setItem('shuddho_active_patient_id', freshPatient.id);

    return freshPatient;
  }, [savedPatients]);

  const createNewPatient = useCallback(() => {
    registerNewPatient({
      name: "New Patient / নতুন রোগী",
      gender: 'female',
    });
  }, [registerNewPatient]);

  // Longitudinal Visits Management
  const startNewVisit = useCallback((patientId: string, visitType: ClinicalVisitType = 'routine_followup', notes?: string): ClinicalVisit | null => {
    const today = getDhakaTodayDateString();
    
    // Safe patient record isolation: if starting visit for a patient different from active in-memory patient
    let currentRecord: PatientRecord;
    const isDifferentPatient = Boolean(patientId && patient.id && patient.id !== patientId);
    
    if (isDifferentPatient) {
      const match = savedPatients.find(p => p.patient.id === patientId);
      if (!match) {
        console.error('[New Visit Error] Target patient not found in saved patients:', patientId);
        return null;
      }
      currentRecord = migratePatientRecord(match);
    } else {
      currentRecord = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
    }

    const tx = savePatientTransaction({
      currentRecord,
      storageEngine: safeStorage,
      action: {
        type: 'START_NEW_VISIT',
        payload: {
          visitType,
          visitDate: today,
          notes
        }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success || !tx.newVisit) {
      console.error('[New Visit Error] Failed to persist new visit transaction:', tx.error);
      return null;
    }

    if (isDifferentPatient) {
      setVisits(tx.committedRecord.visits || []);
      setFollowUpAppointments(tx.committedRecord.follow_up_appointments || []);
      setVisitSnapshots(tx.committedRecord.visit_snapshots || []);
      setProgressReports(tx.committedRecord.progress_reports || []);
      setCurrentProgressReport(tx.committedRecord.progress_reports?.[0] || null);
      setDietChart(tx.committedRecord.current_diet_chart || []);
      safeStorage.setItem('shuddho_active_patient_id', patientId);
    }

    setClinicalVisits(tx.committedRecord.clinical_visits || []);
    setCurrentVisit(tx.newVisit);
    setPatient(tx.committedRecord.patient);
    setR4Protocol(null);
    const freshVisitId = tx.newVisit.visit_id || tx.newVisit.id || 'default_visit';
    const freshWs = loadOrMigrateVisitWorkspace(tx.committedRecord.patient.id, freshVisitId, null, safeStorage);
    visitWorkspaceRef.current = freshWs;
    setVisitPrescriptionWorkspace(freshWs);
    setDietAuthoringModeState(freshWs.active_authoring_mode);
    setWeeklyDietPlan(freshWs.workspaces[freshWs.active_authoring_mode]?.plan || null);
    setActiveDayNumber(1);
    setSavedPatients(tx.committedPatientsList);
    setSelectedReportVisitId(tx.newVisit.visit_id || tx.newVisit.id || null);
    setPreviewP2AnalysisResult(null);

    invalidateP2Approval(`New visit initiated: ${tx.newVisit.visit_id}`);
    return tx.newVisit;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients, invalidateP2Approval]);

  const selectReportVisit = useCallback((visitId: string) => {
    const match = clinicalVisits.find(v => v.visit_id === visitId || v.id === visitId);
    if (!match) return;

    // Report preview only: maintain report-specific visit ID without mutating active consultation state
    const targetVisitId = match.visit_id || match.id || null;
    setSelectedReportVisitId(targetVisitId);

    const isCurrentActiveVisit = Boolean(
      (patient.current_visit_id && (targetVisitId === patient.current_visit_id)) ||
      (!patient.current_visit_id && currentVisit && (targetVisitId === currentVisit.visit_id || targetVisitId === currentVisit.id))
    );

    if (isCurrentActiveVisit) {
      setPreviewP2AnalysisResult(null);
      // Rehydrate active consultation p2 if null (e.g. fresh reload on report tab)
      if (!p2AnalysisResult && targetVisitId) {
        const activeKey = `shuddho_p2_analysis_${patient.id}_${targetVisitId}`;
        try {
          const savedP2 = safeStorage.getItem<P2AnalysisResult>(activeKey);
          if (savedP2) {
            setP2AnalysisResult(savedP2);
          } else {
            setP2AnalysisResult(runP2Analysis(patient));
          }
        } catch {
          setP2AnalysisResult(runP2Analysis(patient));
        }
      }
    } else {
      // Historical visit preview: load into previewP2AnalysisResult ONLY
      const p2Key = `shuddho_p2_analysis_${patient.id}_${targetVisitId}`;
      try {
        const savedP2 = safeStorage.getItem<P2AnalysisResult>(p2Key);
        setPreviewP2AnalysisResult(savedP2 || null);
      } catch {
        setPreviewP2AnalysisResult(null);
      }
      // CRITICAL: p2AnalysisResult is NEVER mutated when previewing a historical visit!
    }
  }, [clinicalVisits, patient, currentVisit, p2AnalysisResult]);

  const selectVisit = useCallback((visitId: string) => {
    const match = clinicalVisits.find(v => v.visit_id === visitId || v.id === visitId);
    if (!match) return;

    // Persist outgoing visit's active prescription workspace before switching visits (E09-10)
    const targetVisitId = match.visit_id || match.id || null;
    if (weeklyDietPlan && weeklyDietPlan.patient_id === patient.id && targetVisitId && weeklyDietPlan.visit_id !== targetVisitId) {
      persistWeeklyPlan(weeklyDietPlan);
    }

    setCurrentVisit(match);
    setSelectedReportVisitId(targetVisitId);

    // Rehydrate target visit's independent prescription workspaces cleanly
    if (patient.id && targetVisitId) {
      const ws = loadOrMigrateVisitWorkspace(patient.id, targetVisitId, null, safeStorage);
      visitWorkspaceRef.current = ws;
      setVisitPrescriptionWorkspace(ws);
      setDietAuthoringModeState(ws.active_authoring_mode);
      const targetRec = ws.workspaces[ws.active_authoring_mode];
      setWeeklyDietPlan(targetRec?.plan || null);
      if (targetRec?.delivery_mode) {
        setDietDeliveryModeState(targetRec.delivery_mode as ClinicalDeliveryMode);
      }
      if (targetRec?.plan?.days?.[0]?.meals) {
        setDietChart(targetRec.plan.days[0].meals);
      }
      setPendingWorkspaceInitMode(
        !targetRec && (ws.active_authoring_mode === 'manual_assisted' || ws.active_authoring_mode === 'hybrid')
          ? ws.active_authoring_mode
          : null
      );
    }

    const isCurrentActiveVisit = Boolean(
      (patient.current_visit_id && (targetVisitId === patient.current_visit_id)) ||
      (!patient.current_visit_id && match === clinicalVisits[0])
    );

    if (isCurrentActiveVisit) {
      setPreviewP2AnalysisResult(null);
      const p2Key = `shuddho_p2_analysis_${patient.id}_${targetVisitId}`;
      try {
        const savedP2 = safeStorage.getItem<P2AnalysisResult>(p2Key);
        if (savedP2) {
          setP2AnalysisResult(savedP2);
        } else {
          setP2AnalysisResult(runP2Analysis(patient));
        }
      } catch {
        setP2AnalysisResult(runP2Analysis(patient));
      }
    } else {
      // Historical visit: do not mutate active p2AnalysisResult
      const p2Key = `shuddho_p2_analysis_${patient.id}_${targetVisitId}`;
      try {
        const savedP2 = safeStorage.getItem<P2AnalysisResult>(p2Key);
        setPreviewP2AnalysisResult(savedP2 || null);
      } catch {
        setPreviewP2AnalysisResult(null);
      }
    }
  }, [clinicalVisits, patient, weeklyDietPlan, persistWeeklyPlan]);

  const completeCurrentVisit = useCallback((summary?: string) => {
    if (!currentVisit) return;
    const visitId = currentVisit.visit_id || currentVisit.id || '';
    const updatedVisits = completeVisitTransition(clinicalVisits, visitId, summary);
    const completed = updatedVisits.find(v => v.visit_id === visitId || v.id === visitId) || null;

    const currentRecord: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      clinical_visits: updatedVisits,
      follow_up_appointments: followUpAppointments,
      visit_snapshots: visitSnapshots,
      progress_reports: progressReports,
      current_diet_chart: dietChart,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    };

    const tx = savePatientTransaction({
      currentRecord,
      storageEngine: safeStorage,
      action: { type: 'SAVE_RECORD', payload: { clinical_visits: updatedVisits } },
      savedPatientsList: savedPatients
    });

    if (tx.success) {
      setCurrentVisit(completed);
      setClinicalVisits(updatedVisits);
      setSavedPatients(tx.committedPatientsList);
    } else {
      console.error('[Complete Visit Error] Failed to persist visit completion:', tx.error);
    }
  }, [currentVisit, clinicalVisits, patient, visits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  // Follow-Up Appointments Management (Transactional & Persistent - Persist-First Lifecycle)
  const scheduleFollowUp = useCallback((
    appointmentData: Omit<FollowUpAppointment, 'id' | 'appointment_id' | 'created_at' | 'status'> & { appointment_id?: string; status?: AppointmentStatus }
  ): FollowUpAppointment | null => {
    const targetPatientId = appointmentData.patient_id;
    if (!targetPatientId) {
      console.error('[scheduleFollowUp] Missing patient_id');
      return null;
    }

    const newAptId = appointmentData.appointment_id || generateCollisionResistantId(`apt_${targetPatientId}`);
    const rawStatus = appointmentData.status || (appointmentData.scheduled_date === getDhakaTodayDateString() ? 'due_today' : 'scheduled');
    const tempApt: FollowUpAppointment = {
      ...appointmentData,
      appointment_id: newAptId,
      id: newAptId,
      appointment_type: appointmentData.appointment_type || 'routine_followup',
      reason: appointmentData.reason || appointmentData.reason_en || 'Routine follow-up',
      created_at: new Date().toISOString(),
      status: rawStatus
    };
    const refreshed = refreshAppointmentStatus(tempApt);

    const isCurrent = targetPatientId === patient.id;
    const targetPatient = isCurrent ? {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      clinical_visits: clinicalVisits,
      follow_up_appointments: followUpAppointments,
      visit_snapshots: visitSnapshots,
      progress_reports: progressReports,
      current_diet_chart: dietChart,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    } : savedPatients.find(p => p.patient.id === targetPatientId);

    if (!targetPatient) {
      console.error('[scheduleFollowUp] Target patient not found:', targetPatientId);
      return null;
    }

    const nextApts = [refreshed, ...(targetPatient.follow_up_appointments || []).filter(a => a.appointment_id !== newAptId && a.id !== newAptId)];

    // Persist FIRST before mutating React state
    const tx = savePatientTransaction({
      currentRecord: targetPatient,
      storageEngine: safeStorage,
      action: {
        type: 'SAVE_RECORD',
        payload: { follow_up_appointments: nextApts }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[scheduleFollowUp] Storage persistence failed:', tx.error);
      return null;
    }

    // React state updated ONLY after persistence succeeds
    setSavedPatients(tx.committedPatientsList);
    if (isCurrent) {
      setFollowUpAppointments(nextApts);
    }

    return refreshed;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  const rescheduleFollowUp = useCallback((appointmentId: string, newDate: string, newTime?: string, reason?: string): boolean => {
    if (!appointmentId || !newDate) return false;

    // Find patient record owning this appointment
    const isCurrent = followUpAppointments.some(a => a.appointment_id === appointmentId || a.id === appointmentId);
    let targetPatient: PatientRecord | undefined;

    if (isCurrent) {
      targetPatient = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
    } else {
      targetPatient = savedPatients.find(p => (p.follow_up_appointments || []).some(a => a.appointment_id === appointmentId || a.id === appointmentId));
    }

    if (!targetPatient) {
      console.error('[rescheduleFollowUp] Target patient/appointment not found:', appointmentId);
      return false;
    }

    const apt = (targetPatient.follow_up_appointments || []).find(a => a.appointment_id === appointmentId || a.id === appointmentId);
    if (!apt) return false;
    if (apt.status === 'cancelled' || apt.status === 'completed') {
      console.error(`[rescheduleFollowUp] Cannot reschedule ${apt.status} appointment:`, appointmentId);
      return false;
    }

    const historyEntry = {
      previous_date: apt.scheduled_date,
      previous_time: apt.scheduled_time,
      rescheduled_at: new Date().toISOString(),
      reason
    };
    const updatedApt: FollowUpAppointment = {
      ...apt,
      scheduled_date: newDate,
      scheduled_time: newTime || apt.scheduled_time,
      rescheduled_from: apt.scheduled_date,
      status: 'rescheduled',
      notes: reason ? `${apt.notes ? apt.notes + ' | ' : ''}Rescheduled: ${reason}` : apt.notes,
      clinician_notes: reason ? `${apt.clinician_notes ? apt.clinician_notes + ' | ' : ''}Rescheduled: ${reason}` : apt.clinician_notes,
      rescheduled_history: [...(apt.rescheduled_history || []), historyEntry]
    };
    const refreshed = refreshAppointmentStatus(updatedApt);
    const updatedApts = (targetPatient.follow_up_appointments || []).map(a => 
      (a.appointment_id === appointmentId || a.id === appointmentId) ? refreshed : a
    );

    // Persist FIRST before mutating React state
    const tx = savePatientTransaction({
      currentRecord: targetPatient,
      storageEngine: safeStorage,
      action: {
        type: 'SAVE_RECORD',
        payload: { follow_up_appointments: updatedApts }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[rescheduleFollowUp] Storage write failed:', tx.error);
      return false;
    }

    setSavedPatients(tx.committedPatientsList);
    if (targetPatient.patient.id === patient.id) {
      setFollowUpAppointments(updatedApts);
    }
    return true;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  const cancelFollowUp = useCallback((appointmentId: string, reason?: string): boolean => {
    if (!appointmentId) return false;

    const isCurrent = followUpAppointments.some(a => a.appointment_id === appointmentId || a.id === appointmentId);
    let targetPatient: PatientRecord | undefined;

    if (isCurrent) {
      targetPatient = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
    } else {
      targetPatient = savedPatients.find(p => (p.follow_up_appointments || []).some(a => a.appointment_id === appointmentId || a.id === appointmentId));
    }

    if (!targetPatient) {
      console.error('[cancelFollowUp] Target patient/appointment not found:', appointmentId);
      return false;
    }

    const apt = (targetPatient.follow_up_appointments || []).find(a => a.appointment_id === appointmentId || a.id === appointmentId);
    if (!apt) return false;
    if (apt.status === 'cancelled' || apt.status === 'completed') {
      console.error(`[cancelFollowUp] Cannot cancel ${apt.status} appointment:`, appointmentId);
      return false;
    }

    const updatedApt: FollowUpAppointment = {
      ...apt,
      status: 'cancelled',
      cancellation_reason: reason || 'Cancelled by clinician'
    };
    const updatedApts = (targetPatient.follow_up_appointments || []).map(a => 
      (a.appointment_id === appointmentId || a.id === appointmentId) ? updatedApt : a
    );

    // Persist FIRST before mutating React state
    const tx = savePatientTransaction({
      currentRecord: targetPatient,
      storageEngine: safeStorage,
      action: {
        type: 'SAVE_RECORD',
        payload: { follow_up_appointments: updatedApts }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[cancelFollowUp] Storage write failed:', tx.error);
      return false;
    }

    setSavedPatients(tx.committedPatientsList);
    if (targetPatient.patient.id === patient.id) {
      setFollowUpAppointments(updatedApts);
    }
    return true;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  const completeFollowUp = useCallback((appointmentId: string, actualVisitId?: string): boolean => {
    if (!appointmentId) return false;

    const isCurrent = followUpAppointments.some(a => a.appointment_id === appointmentId || a.id === appointmentId);
    let targetPatient: PatientRecord | undefined;

    if (isCurrent) {
      targetPatient = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
    } else {
      targetPatient = savedPatients.find(p => (p.follow_up_appointments || []).some(a => a.appointment_id === appointmentId || a.id === appointmentId));
    }

    if (!targetPatient) {
      console.error('[completeFollowUp] Target patient/appointment not found:', appointmentId);
      return false;
    }

    const apt = (targetPatient.follow_up_appointments || []).find(a => a.appointment_id === appointmentId || a.id === appointmentId);
    if (!apt) return false;
    if (apt.status === 'cancelled') {
      console.error('[completeFollowUp] Cannot complete cancelled appointment:', appointmentId);
      return false;
    }

    let visitIdToLink = actualVisitId || apt.actual_visit_id;
    if (!visitIdToLink && targetPatient.patient.id === patient.id) {
      visitIdToLink = currentVisit?.visit_id || currentVisit?.id;
    }

    // Prevent cross-patient linkage: verify visit belongs to target patient
    if (visitIdToLink) {
      const visitBelongsToPatient = (targetPatient.clinical_visits || []).some(
        v => (v.visit_id === visitIdToLink || v.id === visitIdToLink) && v.patient_id === targetPatient.patient.id
      );
      if (!visitBelongsToPatient) {
        console.error(`[completeFollowUp] Cross-patient linkage rejected: visit ${visitIdToLink} does not belong to patient ${targetPatient.patient.id}`);
        return false;
      }
    }

    const updatedApt: FollowUpAppointment = {
      ...apt,
      status: 'completed',
      actual_visit_id: visitIdToLink || apt.actual_visit_id,
      completed_visit_id: visitIdToLink || apt.actual_visit_id
    };
    const updatedApts = (targetPatient.follow_up_appointments || []).map(a => 
      (a.appointment_id === appointmentId || a.id === appointmentId) ? updatedApt : a
    );

    // Persist FIRST before mutating React state
    const tx = savePatientTransaction({
      currentRecord: targetPatient,
      storageEngine: safeStorage,
      action: {
        type: 'SAVE_RECORD',
        payload: { follow_up_appointments: updatedApts }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[completeFollowUp] Storage write failed:', tx.error);
      return false;
    }

    setSavedPatients(tx.committedPatientsList);
    if (targetPatient.patient.id === patient.id) {
      setFollowUpAppointments(updatedApts);
    }
    return true;
  }, [patient, currentVisit, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  // FIX 1: Atomic Consultation Creation & Appointment Linkage
  const startFollowUpConsultation = useCallback((appointmentId: string, targetPatientId: string): ClinicalVisit | null => {
    if (!appointmentId || !targetPatientId) {
      console.error('[startFollowUpConsultation] Missing appointmentId or targetPatientId');
      return null;
    }

    // 1. Flush/save active patient if switching away to another patient, preventing unsaved data loss
    let freshSavedPatients = savedPatients;
    const isDifferentPatient = Boolean(patient && patient.id && patient.id !== targetPatientId);

    if (isDifferentPatient) {
      const activeRecordToFlush: PatientRecord = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
      const flushTx = savePatientTransaction({
        currentRecord: activeRecordToFlush,
        storageEngine: safeStorage,
        action: { type: 'SAVE_RECORD' },
        savedPatientsList: savedPatients
      });
      if (!flushTx.success) {
        console.error('[startFollowUpConsultation] Failed to save active patient before switching:', flushTx.error);
        return null; // A failed save prevents unsafe switching and visit creation!
      }
      freshSavedPatients = flushTx.committedPatientsList;
    }

    // 2. Locate target patient record
    let targetRecord: PatientRecord | undefined;
    if (!isDifferentPatient) {
      targetRecord = {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient,
        visits,
        clinical_visits: clinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: visitSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      };
    } else {
      targetRecord = freshSavedPatients.find(p => p.patient.id === targetPatientId);
    }

    if (!targetRecord) {
      console.error('[startFollowUpConsultation] Target patient record not found:', targetPatientId);
      return null;
    }

    // 3. Execute authoritative atomic transaction for consultation creation & appointment linkage
    const tx = savePatientTransaction({
      currentRecord: targetRecord,
      storageEngine: safeStorage,
      action: {
        type: 'START_CONSULTATION_FOR_APPOINTMENT',
        payload: {
          appointmentId,
          visitType: 'routine_followup',
          notes: `Follow-up from appointment ${appointmentId}`
        }
      },
      savedPatientsList: freshSavedPatients
    });

    if (!tx.success || !tx.newVisit) {
      console.error('[startFollowUpConsultation] Transaction failed:', tx.error);
      return null;
    }

    // 4. Update React state ONLY after persistence succeeds!
    setSavedPatients(tx.committedPatientsList);
    safeStorage.setItem('shuddho_active_patient_id', targetPatientId);

    setPatient(tx.committedRecord.patient);
    setVisits(tx.committedRecord.visits || []);
    setClinicalVisits(tx.committedRecord.clinical_visits || []);
    setCurrentVisit(tx.newVisit);
    setFollowUpAppointments(tx.committedRecord.follow_up_appointments || []);
    setVisitSnapshots(tx.committedRecord.visit_snapshots || []);
    setProgressReports(tx.committedRecord.progress_reports || []);
    setCurrentProgressReport(tx.committedRecord.progress_reports?.[0] || null);
    setDietChart(tx.committedRecord.current_diet_chart || []);
    setWeeklyDietPlan(null);
    setActiveDayNumber(1);
    if (tx.committedRecord.current_supplements && tx.committedRecord.current_supplements.length > 0) {
      setCandidateSupplements(tx.committedRecord.current_supplements);
    }
    setCurrentClinicalAssessment(null);
    setSelectedReportVisitId(null);
    setPreviewP2AnalysisResult(null);
    invalidateP2Approval(`Follow-up consultation started: ${tx.newVisit.visit_id}`);

    return tx.newVisit;
  }, [patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients, invalidateP2Approval]);

  // Dedicated Follow-Up Visit Recording (Atomic Transaction & Snapshot)
  const logFollowUpConsultation = useCallback((payload: {
    weight_kg: number;
    waist_cm: number;
    whtr?: number;
    bristol_stool: number;
    energy_score: number;
    symptom_relief_pct: number;
    clinical_observations?: string;
    notes?: string;
  }): boolean => {
    const today = getDhakaTodayDateString();
    const isCurrentlyBaseline = !currentVisit || currentVisit.is_baseline || currentVisit.visit_type === 'baseline_consultation';

    let followUpVisit: ClinicalVisit;
    let nextClinicalVisits: ClinicalVisit[];

    if (isCurrentlyBaseline) {
      const followUpVisitId = generateCollisionResistantId(`vis_${patient.id}`);
      followUpVisit = {
        visit_id: followUpVisitId,
        id: followUpVisitId,
        patient_id: patient.id,
        visit_number: (clinicalVisits.length || 0) + 1,
        visit_type: 'routine_followup',
        visit_date: today,
        created_at: new Date().toISOString(),
        status: 'completed',
        notes: payload.notes || 'Routine follow-up consultation logged.',
        clinical_notes: payload.notes,
        clinical_summary: payload.clinical_observations,
        is_baseline: false
      };
      nextClinicalVisits = [...clinicalVisits, followUpVisit];
    } else {
      followUpVisit = currentVisit;
      nextClinicalVisits = clinicalVisits;
    }

    const targetVisitId = followUpVisit.visit_id || followUpVisit.id || generateCollisionResistantId(`vis_${patient.id}`);

    // Create the follow-up snapshot using the explicit observation payload
    const followUpSnapshot = createClinicalSnapshot({
      patient: { ...patient, current_visit_id: targetVisitId },
      visitId: targetVisitId,
      visitType: 'routine_followup',
      isBaseline: false,
      approvalStatus: 'draft',
      clinicalObservationsPayload: {
        weight_kg: payload.weight_kg,
        waist_cm: payload.waist_cm,
        whtr: payload.whtr,
        bristol_stool_score: payload.bristol_stool,
        energy_score: payload.energy_score,
        notes: payload.notes
      }
    });

    const nextSnapshots = appendSnapshotWithRevisionPolicy(visitSnapshots, followUpSnapshot);

    const newLongitudinalVisit: LongitudinalVisit = {
      visit_id: targetVisitId,
      visit_date: today,
      phase: patient.current_phase || 1,
      weight_kg: payload.weight_kg,
      waist_cm: payload.waist_cm,
      whtr: payload.whtr || (patient.height_cm > 0 ? Math.round((payload.waist_cm / patient.height_cm) * 100) / 100 : 0),
      bristol_stool: payload.bristol_stool,
      energy_score: payload.energy_score,
      symptom_relief_pct: payload.symptom_relief_pct,
      clinical_observations: payload.clinical_observations,
      notes_bn: payload.notes || 'নিয়মিত ফলো-আপ ভিজিট সম্পন্ন; সাধারণ স্বাস্থ্য অগ্রগতি রেকর্ড করা হয়েছে।',
      notes_en: payload.notes || 'Routine follow-up consultation logged.'
    };
    const nextVisits = [...visits, newLongitudinalVisit];

    const updatedPatient: PatientProfile = {
      ...patient,
      current_visit_id: targetVisitId,
      weight_kg: payload.weight_kg,
      waist_cm: payload.waist_cm,
      gut_profile: {
        ...patient.gut_profile,
        bristol_stool_score: payload.bristol_stool,
        energy_score: payload.energy_score
      }
    };

    const tx = savePatientTransaction({
      currentRecord: {
        schema_version: CURRENT_SCHEMA_VERSION,
        patient: updatedPatient,
        visits: nextVisits,
        clinical_visits: nextClinicalVisits,
        follow_up_appointments: followUpAppointments,
        visit_snapshots: nextSnapshots,
        progress_reports: progressReports,
        current_diet_chart: dietChart,
        current_supplements: candidateSupplements,
        timeline: dniResult.timeline,
        updated_at: new Date().toISOString()
      },
      storageEngine: safeStorage,
      action: { type: 'SAVE_RECORD' },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('[Follow-Up Save Error] Transaction failed:', tx.error);
      return false;
    }

    setClinicalVisits(nextClinicalVisits);
    setCurrentVisit(followUpVisit);
    setVisitSnapshots(nextSnapshots);
    setVisits(nextVisits);
    setPatient(updatedPatient);
    setSavedPatients(tx.committedPatientsList);
    invalidateP2Approval(`Follow-up visit logged: ${targetVisitId}`);
    return true;
  }, [currentVisit, patient, clinicalVisits, visitSnapshots, visits, followUpAppointments, progressReports, dietChart, candidateSupplements, dniResult.timeline, savedPatients, invalidateP2Approval]);

  // Visit Snapshots
  const captureVisitSnapshot = useCallback((
    isBaseline: boolean = false, 
    amendmentReason?: string,
    clinicalObservationsPayload?: ClinicalObservationsPayload
  ): ClinicalVisitSnapshot => {
    const visitId = patient.current_visit_id || currentVisit?.visit_id || currentVisit?.id || generateCollisionResistantId(`vis_${patient.id}`);
    const snapshot = createClinicalSnapshot({
      patient,
      visitId,
      visitType: currentVisit?.visit_type || (isBaseline ? 'baseline_consultation' : 'routine_followup'),
      isBaseline,
      approvalStatus: p2AnalysisResult?.report?.isApproved ? 'approved' : 'draft',
      approvedBy: p2AnalysisResult?.report?.approvedBy,
      relatedAssessmentId: currentClinicalAssessment?.assessment_id,
      amendmentReason,
      clinicalSafetyEvaluation,
      p2AnalysisResult,
      clinicalObservationsPayload
    });

    setVisitSnapshots(prev => appendSnapshotWithRevisionPolicy(prev, snapshot));

    // When explicit observations are provided and it relates to current visit, update active patient profile
    if (clinicalObservationsPayload && (visitId === patient.current_visit_id || !patient.current_visit_id)) {
      setPatient(prev => ({
        ...prev,
        weight_kg: clinicalObservationsPayload.weight_kg ?? prev.weight_kg,
        waist_cm: clinicalObservationsPayload.waist_cm ?? prev.waist_cm,
        gut_profile: {
          ...prev.gut_profile,
          bloating: clinicalObservationsPayload.bloating_severity ?? prev.gut_profile.bloating,
          acid_reflux_hypoacidity: clinicalObservationsPayload.acid_reflux_present ?? prev.gut_profile.acid_reflux_hypoacidity,
          bristol_stool_score: clinicalObservationsPayload.bristol_stool_score ?? prev.gut_profile.bristol_stool_score,
          energy_score: clinicalObservationsPayload.energy_score ?? prev.gut_profile.energy_score
        }
      }));
    }

    return snapshot;
  }, [patient, currentVisit, p2AnalysisResult, currentClinicalAssessment, clinicalSafetyEvaluation]);

  // Longitudinal Progress Reports
  const generateProgressReport = useCallback((
    baselineVisitId: string,
    comparisonVisitId: string,
    comparisonMode: 'baseline_vs_current' | 'previous_vs_current' | 'selected_pair' | 'trend_series' = 'baseline_vs_current'
  ): ComparativeProgressReport | null => {
    if (baselineVisitId === comparisonVisitId) {
      console.warn('[ProgressReport] Comparison rejected: baseline and comparison visit are identical');
      return null;
    }

    const baselineSnap = getLatestVisitSnapshot(visitSnapshots, baselineVisitId);
    const compSnap = getLatestVisitSnapshot(visitSnapshots, comparisonVisitId);

    if (!baselineSnap) {
      console.warn('[ProgressReport] Comparison rejected: missing baseline snapshot for visit', baselineVisitId);
      return null;
    }

    if (!compSnap) {
      console.warn('[ProgressReport] Comparison rejected: missing comparison snapshot for visit', comparisonVisitId);
      return null;
    }

    // Cross-patient contamination check
    if (baselineSnap.patient_id !== patient.id || compSnap.patient_id !== patient.id) {
      console.error('[ProgressReport] Cross-patient contamination detected between snapshots and patient profile');
      return null;
    }

    const mode = comparisonMode === 'selected_pair' ? 'selected_vs_selected' : (comparisonMode === 'trend_series' ? 'multi_visit_trend' : comparisonMode);
    const analysis = executeLongitudinalComparison({
      patient,
      baselineSnapshot: baselineSnap,
      comparisonSnapshot: compSnap,
      comparisonMode: mode,
      allSnapshots: visitSnapshots,
    });

    const report = buildComparativeProgressReport({
      patient,
      baselineSnapshot: baselineSnap,
      comparisonSnapshot: compSnap,
      analysis,
    });

    setCurrentProgressReport(report);
    setProgressReports(prev => [report, ...prev.filter(r => r.report_id !== report.report_id)]);
    return report;
  }, [visitSnapshots, patient]);

  const selectProgressReport = useCallback((reportId: string) => {
    const match = progressReports.find(r => r.report_id === reportId);
    if (match) {
      setCurrentProgressReport(match);
    }
  }, [progressReports]);

  const approveProgressReport = useCallback((reportId: string, clinicianId: string, notes?: string): boolean => {
    if (!validateClinicianCredentials(clinicianId)) {
      console.warn('Progress report approval rejected: Invalid licensed clinician ID.');
      return false;
    }
    const trimmed = clinicianId.trim();

    const targetReport = progressReports.find(r => r.report_id === reportId);
    if (!targetReport) {
      console.warn('Progress report approval rejected: Target report not found:', reportId);
      return false;
    }

    const timestamp = new Date().toISOString();
    const updatedReport: ComparativeProgressReport = {
      ...targetReport,
      is_approved: true,
      approved_by: trimmed,
      approval_date: timestamp,
      sectionL_nutritionistReview: {
        ...targetReport.sectionL_nutritionistReview,
        status: 'fully_approved',
        reviewing_nutritionist: trimmed,
        review_date: timestamp.split('T')[0],
        notes: notes || targetReport.sectionL_nutritionistReview?.notes || '',
      },
      section_l_clinician_signoff: {
        is_approved: true,
        clinician_name: trimmed,
        signoff_date: timestamp.split('T')[0],
        notes: notes || targetReport.section_l_clinician_signoff?.notes || ''
      }
    };

    const updatedReports = progressReports.map(r => r.report_id === reportId ? updatedReport : r);

    const currentRecord: PatientRecord = {
      schema_version: CURRENT_SCHEMA_VERSION,
      patient,
      visits,
      clinical_visits: clinicalVisits,
      follow_up_appointments: followUpAppointments,
      visit_snapshots: visitSnapshots,
      progress_reports: updatedReports,
      current_diet_chart: dietChart,
      current_supplements: candidateSupplements,
      timeline: dniResult.timeline,
      updated_at: new Date().toISOString()
    };

    const tx = savePatientTransaction({
      currentRecord,
      storageEngine: safeStorage,
      action: {
        type: 'SAVE_RECORD',
        payload: { progress_reports: updatedReports }
      },
      savedPatientsList: savedPatients
    });

    if (!tx.success) {
      console.error('Failed to persist progress report approval into patient aggregate:', tx.error);
      return false;
    }

    const storageKey = `shuddho_progress_report_${patient.id}_${reportId}`;
    const persisted = safeStorage.setItem(storageKey, updatedReport);
    if (!persisted) {
      console.error('Failed to persist progress report approval with write-back verification');
      // Roll back the aggregate record to preserve multi-key atomicity
      safeStorage.setItem('shuddho_saved_patients', savedPatients);
      return false;
    }

    setSavedPatients(tx.committedPatientsList);
    setProgressReports(updatedReports);
    if (currentProgressReport && currentProgressReport.report_id === reportId) {
      setCurrentProgressReport(updatedReport);
    }

    return true;
  }, [progressReports, currentProgressReport, patient, visits, clinicalVisits, followUpAppointments, visitSnapshots, dietChart, candidateSupplements, dniResult.timeline, savedPatients]);

  const loadDemoPatient = useCallback(() => {
    const seed = createInitialSeedPatient();
    const baseVisitId = `vis_${seed.id}_initial`;
    const followUpVisitId = `vis_${seed.id}_fup1`;
    const today = getDhakaTodayDateString();

    const visit1: ClinicalVisit = {
      visit_id: baseVisitId,
      id: baseVisitId,
      patient_id: seed.id,
      visit_number: 1,
      visit_type: 'baseline_consultation',
      visit_date: '2026-10-15',
      created_at: '2026-10-15T10:00:00Z',
      status: 'completed',
      clinical_summary: 'Initial consultation: MetS, T2D, Hypothyroid, Fatty Liver.'
    };

    const visit2: ClinicalVisit = {
      visit_id: followUpVisitId,
      id: followUpVisitId,
      patient_id: seed.id,
      visit_number: 2,
      visit_type: 'routine_followup',
      visit_date: today,
      created_at: new Date().toISOString(),
      status: 'in_progress',
      notes: '1-Month Follow-Up: Reviewing symptom relief, Bristol stool improvement, and weight reduction.'
    };

    const apptToday: FollowUpAppointment = {
      appointment_id: `apt_${seed.id}_01`,
      id: `apt_${seed.id}_01`,
      patient_id: seed.id,
      scheduled_date: today,
      scheduled_time: '11:00 AM',
      reason: '1-Month Dietary Compliance and Glycemic Review',
      reason_en: '1-Month Dietary Compliance and Glycemic Review',
      reason_bn: '১ মাস পর খাদ্যতালিকা অনুসরণ ও রক্তে শর্করার মাত্রা পর্যালোচনা',
      appointment_type: 'routine_followup',
      status: 'due_today',
      created_at: '2026-10-15T10:30:00Z'
    };

    const seedPatient: PatientProfile = {
      ...seed,
      current_visit_id: followUpVisitId,
      visit_date: today
    };

    const snap1: ClinicalVisitSnapshot = {
      snapshot_id: `snap_${seed.id}_initial`,
      visit_id: baseVisitId,
      patient_id: seed.id,
      visit_date: '2026-10-15',
      created_at: '2026-10-15T10:15:00Z',
      is_baseline: true,
      anthropometrics: {
        weight_kg: 78,
        height_cm: seed.height_cm,
        bmi: 33.8,
        waist_cm: 94,
        whtr: 0.62
      },
      biomarkers: {
        hba1c: 7.4,
        fasting_blood_glucose: 126,
        tsh: 4.2
      },
      gut_metrics: {
        bristol_stool_score: 2,
        energy_score: 4,
        bloating_severity: 3
      },
      symptoms: {
        bristol_stool: 2,
        energy_score: 4
      }
    };

    const snap2: ClinicalVisitSnapshot = {
      snapshot_id: `snap_${seed.id}_fup1`,
      visit_id: followUpVisitId,
      patient_id: seed.id,
      visit_date: today,
      created_at: new Date().toISOString(),
      is_baseline: false,
      anthropometrics: {
        weight_kg: 74,
        height_cm: seed.height_cm,
        bmi: 32.0,
        waist_cm: 90,
        whtr: 0.59
      },
      biomarkers: {
        hba1c: 6.8,
        fasting_blood_glucose: 114,
        tsh: 3.8
      },
      gut_metrics: {
        bristol_stool_score: 4,
        energy_score: 7,
        bloating_severity: 1
      },
      symptoms: {
        bristol_stool: 4,
        energy_score: 7
      }
    };

    const freshTrafficLight = resolveConflicts(
      allFoods,
      seedPatient.selected_conditions,
      allMedicines.filter(m => seedPatient.active_medications.includes(m.id)),
      seedPatient.confirmed_allergies,
      seedPatient.clinician_disallowed_foods,
      seedPatient.clinician_disallowed_tags,
      seedPatient.current_phase
    );
    const demoDietChart = buildAutoScaledDietChart(seedPatient, allFoods, freshTrafficLight);

    const demoVisits: LongitudinalVisit[] = [
      {
        visit_id: baseVisitId,
        visit_date: '2026-10-15',
        phase: 1,
        weight_kg: 78,
        waist_cm: 94,
        whtr: 0.62,
        bristol_stool: 2,
        energy_score: 4,
        symptom_relief_pct: 0
      },
      {
        visit_id: followUpVisitId,
        visit_date: today,
        phase: 1,
        weight_kg: 74,
        waist_cm: 90,
        whtr: 0.59,
        bristol_stool: 4,
        energy_score: 7,
        symptom_relief_pct: 60
      }
    ];

    const p2 = runP2Analysis(seedPatient);
    const demoWeeklyPlan = generateWeeklyDietPlan(
      seedPatient,
      allFoods,
      freshTrafficLight,
      p2.p3PlanningContext
    );

    const demoRecord: PatientRecord = {
      schema_version: 2,
      patient: seedPatient,
      visits: demoVisits,
      clinical_visits: [visit2, visit1],
      follow_up_appointments: [apptToday],
      visit_snapshots: [snap2, snap1],
      progress_reports: [],
      current_diet_chart: demoDietChart,
      weekly_diet_plan: demoWeeklyPlan,
      current_supplements: [],
      timeline: [],
      created_at: '2026-10-15T10:00:00Z',
      updated_at: new Date().toISOString()
    };

    // Commit demo patient to safeStorage so KPIs and tables reflect it immediately
    const existingList = safeStorage.getItem<PatientRecord[]>('shuddho_saved_patients') || [];
    const updatedList = [demoRecord, ...existingList.filter(p => p.patient.id !== seed.id)];
    safeStorage.setItem('shuddho_saved_patients', updatedList);
    safeStorage.setItem('shuddho_active_patient_id', seed.id);
    safeStorage.setItem(`shuddho_weekly_plan_${seed.id}_${followUpVisitId}`, demoWeeklyPlan);
    const demoWs = loadOrMigrateVisitWorkspace(seed.id, followUpVisitId, demoWeeklyPlan, safeStorage);
    const demoSave = saveWorkspaceRecordDurably(
      demoWs,
      'automatic',
      demoWeeklyPlan,
      { selectForPrescription: true },
      safeStorage
    );
    visitWorkspaceRef.current = demoSave.container;
    setVisitPrescriptionWorkspace(demoSave.container);
    setDietAuthoringModeState('automatic');
    setDietDeliveryModeState((demoWeeklyPlan.delivery_mode || 'structured') as ClinicalDeliveryMode);
    setPendingWorkspaceInitMode(null);

    const autoProtocol = generateAutomaticProtocolDraft(seedPatient);
    const demoR4Protocol: R4ProtocolStudioData = {
      ...autoProtocol,
      is_approved: true,
      approved_by: 'Dr. Shahriar Ahmed, Lead Nutritionist',
      approved_at: new Date().toISOString(),
      status: 'active',
      supplements: autoProtocol.supplements.map((s, idx) => ({
        ...s,
        approval_status: idx === 0 ? 'clinician_approved' : s.approval_status
      }))
    };

    // Persist demo R4 protocol under visit key BEFORE setPatient so loadProtocol useEffect does not overwrite it
    safeStorage.setItem(`shuddho_lifestyle_plan_${seed.id}_${followUpVisitId}`, demoR4Protocol);
    safeStorage.setItem(`shuddho_lifestyle_plan_${seed.id}`, demoR4Protocol);
    const demoR4Ws = loadOrInitializeProtocolSectionWorkspaces(seed.id, followUpVisitId, demoR4Protocol, safeStorage);
    r4SectionWorkspacesRef.current = demoR4Ws;
    setR4SectionWorkspaces(demoR4Ws);

    setPatient(seedPatient);
    setVisits(demoVisits);
    setClinicalVisits([visit2, visit1]);
    setCurrentVisit(visit2);
    setFollowUpAppointments([apptToday]);
    setVisitSnapshots([snap2, snap1]);
    setProgressReports([]);
    setSavedPatients(updatedList);
    setDietChart(demoDietChart);
    setWeeklyDietPlan(demoSave.record?.plan || demoWeeklyPlan);
    setActiveDayNumber(1);
    setR5Medications((seedPatient.medication_records || []).map(normalizeMedicationRecord));
    setR4Protocol(demoR4Protocol);

    setP2AnalysisResult(p2);
    setCurrentClinicalAssessment(null);
    setSelectedReportVisitId(null);
    setPreviewP2AnalysisResult(null);
  }, [allFoods, allMedicines]);

  const selectedClinicalWeeklyPlan = useMemo<WeeklyDietPlan | null>(() => {
    const selectedRec = getSelectedClinicalWorkspaceRecord(visitPrescriptionWorkspace);
    if (selectedRec?.plan) return selectedRec.plan;
    return weeklyDietPlan;
  }, [visitPrescriptionWorkspace, weeklyDietPlan]);

  const workspaceStatusBadges = useMemo(() => {
    return getAllWorkspaceStatusBadges(visitPrescriptionWorkspace, {
      [dietAuthoringMode]: isDietPlanDirty
    });
  }, [visitPrescriptionWorkspace, dietAuthoringMode, isDietPlanDirty]);

  const workflowOrchestrator = useMemo<ClinicalWorkflowOrchestratorState>(() => {
    return evaluateClinicalWorkflowOrchestrator({
      patient,
      currentVisit,
      clinicalVisits,
      r5Pathways,
      r5Medications,
      r5NutritionContract,
      p2AnalysisResult,
      clinicalSafetyEvaluation,
      weeklyDietPlan: selectedClinicalWeeklyPlan,
      activeFlexibleRx,
      isDietPlanDirty,
      r4Protocol,
      isR4ProtocolDirty,
      activeR9Config,
      activeHousehold,
      recipeRecoveryRequired,
      reportReleaseGate,
      progressReportsCount: progressReports.length
    });
  }, [
    patient,
    currentVisit,
    clinicalVisits,
    r5Pathways,
    r5Medications,
    r5NutritionContract,
    p2AnalysisResult,
    clinicalSafetyEvaluation,
    selectedClinicalWeeklyPlan,
    selectedClinicalR9Config,
    selectedClinicalFlexibleRx,
    activeFlexibleRx,
    isDietPlanDirty,
    r4Protocol,
    isR4ProtocolDirty,
    activeR9Config,
    activeHousehold,
    recipeRecoveryRequired,
    reportReleaseGate,
    progressReports.length
  ]);

  useEffect(() => {
    const targetVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || '';
    if (!patient?.id || !targetVisitId) {
      setFinalApprovalSnapshot(null);
      return;
    }
    const loaded = loadPersistedFinalPrescriptionSnapshot(safeStorage, patient.id, targetVisitId);
    setFinalApprovalSnapshot(loaded.integrityValid ? loaded.snapshot : null);
  }, [patient?.id, currentVisit?.visit_id, currentVisit?.id, patient?.current_visit_id]);

  const activeR16VisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || 'default_visit';
  const [r10RecordState, setR10RecordState] = useState<LongitudinalPatientRecord>(() =>
    loadOrMigrateLongitudinalPatient(patient, safeStorage as FinalApprovalStorageAdapter).record
  );

  useEffect(() => {
    if (!patient?.id) return;
    setR10RecordState(loadOrMigrateLongitudinalPatient(patient, safeStorage as FinalApprovalStorageAdapter).record);
  }, [patient?.id]);

  const [sharedEvidenceOverrides, setSharedEvidenceOverrides] = useState<Record<string, EvidenceRevisionEntry[]>>(
    () => loadSharedEvidenceOverrides(safeStorage).overrides
  );
  const [r16PersistedState, setR16PersistedState] = useState<R16PersistedState>(() => {
    const loaded = loadR16PersistedState(patient?.id || 'default', activeR16VisitId, safeStorage);
    return loaded.state;
  });

  useEffect(() => {
    if (!patient?.id) return;
    const loaded = loadR16PersistedState(patient.id, activeR16VisitId, safeStorage);
    setR16PersistedState(loaded.state);
  }, [patient?.id, activeR16VisitId]);

  const recoverCorruptedR16State = useCallback(() => {
    if (!patient?.id) return { ok: false, error: 'Active patient required.' };
    if (!currentClinician?.name && !currentClinician?.id) {
      return { ok: false, error: 'Authorized clinician sign-in is required to recover corrupted R16 state.' };
    }
    const res = clearCorruptedR16StateWithAudit(patient.id, activeR16VisitId, safeStorage);
    if (!res.ok) return { ok: false, error: res.error };
    setR16PersistedState(res.state);
    return { ok: true };
  }, [patient?.id, activeR16VisitId, currentClinician]);

  const executeApproveFinalPatientPrescription = useCallback((opts?: {
    clinicianId?: string;
    notes?: string;
    nextWeeklyPlan?: WeeklyDietPlan | null;
    nextFlexibleRx?: R9FlexiblePrescriptionSnapshot | null;
    nextR4Protocol?: R4ProtocolStudioData | null;
    nextP2Approved?: boolean;
  }): { ok: boolean; error?: string; snapshot?: FinalPrescriptionSnapshot } => {
    const targetVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || '';
    if (!patient?.id || !targetVisitId) {
      return { ok: false, error: 'Active patient and consultation visit are required before final approval.' };
    }
    const liveICIResponse=buildICIResponseReview(safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id)),patient.id,targetVisitId,getDhakaTodayDateString());
    const assessmentICIResponse=p2AnalysisResult?.patientId===patient.id&&p2AnalysisResult.visitId===targetVisitId?p2AnalysisResult.iciResponseReview:undefined;
    if(liveICIResponse.status==='invalid'||((liveICIResponse.status==='available'||assessmentICIResponse?.status==='available')&&responseSignature(liveICIResponse)!==responseSignature(assessmentICIResponse)))return {ok:false,error:'Longitudinal response changed or requires reconciliation. Re-run and approve the current integrated assessment.'};
    const wsRecovery = recoverInterruptedWorkspaceWrite(patient.id, targetVisitId, safeStorage);
    if (visitPrescriptionWorkspace?.unresolved_recovery || wsRecovery.unresolved) {
      return { ok: false, error: 'Unresolved prescription workspace recovery state detected; final prescription release is blocked until resolved.' };
    }
    if (loadR17DecisionsState(patient.id, targetVisitId, safeStorage).corrupted) return { ok: false, error: 'R17 decision recovery required before final approval.' };
    const liveR16Loaded = loadR16PersistedState(patient.id, targetVisitId, safeStorage);
    if (liveR16Loaded.corrupted || r16PersistedState.corrupted_recovery_required) {
      return {
        ok: false,
        error: liveR16Loaded.corruptionReason || r16PersistedState.corrupted_reason || 'Corrupted R16 safety persistence state requires recovery before final release.',
      };
    }
    const blockingR10Triggers = (r10RecordState?.reassessment_findings || []).filter(
      f =>
        f.visit_id === targetVisitId &&
        (f.resolution_status === 'unresolved' || f.resolution_status === 'deferred') &&
        (f.approval_impact === 'block_release' || f.approval_impact === 'stale_prescription')
    );
    if (blockingR10Triggers.length > 0) {
      return {
        ok: false,
        error: `Unresolved R10 smart reassessment finding(s) block final release: ${blockingR10Triggers.map(t => t.trigger_type).join(', ')}`,
      };
    }
    const effectivePatient: PatientProfile = opts?.nextWeeklyPlan
      ? { ...patient, is_diet_plan_dirty: false }
      : patient;
    const effectiveDietDirty = opts?.nextWeeklyPlan ? false : isDietPlanDirty;
    const effectiveProtoDirty = opts?.nextR4Protocol ? false : isR4ProtocolDirty;
    const effectiveWeekly = opts?.nextWeeklyPlan !== undefined ? opts.nextWeeklyPlan : selectedClinicalWeeklyPlan;
    const effectiveFlex = opts?.nextFlexibleRx !== undefined ? opts.nextFlexibleRx : selectedClinicalFlexibleRx;
    const effectiveR9Cfg = selectedClinicalR9Config;
    const effectiveProto = opts?.nextR4Protocol !== undefined ? opts.nextR4Protocol : r4Protocol;
    const labAssessmentKey = `shuddho_assessment_${patient.id}_${targetVisitId || 'default_visit'}`;
    const storedStructuredLabs = safeStorage.getItem<any>(labAssessmentKey)?.labEntries;
    const effectiveR7LabSummary = evaluateR7LaboratoryIntelligence({
      patient: effectivePatient,
      visitId: targetVisitId,
      structuredEntries: storedStructuredLabs
    });

    // E04: Recompute R16 clinical uncertainty at exact approval boundary (zero stale closure)
    const liveR16Uncertainty = evaluateClinicalUncertainty({
      patient: effectivePatient,
      visitId: targetVisitId,
      workspaceId: effectiveWeekly?.workspace_id || effectiveR9Cfg?.workspace_id,
      weeklyDietPlan: effectiveWeekly,
      flexiblePrescription: effectiveFlex,
      r4Protocol: effectiveProto,
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r9Config: effectiveR9Cfg,
      r7LabSummary: effectiveR7LabSummary,
      patientRecipeHistory,
      longitudinalRecord: r10RecordState,
      savedReconciliations: liveR16Loaded.state.uncertainty_reconciliations,
      evidenceLifecycleOverrides: sharedEvidenceOverrides,
      foodPool: allFoods,
    });
    if (liveR16Uncertainty.has_blocking_uncertainty) {
      return {
        ok: false,
        error: liveR16Uncertainty.blocking_reasons_en[0] || 'Unresolved R16 clinical uncertainty prevents hard-constraint verification.',
      };
    }

    const relElig = validateReportReleaseEligibility({
      patient: effectivePatient,
      plan: effectiveWeekly?.days?.[0]?.meals || dietChart,
      weeklyDietPlan: effectiveWeekly,
      visit: currentVisit,
      expectedVisitId: targetVisitId,
      safetyEvaluation: clinicalSafetyEvaluation,
      isDietPlanDirty: effectiveDietDirty,
      r5NutritionContract,
      medications: r5Medications,
      r4Protocol: effectiveProto,
      supplements: candidateSupplements,
      isR4ProtocolDirty: effectiveProtoDirty,
      r9Config: effectiveR9Cfg,
      flexiblePrescription: effectiveFlex,
      patientRecipeHistory,
      recipeRecoveryRequired,
      r7LabSummary: effectiveR7LabSummary,
      structuredLabEntries: storedStructuredLabs
    });

    if (!relElig.isEligible) {
      return {
        ok: false,
        error: relElig.blockingReasons[0] || 'Final prescription release eligibility checks failed.'
      };
    }

    if (authState !== 'AUTHORIZED' || !currentClinician?.id || !currentClinician.name?.trim() || !['CLINICAL_DIRECTOR', 'TREATING_NUTRITIONIST'].includes(currentClinician.role)) {
      return { ok: false, error: 'An authenticated authorized nutritionist or clinical director is required to seal final prescriptions.' };
    }
    if (opts?.clinicianId && ![currentClinician.id, currentClinician.name].includes(opts.clinicianId.trim())) {
      return { ok: false, error: 'Caller clinician identity does not match authenticated clinician.' };
    }
    const clinicianName = currentClinician.name;

    const compiledProjection = buildPatientReportProjection({
      patient: effectivePatient,
      dietChart: effectiveWeekly?.days?.[0]?.meals || dietChart,
      weeklyDietPlan: effectiveWeekly,
      dniResult,
      trafficLight,
      visit: currentVisit,
      includeAllDays: true,
      isDietPlanDirty: effectiveDietDirty,
      releaseEligibility: relElig,
      r5NutritionContract,
      medications: r5Medications,
      r4Protocol: effectiveProto,
      candidateSupplements,
      r9Config: effectiveR9Cfg,
      r9PriceSnapshot,
      flexiblePrescription: effectiveFlex,
      r9Household: activeHousehold,
      patientRecipeHistory,
      recipeRecoveryRequired,
      r7LabSummary: effectiveR7LabSummary,
      structuredLabEntries: storedStructuredLabs,
      finalApprovalClinicianName: clinicianName || undefined
    });

    const recorded = recordFinalPrescriptionApprovalSnapshot({
      storage: safeStorage,
      patient: effectivePatient,
      visitId: targetVisitId,
      approvingClinician: {
        id: currentClinician?.id || clinicianName,
        name: clinicianName,
        role: currentClinician?.role,
        license_number: currentClinician?.license_number
      },
      notes: opts?.notes,
      weeklyDietPlan: effectiveWeekly,
      flexiblePrescription: effectiveFlex,
      r4Protocol: effectiveProto,
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r9Config: effectiveR9Cfg,
      r7LabSummary: effectiveR7LabSummary,
      patientRecipeHistory,
      releaseEligibility: relElig,
      r16UncertaintyAssessment: liveR16Uncertainty,
      longitudinalRecord: r10RecordState,
      evidenceLifecycleOverrides: sharedEvidenceOverrides,
      compiledPatientProjection: compiledProjection
    });

    if (!recorded.ok) {
      return { ok: false, error: recorded.error };
    }
    setFinalApprovalSnapshot(recorded.snapshot);
    return { ok: true, snapshot: recorded.snapshot };
  }, [
    authState,
    patient,
    currentVisit,
    isDietPlanDirty,
    isR4ProtocolDirty,
    selectedClinicalWeeklyPlan,
    selectedClinicalR9Config,
    selectedClinicalFlexibleRx,
    activeFlexibleRx,
    r4Protocol,
    dietChart,
    clinicalSafetyEvaluation,
    r5NutritionContract,
    r5Medications,
    candidateSupplements,
    activeR9Config,
    patientRecipeHistory,
    recipeRecoveryRequired,
    dniResult,
    trafficLight,
    r9PriceSnapshot,
    activeHousehold,
    currentClinician,
    r16PersistedState,
    sharedEvidenceOverrides,
    r10RecordState,
    allFoods,
    visitPrescriptionWorkspace
  ]);

  useEffect(() => {
    sealFinalSnapshotRef.current = executeApproveFinalPatientPrescription;
  }, [executeApproveFinalPatientPrescription]);

  const approveFinalPatientPrescription = useCallback(
    (clinicianId?: string, notes?: string) =>
      executeApproveFinalPatientPrescription({ clinicianId, notes }),
    [executeApproveFinalPatientPrescription]
  );

  // R10 Longitudinal Nutrition Intelligence & Adaptive Follow-up
  const saveR10LongitudinalRecord = useCallback((nextRecord: LongitudinalPatientRecord) => {
    if(nextRecord.patient_id!==patient.id)return {ok:false,error:'Foreign longitudinal record.'};
    const prior=safeStorage.getItem<LongitudinalPatientRecord>(getR10LongitudinalStorageKey(patient.id));
    if(prior?.corruption_detected)return {ok:false,error:'Longitudinal record recovery required.'};
    if((nextRecord.ici_food_responses!==undefined&&!Array.isArray(nextRecord.ici_food_responses))||(prior?.ici_food_responses!==undefined&&!Array.isArray(prior.ici_food_responses)))return {ok:false,error:'Malformed food response history; recovery required.'};
    const foodHistory=nextRecord.ici_food_responses||[];
    if(foodHistory.some(x=>!parseFoodResponse(x,patient.id,getDhakaTodayDateString()))||new Set(foodHistory.map(x=>x.id)).size!==foodHistory.length)return {ok:false,error:'Invalid or duplicate structured food response.'};
    if((prior?.ici_food_responses||[]).some(x=>!foodHistory.some(y=>y.id===x.id&&JSON.stringify(x)===JSON.stringify(y))))return {ok:false,error:'Existing food response history cannot be silently overwritten.'};
    try {
      const archive=archiveDisplacedExposures(patient.id,prior?.exposures||[],prior?.ici_archived_exposures||[],nextRecord.exposures);
      nextRecord={...nextRecord,ici_archived_exposures:archive};
    } catch(err){return {ok:false,error:err instanceof Error?err.message:'Exposure revision review required.'};}
    const activeVisitId=patient.current_visit_id||currentVisit?.visit_id||currentVisit?.id||'';
    const previousReview=buildICIResponseReview(prior,patient.id,activeVisitId,getDhakaTodayDateString());
    const nextReview=buildICIResponseReview(nextRecord,patient.id,activeVisitId,getDhakaTodayDateString());
    const res = saveLongitudinalPatientRecord(nextRecord, safeStorage as FinalApprovalStorageAdapter);
    if (res.ok) {
      setR10RecordState(res.record);
      if(responseSignature(previousReview)!==responseSignature(nextReview))invalidateP2Approval('Longitudinal response evidence changed; re-run integrated assessment.');
      return { ok: true };
    }
    return { ok: false, error: res.error };
  }, [patient,currentVisit,invalidateP2Approval]);

  const r10RevisionHistory = useMemo(() => {
    const targetVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || '';
    if (!patient?.id || !targetVisitId || typeof window === 'undefined') return [];
    return loadFinalPrescriptionRevisionHistory(safeStorage as FinalApprovalStorageAdapter, patient.id, targetVisitId);
  }, [patient?.id, currentVisit?.visit_id, currentVisit?.id, patient?.current_visit_id, finalApprovalSnapshot]);

  const createRevisedDraftFromHistoricalRevision = useCallback(
    (snapshot: FinalPrescriptionSnapshot) => {
      const targetVisitId = currentVisit?.visit_id || currentVisit?.id || patient?.current_visit_id || 'default_visit';
      const clinicianName = currentClinician?.name || currentClinician?.id || 'Clinician';
      const draftRes = createRevisedDraftFromHistoricalSnapshot({
        historicalSnapshot: snapshot,
        expectedPatientId: patient?.id,
        targetVisitId,
        clinicianId: clinicianName,
      });
      if (!draftRes.ok || (!draftRes.draftPlan && !draftRes.draftFlexibleRx)) {
        return { ok: false, error: draftRes.error };
      }

      if (draftRes.draftPlan && patient?.id) {
        const targetMode = draftRes.draftPlan.authoring_mode || 'automatic';
        const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
        const wsSave = saveWorkspaceRecordDurably(
          container,
          targetMode,
          draftRes.draftPlan,
          { isDirty: true, clinicianModified: true },
          safeStorage
        );
        if (!wsSave.success) {
          return { ok: false, error: wsSave.error || 'Failed to durably persist revised draft workspace.' };
        }
        visitWorkspaceRef.current = wsSave.container;
        setDietAuthoringModeState(targetMode);
        setWeeklyDietPlan(wsSave.record?.plan || draftRes.draftPlan);
      }

      if (draftRes.draftFlexibleRx && patient?.id && draftRes.targetWorkspaceId) {
        const flexKey = `${patient.id}__${targetVisitId}__${draftRes.targetWorkspaceId}`;
        const baseMap = safeStorage.getItem<Record<string, R9FlexiblePrescriptionSnapshot>>('shuddho_flexible_rx') || flexibleRxMap;
        const nextMap = { ...baseMap, [flexKey]: draftRes.draftFlexibleRx };
        if (!safeStorage.setItem('shuddho_flexible_rx', nextMap)) {
          return { ok: false, error: 'Failed to persist revised flexible prescription draft.' };
        }
        setFlexibleRxMap(nextMap);
      }
      return { ok: true };
    },
    [currentVisit, patient?.id, patient?.current_visit_id, currentClinician, getActiveWorkspaceContainer, flexibleRxMap]
  );

  // R16 Clinical Safety, Living Evidence & Uncertainty Intelligence
  const r16UncertaintyAssessment = useMemo<R16UncertaintyAssessment>(() => {
    return evaluateClinicalUncertainty({
      patient,
      visitId: activeR16VisitId,
      workspaceId: selectedClinicalWeeklyPlan?.workspace_id || selectedClinicalR9Config?.workspace_id,
      weeklyDietPlan: selectedClinicalWeeklyPlan,
      flexiblePrescription: selectedClinicalFlexibleRx,
      r4Protocol,
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r9Config: selectedClinicalR9Config,
      patientRecipeHistory,
      longitudinalRecord: r10RecordState,
      savedReconciliations: r16PersistedState.uncertainty_reconciliations,
      evidenceLifecycleOverrides: sharedEvidenceOverrides,
      foodPool: allFoods,
    });
  }, [
    patient,
    activeR16VisitId,
    selectedClinicalWeeklyPlan,
    selectedClinicalFlexibleRx,
    r4Protocol,
    r5Medications,
    r5NutritionContract,
    selectedClinicalR9Config,
    patientRecipeHistory,
    r10RecordState,
    r16PersistedState.uncertainty_reconciliations,
    sharedEvidenceOverrides,
    allFoods,
  ]);

  // R17 Advanced Nutrient Intelligence (U35–U39)
  const [r17DecisionsState, setR17DecisionsState] = useState<R17PersistedDecisionsState>(() => {
    return loadR17DecisionsState(patient?.id || 'default', activeR16VisitId, safeStorage).state;
  });
  const [r17DecisionsCorrupted, setR17DecisionsCorrupted] = useState<boolean>(false);

  useEffect(() => {
    if (!patient?.id) return;
    const loaded = loadR17DecisionsState(patient.id, activeR16VisitId, safeStorage);
    setR17DecisionsState(loaded.state);
    setR17DecisionsCorrupted(loaded.corrupted);
  }, [patient?.id, activeR16VisitId]);

  const previousR17Signature = useRef<{ scope: string; signature: R17IntegratedNutritionContract['dependency_graph']['snapshot_signature'] } | null>(null);
  const r17Scope = JSON.stringify([patient.id, activeR16VisitId, selectedClinicalWeeklyPlan?.workspace_id || selectedClinicalR9Config?.workspace_id || 'ws_auto']);
  const r17Contract = useMemo<R17IntegratedNutritionContract>(() => {
    return buildR17IntegratedNutritionContract({
      patient,
      visitId: activeR16VisitId,
      workspaceId: selectedClinicalWeeklyPlan?.workspace_id || selectedClinicalR9Config?.workspace_id || 'ws_auto',
      pathwayIds: (r5Pathways?.selected_pathways || []) as ExpandedClinicalPathwayId[],
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r4Protocol,
      weeklyDietPlan: selectedClinicalWeeklyPlan,
      longitudinalRecord: r10RecordState,
      r16UncertaintyAssessment: r16UncertaintyAssessment,
      r16State: r16PersistedState,
      sharedEvidenceOverrides,
      decisionsState: r17DecisionsCorrupted ? undefined : r17DecisionsState,
      previousSignature: previousR17Signature.current?.scope === r17Scope ? previousR17Signature.current.signature : undefined,
      foods: allFoods,
    });
  }, [
    patient,
    activeR16VisitId,
    selectedClinicalWeeklyPlan,
    selectedClinicalR9Config,
    r5Pathways?.selected_pathways,
    r5Medications,
    r5NutritionContract,
    r4Protocol,
    r10RecordState,
    r16UncertaintyAssessment,
    r16PersistedState,
    sharedEvidenceOverrides,
    r17DecisionsState,
    r17DecisionsCorrupted,
    r17Scope,
    allFoods,
  ]);
  useEffect(() => {
    if (previousR17Signature.current?.scope !== r17Scope) previousR17Signature.current = { scope: r17Scope, signature: r17Contract.dependency_graph.snapshot_signature };
  }, [r17Scope, r17Contract.dependency_graph.snapshot_signature]);

  const overrideR17NutrientPriority = useCallback(
    (params: {
      record: R17NutrientPriorityRecord;
      newCategory: R17NutrientPriorityCategory;
      rationale: string;
    }) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to override nutrient priority.' };
      }
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN' || r17DecisionsState.patient_id !== patient.id || r17DecisionsState.visit_id !== activeR16VisitId || loadR17DecisionsState(patient.id, activeR16VisitId, safeStorage).corrupted) return { ok: false, error: 'R17 decision scope, authority or storage recovery check failed.' };
      const liveRecord = r17Contract.nutrient_priorities.records.find(r => r.nutrient_id === params.record.nutrient_id);
      if (!liveRecord) return { ok: false, error: 'Current priority record not found.' };
      const check = validatePriorityOverride(liveRecord, params.newCategory, params.rationale, clinicianName);
      if (!check.ok || !check.updated?.clinician_override) {
        return { ok: false, error: check.error || 'Priority override rejected.' };
      }
      const nextState: R17PersistedDecisionsState = {
        ...r17DecisionsState,
        patient_id: patient?.id || r17DecisionsState.patient_id,
        visit_id: activeR16VisitId,
        priority_overrides: {
          ...r17DecisionsState.priority_overrides,
          [params.record.nutrient_id]: check.updated.clinician_override,
        },
        review_history: [
          ...(r17DecisionsState.review_history || []),
          {
            action: 'priority_override',
            target_id: params.record.nutrient_id,
            clinician_id: clinicianName,
            rationale: params.rationale.trim(),
            timestamp: new Date().toISOString(),
          },
        ],
      };
      const saved = saveR17DecisionsState(nextState, safeStorage);
      if (!saved.ok || !saved.saved) return { ok: false, error: saved.error || 'Failed to save R17 decision.' };
      setR17DecisionsState(saved.saved);
      return { ok: true };
    },
    [currentClinician, r17DecisionsState, patient?.id, activeR16VisitId, r17Contract]
  );

  const reconcileR17Conflict = useCallback(
    (params: { conflictId: string; rationale: string }) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to reconcile clinical conflicts.' };
      }
      if (!params.rationale.trim() || params.rationale.trim().length < 5) {
        return { ok: false, error: 'Explicit clinical rationale is required to reconcile conflict.' };
      }
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN' || r17DecisionsState.patient_id !== patient.id || r17DecisionsState.visit_id !== activeR16VisitId || loadR17DecisionsState(patient.id, activeR16VisitId, safeStorage).corrupted) return { ok: false, error: 'R17 decision scope, authority or storage recovery check failed.' };
      const targetConflict = r17Contract.clinical_conflicts.conflicts.find(c => c.conflict_id === params.conflictId);
      if (!targetConflict) return { ok: false, error: 'Conflict record not found.' };
      if (
        targetConflict.classification === 'infeasible_combined_requirements' ||
        targetConflict.classification === 'existing_non_overridable_restriction' ||
        targetConflict.classification === 'missing_information'
      ) {
        return {
          ok: false,
          error:
            targetConflict.classification === 'missing_information'
              ? 'Missing essential clinical information cannot be resolved by generic rationale; enter the underlying lab or authorized constraint.'
              : 'Infeasible or non-overridable safety conflicts cannot be dismissed by acknowledgment.',
        };
      }
      const now = new Date().toISOString();
      const nextState: R17PersistedDecisionsState = {
        ...r17DecisionsState,
        patient_id: patient?.id || r17DecisionsState.patient_id,
        visit_id: activeR16VisitId,
        conflict_resolutions: {
          ...r17DecisionsState.conflict_resolutions,
          [params.conflictId]: {
            clinician_id: clinicianName,
            rationale: params.rationale.trim(),
            resolved_at: now,
            status: 'clinician_reconciled',
            patient_id: patient?.id || r17DecisionsState.patient_id,
            visit_id: activeR16VisitId,
            workspace_id: r17Contract.workspace_id,
            context_fingerprint: r17Contract.context_fingerprint,
          },
        },
        review_history: [
          ...(r17DecisionsState.review_history || []),
          {
            action: 'conflict_reconciliation',
            target_id: params.conflictId,
            clinician_id: clinicianName,
            rationale: params.rationale.trim(),
            timestamp: now,
          },
        ],
      };
      const saved = saveR17DecisionsState(nextState, safeStorage);
      if (!saved.ok || !saved.saved) return { ok: false, error: saved.error || 'Failed to save R17 conflict reconciliation.' };
      setR17DecisionsState(saved.saved);
      return { ok: true };
    },
    [currentClinician, r17Contract, r17DecisionsState, patient?.id, activeR16VisitId]
  );

  const acknowledgeR17Reassessment = useCallback(
    (triggerId: string) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required.' };
      }
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN' || r17DecisionsState.patient_id !== patient.id || r17DecisionsState.visit_id !== activeR16VisitId || loadR17DecisionsState(patient.id, activeR16VisitId, safeStorage).corrupted) return { ok: false, error: 'R17 decision scope, authority or storage recovery check failed.' };
      const nextState: R17PersistedDecisionsState = {
        ...r17DecisionsState,
        patient_id: patient?.id || r17DecisionsState.patient_id,
        visit_id: activeR16VisitId,
        acknowledged_reassessment_ids: Array.from(new Set([...(r17DecisionsState.acknowledged_reassessment_ids || []), triggerId])),
        review_history: [
          ...(r17DecisionsState.review_history || []),
          {
            action: 'acknowledge_reassessment',
            target_id: triggerId,
            clinician_id: clinicianName,
            rationale: 'Clinician reviewed reassessment trigger',
            timestamp: new Date().toISOString(),
          },
        ],
      };
      const saved = saveR17DecisionsState(nextState, safeStorage);
      if (!saved.ok || !saved.saved) return { ok: false, error: saved.error || 'Failed to save reassessment acknowledgment.' };
      setR17DecisionsState(saved.saved);
      return { ok: true };
    },
    [currentClinician, r17DecisionsState, patient?.id, activeR16VisitId, r17Contract]
  );

  // R18 Multiobjective Precision Diet Optimization (U40–U42)
  const [r18SoftObjectives, setR18SoftObjectives] = useState<R18SoftObjectiveWeights>(DEFAULT_R18_SOFT_OBJECTIVES);

  const r18ContractInputs = useMemo<Parameters<typeof buildR18OptimizationContract>[0]>(() => {
    const futureR19R20Inputs = r1920AssessmentStale || !currentClinicalAssessment?.completion?.clinical_safety_completed
      ? undefined
      : buildR1920Handover(patient, activeR16VisitId, r5Pathways?.selected_pathways || [], currentClinicalAssessment);
    return {
      futureR19R20Inputs,
      patient,
      visitId: activeR16VisitId,
      workspaceId: selectedClinicalWeeklyPlan?.workspace_id || selectedClinicalR9Config?.workspace_id || getWorkspaceIdForMode(patient?.id || 'default', activeR16VisitId, dietAuthoringMode),
      authoringMode: dietAuthoringMode,
      deliveryMode: dietDeliveryMode,
      pathwayIds: (r5Pathways?.selected_pathways || []) as ExpandedClinicalPathwayId[],
      medications: r5Medications,
      r5Contract: r5NutritionContract,
      r4Protocol,
      weeklyDietPlan: selectedClinicalWeeklyPlan,
      r9Config: selectedClinicalR9Config,
      longitudinalRecord: r10RecordState,
      r16UncertaintyAssessment: r16UncertaintyAssessment,
      r16State: r16PersistedState,
      sharedEvidenceOverrides,
      r17Contract,
      r17DecisionsState,
      softObjectives: r18SoftObjectives,
      foods: allFoods,
    };
  }, [
    patient,
    activeR16VisitId,
    selectedClinicalWeeklyPlan,
    selectedClinicalR9Config,
    dietAuthoringMode,
    dietDeliveryMode,
    r5Pathways?.selected_pathways,
    r5Medications,
    r5NutritionContract,
    r4Protocol,
    r10RecordState,
    r16UncertaintyAssessment,
    r16PersistedState,
    sharedEvidenceOverrides,
    r17Contract,
    r17DecisionsState,
    r18SoftObjectives,
    allFoods,
    currentClinicalAssessment,
    r1920AssessmentStale,
  ]);

  const r18Contract = useMemo<R18OptimizationContract>(() => buildR18OptimizationContract(r18ContractInputs), [r18ContractInputs]);

  const applyR18DraftCandidate = useCallback(
    (candidate: R18OptimizationCandidate): { ok: boolean; error?: string } => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to apply optimization candidate.' };
      }
      if (!patient?.id) return { ok: false, error: 'No active patient selected.' };
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN' || loadR17DecisionsState(patient.id, activeR16VisitId, safeStorage).corrupted || loadR16PersistedState(patient.id, activeR16VisitId, safeStorage).corrupted) return { ok: false, error: 'Clinical decision or storage recovery gate blocks draft application.' };
      const targetVisitId = activeR16VisitId;
      const expectedWs = getWorkspaceIdForMode(patient.id, targetVisitId, dietAuthoringMode);

      const prep = prepareR18CandidateDraftApplication({
        candidate,
        patient,
        expectedVisitId: targetVisitId,
        expectedWorkspaceId: expectedWs,
        expectedContextFingerprint: r18Contract.context_fingerprint,
        contextInputs: r18ContractInputs,
        baselineWeeklyDietPlan: selectedClinicalWeeklyPlan,
        r5Contract: r5NutritionContract,
        r4Protocol,
        medications: r5Medications,
        longitudinalRecord: r10RecordState,
        r16State: r16PersistedState,
        foods: allFoods,
      });

      if (!prep.ok || !prep.draft_weekly_plan) {
        return { ok: false, error: prep.error || 'Optimization candidate failed safety revalidation.' };
      }

      // Single-artifact safe draft persistence ONLY (never multi-artifact transfer, never auto-approved)
      const container = getActiveWorkspaceContainer(patient.id, targetVisitId);
      const existingForMode = container.workspaces?.[dietAuthoringMode]?.plan;
      const taggedPlan: WeeklyDietPlan = {
        ...prep.draft_weekly_plan,
        authoring_mode: dietAuthoringMode,
        delivery_mode: dietDeliveryMode,
        workspace_id: expectedWs,
        status: 'draft',
        is_approved: false,
      };
      const saved = saveWorkspaceRecordDurably(
        container,
        dietAuthoringMode,
        taggedPlan,
        {
          deliveryMode: dietDeliveryMode,
          clinicianModified: true,
          previousRevision: existingForMode || undefined,
        },
        safeStorage
      );
      if (!saved.success || !saved.record) {
        return { ok: false, error: saved.error || 'Failed to persist single-artifact optimization draft.' };
      }
      visitWorkspaceRef.current = saved.container;
      setVisitPrescriptionWorkspace(saved.container);
      setWorkspaceActionError(null);
      setWeeklyDietPlan(saved.record.plan);
      if (saved.record.plan.days?.[0]?.meals) {
        setDietChart(saved.record.plan.days[0].meals);
      }
      return { ok: true };
    },
    [
      currentClinician,
      patient,
      activeR16VisitId,
      dietAuthoringMode,
      dietDeliveryMode,
      r18Contract.context_fingerprint,
      r18ContractInputs,
      selectedClinicalWeeklyPlan,
      r5NutritionContract,
      r4Protocol,
      r5Medications,
      r10RecordState,
      r16PersistedState,
      allFoods,
      getActiveWorkspaceContainer,
    ]
  );

  const reconcileR16Uncertainty = useCallback(
    (params: {
      record: ClinicalUncertaintyRecord;
      decision: 'clinician_confirmed' | 'deferred' | 'require_reassessment';
      rationale: string;
    }) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to reconcile clinical uncertainty.' };
      }
      if (r16PersistedState.corrupted_recovery_required) {
        return { ok: false, error: 'Recover corrupted R16 safety storage before recording uncertainty reconciliations.' };
      }
      const res = reconcileUncertaintyRecord({
        record: params.record,
        clinicianId: clinicianName,
        decision: params.decision,
        rationale: params.rationale,
      });
      if (!res.ok) return { ok: false, error: res.error };
      const nextState: R16PersistedState = {
        ...r16PersistedState,
        patient_id: patient?.id || r16PersistedState.patient_id,
        visit_id: activeR16VisitId,
        uncertainty_reconciliations: {
          ...r16PersistedState.uncertainty_reconciliations,
          [params.record.uncertainty_id]: res.record.reconciliation_history,
        },
      };
      const saved = saveR16PersistedState(nextState, safeStorage, { expectedUpdatedAt: r16PersistedState.updated_at });
      if (!saved.ok) return { ok: false, error: saved.error };
      setR16PersistedState(saved.state);
      return { ok: true };
    },
    [currentClinician, r16PersistedState, patient?.id, activeR16VisitId]
  );

  const updateR16EvidenceLifecycle = useCallback(
    (params: {
      record: LivingEvidenceRecord;
      newStatus: EvidenceLifecycleStatus;
      rationale: string;
      newVersion?: string;
    }) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required for evidence lifecycle governance.' };
      }
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN') {
        return { ok: false, error: 'Assistant Dietitians cannot alter Living Evidence lifecycle state.' };
      }
      const res = transitionEvidenceLifecycle({
        record: params.record,
        newStatus: params.newStatus,
        clinicianId: clinicianName,
        rationale: params.rationale,
        newVersion: params.newVersion,
      });
      if (!res.ok || !res.revisionEntry) return { ok: false, error: res.error };
      const existing = sharedEvidenceOverrides[params.record.evidence_id] || [];
      const nextSharedOverrides = {
        ...sharedEvidenceOverrides,
        [params.record.evidence_id]: [...existing, res.revisionEntry],
      };
      const sharedSaved = saveSharedEvidenceOverrides(nextSharedOverrides, safeStorage);
      if (!sharedSaved.ok) return { ok: false, error: sharedSaved.error };
      setSharedEvidenceOverrides(nextSharedOverrides);

      // Record patient-specific snapshot of evidence versions used cleanly without coupling shared knowledge
      const nextState: R16PersistedState = {
        ...r16PersistedState,
        patient_id: patient?.id || r16PersistedState.patient_id,
        visit_id: activeR16VisitId,
        evidence_lifecycle_overrides: nextSharedOverrides,
        patient_applied_evidence_versions: buildPatientAppliedEvidenceVersions(nextSharedOverrides),
      };
      const saved = saveR16PersistedState(nextState, safeStorage, { expectedUpdatedAt: r16PersistedState.updated_at });
      if (!saved.ok) return { ok: false, error: saved.error };
      setR16PersistedState(saved.state);
      return { ok: true };
    },
    [currentClinician, sharedEvidenceOverrides, r16PersistedState, patient?.id, activeR16VisitId]
  );

  const runR16Sandbox = useCallback(
    (operations: SandboxOperation[]) => {
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to run Clinical Safety Sandbox.' };
      }
      if (r16PersistedState.corrupted_recovery_required) {
        return { ok: false, error: 'Corrupted R16 state detected; recover before saving sandbox simulations.' };
      }
      const basePlan = selectedClinicalWeeklyPlan || weeklyDietPlan || null;
      const isFlexOnly = Boolean(!basePlan && selectedClinicalFlexibleRx);
      if (!patient?.id || (!basePlan && !isFlexOnly)) {
        return { ok: false, error: 'Active patient and either a weekly plan or flexible prescription are required to run sandbox.' };
      }
      const wsId =
        basePlan?.workspace_id ||
        selectedClinicalFlexibleRx?.workspace_id ||
        getWorkspaceIdForMode(patient.id, activeR16VisitId, dietAuthoringMode);
      const session = runClinicalSafetySandbox({
        patient,
        visitId: activeR16VisitId,
        sourceWorkspaceId: wsId,
        sourceAuthoringMode: basePlan?.authoring_mode || dietAuthoringMode,
        sourceDeliveryMode: basePlan?.delivery_mode || dietDeliveryMode,
        clinicianId: clinicianName,
        baselinePlan: basePlan,
        operations,
        r4Protocol,
        medications: r5Medications,
        r5Contract: r5NutritionContract,
        flexibleRx: selectedClinicalFlexibleRx,
        r9Config: selectedClinicalR9Config,
        longitudinalRecord: r10RecordState,
        evidenceLifecycleOverrides: sharedEvidenceOverrides,
        foodPool: allFoods,
      });
      const nextState: R16PersistedState = {
        ...r16PersistedState,
        patient_id: patient.id,
        visit_id: activeR16VisitId,
        workspace_id: wsId,
        sandbox_scenarios: [...r16PersistedState.sandbox_scenarios, session],
      };
      const saved = saveR16PersistedState(nextState, safeStorage, { expectedUpdatedAt: r16PersistedState.updated_at });
      if (!saved.ok) return { ok: false, error: saved.error };
      setR16PersistedState(saved.state);
      return { ok: true, session };
    },
    [
      patient,
      activeR16VisitId,
      selectedClinicalWeeklyPlan,
      weeklyDietPlan,
      currentClinician,
      dietAuthoringMode,
      dietDeliveryMode,
      r4Protocol,
      r5Medications,
      r5NutritionContract,
      selectedClinicalFlexibleRx,
      selectedClinicalR9Config,
      r10RecordState,
      sharedEvidenceOverrides,
      allFoods,
      r16PersistedState,
    ]
  );

  const discardR16Sandbox = useCallback(
    (sandboxId: string) => {
      const nextState: R16PersistedState = {
        ...r16PersistedState,
        sandbox_scenarios: r16PersistedState.sandbox_scenarios.filter(s => s.sandbox_id !== sandboxId),
      };
      const saved = saveR16PersistedState(nextState, safeStorage, { expectedUpdatedAt: r16PersistedState.updated_at });
      if (!saved.ok) return { ok: false, error: saved.error };
      setR16PersistedState(saved.state);
      return { ok: true };
    },
    [r16PersistedState]
  );

  const transferR16SandboxToDraft = useCallback(
    (sandboxId: string) => {
      if (!patient?.id) return { ok: false, error: 'Active patient required.' };
      const clinicianName = currentClinician?.name || currentClinician?.id || '';
      if (!clinicianName.trim()) {
        return { ok: false, error: 'Authorized clinician sign-in is required to transfer a sandbox candidate.' };
      }
      if (r16PersistedState.corrupted_recovery_required || loadR16PersistedState(patient.id, activeR16VisitId, safeStorage).corrupted) {
        return { ok: false, error: 'Unresolved R16 storage corruption blocks sandbox transfer.' };
      }
      const rawSession = r16PersistedState.sandbox_scenarios.find(s => s.sandbox_id === sandboxId);
      if (!rawSession) return { ok: false, error: 'Sandbox scenario not found.' };
      const basePlan = selectedClinicalWeeklyPlan || weeklyDietPlan || null;
      const currentFp =
        basePlan || selectedClinicalFlexibleRx
          ? computeFinalPrescriptionFingerprint({
              patient,
              visitId: activeR16VisitId,
              weeklyDietPlan: basePlan,
              flexiblePrescription: selectedClinicalFlexibleRx,
              r4Protocol,
              medications: r5Medications,
              r5Contract: r5NutritionContract,
              r9Config: selectedClinicalR9Config,
              longitudinalRecord: r10RecordState,
              evidenceLifecycleOverrides: sharedEvidenceOverrides,
            })
          : '';
      const activeContainer = getActiveWorkspaceContainer(patient.id, activeR16VisitId);
      const expectedWsId =
        basePlan?.workspace_id ||
        selectedClinicalFlexibleRx?.workspace_id ||
        getWorkspaceIdForMode(patient.id, activeR16VisitId, dietAuthoringMode);
      const checkedSession = checkSandboxStaleness(rawSession, currentFp);
      const transfer = prepareSandboxTransferToDraft({
        session: checkedSession,
        expectedPatientId: patient.id,
        expectedVisitId: activeR16VisitId,
        expectedWorkspaceId: expectedWsId,
        currentBaselineFingerprint: currentFp,
        clinicianId: clinicianName,
        currentPatient: patient,
        currentMedications: r5Medications,
        currentR5Contract: r5NutritionContract,
        foodPool: allFoods,
      });
      if (!transfer.ok || (!transfer.draftPlan && !transfer.draftFlexibleRx && !transfer.draftR4Protocol)) {
        return { ok: false, error: transfer.error || 'No transferable candidate artifact present.' };
      }

      // Consolidated safety: only structured food/portion/meal changes with no additional artifacts can be committed here.
      // The original cross-artifact transfer is intentionally fail-closed pending full durable multi-artifact protocol.
      const safeOperation = (op: typeof rawSession.operations[number]): boolean => ['food_substitution','portion_adjustment','food_addition_or_removal','meal_timing_adjustment','meal_redistribution','cooking_oil_substitution'].includes(op.operation_type) || (op.operation_type === 'combined_multi_intervention' && Boolean(op.sub_operations?.length) && op.sub_operations!.every(safeOperation));
      if (currentClinician?.role === 'ASSISTANT_DIETITIAN' || !transfer.draftPlan || selectedClinicalFlexibleRx || !rawSession.operations.every(safeOperation) || transfer.draftRecipeAssociations?.length || transfer.draftDeliveryMode !== rawSession.source_delivery_mode) return { ok: false, error: 'Complex sandbox transfer remains advisory-only; apply reviewed components individually through canonical studios.' };
      const staged = stageStorage(safeStorage);
      const txStorage = staged.storage;
      // E05.3: Coordinated multi-artifact transaction with rollback on failure
      const wsSave = saveWorkspaceRecordDurably(activeContainer, checkedSession.source_authoring_mode, transfer.draftPlan, { isDirty: true, clinicianModified: true }, txStorage);
      if (!wsSave.success || !wsSave.record) return { ok: false, error: wsSave.error || 'Unable to stage sandbox draft.' };
      const nextState: R16PersistedState = {
        ...r16PersistedState,
        sandbox_scenarios: r16PersistedState.sandbox_scenarios.map(s => s.sandbox_id === sandboxId ? { ...s, transferred_to_draft_at: new Date().toISOString(), transferred_by: clinicianName } : s),
      };
      const savedR16 = saveR16PersistedState(nextState, txStorage, { expectedUpdatedAt: r16PersistedState.updated_at });
      if (!savedR16.ok) return { ok: false, error: savedR16.error || 'Unable to stage sandbox audit.' };
      const committed = staged.commit();
      if (!committed.ok) {
        if (!committed.rollbackVerified) { markRecoveryRequired(consolidatedR16StorageKey(patient.id, activeR16VisitId)); setR16PersistedState(prev => ({ ...prev, corrupted_recovery_required: true, corrupted_reason: committed.error })); }
        return { ok: false, error: committed.error || 'Sandbox transaction failed.' };
      }
      visitWorkspaceRef.current = wsSave.container;
      setVisitPrescriptionWorkspace(wsSave.container);
      setDietAuthoringModeState(checkedSession.source_authoring_mode);
      setWeeklyDietPlan(wsSave.record.plan);
      if (wsSave.record.plan.days?.[0]?.meals) setDietChart(wsSave.record.plan.days[0].meals);
      setR16PersistedState(savedR16.state);
      return { ok: true };
    },
    [
      patient,
      activeR16VisitId,
      r16PersistedState,
      selectedClinicalWeeklyPlan,
      weeklyDietPlan,
      selectedClinicalFlexibleRx,
      r4Protocol,
      r5Medications,
      r5NutritionContract,
      selectedClinicalR9Config,
      r10RecordState,
      sharedEvidenceOverrides,
      dietAuthoringMode,
      flexibleRxMap,
      allFoods,
      currentClinician,
      getActiveWorkspaceContainer,
    ]
  );

  return (
    <PracticeContext.Provider
      value={{
        language,
        setLanguage,
        theme,
        setTheme,
        activeTab,
        setActiveTab,
        workflowOrchestrator,
        allFoods,
        allMedicines,
        allSupplements,
        foodMap,
        patient,
        updatePatient,
        updateLabs,
        updateGutProfile,
        toggleCondition,
        toggleMedication,
        addConfirmedAllergy,
        removeConfirmedAllergy,
        addClinicianDisallowedFood,
        removeClinicianDisallowedFood,
        trafficLight,
        dniResult,
        overlapWarnings,
        candidateSupplements,
        approveCandidateSupplement,
        rejectCandidateSupplement,
        clinicalSafetyEvaluation,
        interventionApproval,
        interventionRevisions,
        lockState,
        approveCurrentIntervention,
        toggleItemLock,
        updateFeedingStatus,
        updateClinicalPathways,
        dietChart,
        isDietPlanDirty,
        recalculateDietPlan,
        dismissDirtyWarning,
        updateMealItemRawGrams,
        swapMealItemAlternative,
        removeMealItem,
        addMealItem,
        resetDietChartToAutoScaled,
        visits,
        addVisit,
        advancePatientPhase,
        clinicalVisits,
        currentVisit,
        followUpAppointments,
        visitSnapshots,
        progressReports,
        currentProgressReport,
        registerNewPatient,
        startNewVisit,
        selectVisit,
        selectedReportVisitId,
        selectReportVisit,
        completeCurrentVisit,
        scheduleFollowUp,
        rescheduleFollowUp,
        cancelFollowUp,
        completeFollowUp,
        startFollowUpConsultation,
        logFollowUpConsultation,
        captureVisitSnapshot,
        generateProgressReport,
        approveProgressReport,
        selectProgressReport,
        loadDemoPatient,
        savedPatients,
        saveCurrentPatient,
        loadPatient,
        createNewPatient,
        p2AnalysisResult,
        previewP2AnalysisResult,
        isAnalyzingP2,
        currentClinicalAssessment,
        executeP2Analysis,
        updateHypothesisDecision,
        approveP2Analysis,
        invalidateP2Approval,
        weeklyDietPlan,
        visitPrescriptionWorkspace,
        workspaceStatusBadges,
        selectedClinicalWeeklyPlan,
        selectedClinicalR9Config,
        selectedClinicalFlexibleRx,
        pendingWorkspaceInitMode,
        workspaceActionError,
        clearWorkspaceActionError,
        dietAuthoringMode,
        setDietAuthoringMode,
        dietDeliveryMode,
        setDietDeliveryMode,
        createManualWeeklyPlan,
        initializeHybridWorkspace,
        confirmResetActiveWorkspace,
        recoverPreviousActiveWorkspaceRevision,
        selectPrescriptionWorkspaceForReport,
        activeDayNumber,
        setActiveDayNumber,
        generateWeeklyPlan,
        regenerateDay,
        updateDayMealItemRawGrams,
        swapDayMealItemAlternative,
        removeDayMealItem,
        addDayMealItem,
        toggleDayLock,
        toggleMealLockInDay,
        toggleItemLockInDay,
        copyDayPlan,
        approveWeeklyPlan,
        r8RecipeDrafts,
        saveR8RecipeDraft,
        includeRecipeInDietPlan,
        r9PriceSnapshot,
        setR9PriceSnapshot,
        activeR9Config,
        updateR9Config,
        applyR9ProposalAsDraft,
        activeFlexibleRx,
        generateFlexibleRxDraft,
        approveFlexibleRx,
        invalidateFlexibleRx,
        r9Households,
        activeHousehold,
        saveHousehold,
        deleteHousehold,
        r9SavedScenarios,
        saveWhatIfScenario,
        deleteWhatIfScenario,
        patientRecipeHistory,
        customRecipes,
        saveCustomRecipe,
        derivePatientRecipesFromDiet,
        applyDerivedRecipeToDietPlan,
        approvePatientRecipeHistory,
        togglePatientRecipeReportInclusion,
        recipeRecoveryRequired,
        weeklyPlanApprovalError,
        clearWeeklyPlanApprovalError,
        authState,
        setAuthState,
        authError,
        signOut,
        currentClinician,
        setCurrentClinician,
        syncStatus,
        isAuthModalOpen,
        setIsAuthModalOpen,
        isAuditModalOpen,
        setIsAuditModalOpen,
        isMigrationModalOpen,
        setIsMigrationModalOpen,
        refreshSyncStatus,
        repository,
        clinicianUser,
        isInvitationModalOpen,
        setIsInvitationModalOpen,
        isReconciliationModalOpen,
        setIsReconciliationModalOpen,
        stagedSubmissionsCount,
        refreshStagedSubmissionsCount,
        r4Protocol,
        r4SectionWorkspaces,
        switchR4SectionAuthoringMode,
        initBlankManualR4Section,
        isR4ProtocolDirty,
        generateR4Draft,
        createManualR4Protocol,
        markR4ReviewedNotIndicated,
        updateR4Protocol,
        saveR4Protocol,
        approveR4Protocol,
        r5Pathways,
        r5Medications,
        updateR5Pathways,
        updateR5Medications,
        syncR5ToR4Protocol,
        r5NutritionContract,
        reportStudioMode,
        setReportStudioMode,
        reportReleaseGate,
        setReportReleaseGate,
        finalApprovalSnapshot,
        approveFinalPatientPrescription,
        r10LongitudinalRecord: r10RecordState,
        saveR10LongitudinalRecord,
        r10RevisionHistory,
        createRevisedDraftFromHistoricalRevision,
        r16PersistedState,
        r16CorruptionDetected: Boolean(r16PersistedState.corrupted_recovery_required),
        r16CorruptionReason: r16PersistedState.corrupted_reason,
        recoverCorruptedR16State,
        sharedEvidenceOverrides,
        r16UncertaintyAssessment,
        reconcileR16Uncertainty,
        updateR16EvidenceLifecycle,
        runR16Sandbox,
        discardR16Sandbox,
        transferR16SandboxToDraft,
        r17DecisionsState,
        r17DecisionsCorrupted,
        r17Contract,
        overrideR17NutrientPriority,
        reconcileR17Conflict,
        acknowledgeR17Reassessment,
        r18SoftObjectives,
        setR18SoftObjectives,
        r18Contract,
        applyR18DraftCandidate
      }}
    >
      {children}
      <ClinicianAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        currentClinician={currentClinician}
        onAuthSuccess={(clinician) => {
          setCurrentClinician(clinician);
          setAuthState('AUTHORIZED');
          refreshSyncStatus();
        }}
        onLogout={signOut}
      />
      <AuditHistoryModal
        isOpen={isAuditModalOpen}
        onClose={() => setIsAuditModalOpen(false)}
        patientId={patient?.id}
      />
      <DataMigrationWizard
        isOpen={isMigrationModalOpen}
        onClose={() => setIsMigrationModalOpen(false)}
        onMigrationComplete={() => {
          refreshSyncStatus();
        }}
      />
      <ClinicianInvitationModal
        isOpen={isInvitationModalOpen}
        onClose={() => setIsInvitationModalOpen(false)}
      />
      <IntakeReconciliationModal
        isOpen={isReconciliationModalOpen}
        onClose={() => setIsReconciliationModalOpen(false)}
        onReconciliationComplete={() => {
          refreshStagedSubmissionsCount();
        }}
      />
    </PracticeContext.Provider>
  );
};

export const usePractice = () => {
  const context = useContext(PracticeContext);
  if (!context) throw new Error('usePractice must be used within PracticeProvider');
  return context;
};
