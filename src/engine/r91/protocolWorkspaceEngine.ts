/**
 * SHUDDHO Phase R9.1-E09 Item 11 — Non-Destructive Protocol Studio Section Workspaces
 *
 * Preserves independent Automatic, Manual Assisted, and Hybrid snapshots per therapeutic section
 * (exercise, supplements, hydration, sleep, lifestyle, stress_management, chrononutrition)
 * so switching Supplements to Manual Assisted NEVER overwrites Exercise or deletes Automatic Supplements.
 */

import {
  ProtocolSectionId,
  R4ProtocolStudioData,
  R4SectionWorkspaceContainer,
  R4SectionWorkspaceEntry
} from '../../types/r4Protocol';
import { safeStorage } from '../../utils/storageManager';
import { ClinicalAuthoringMode } from './authoringEngine';
import { WorkspaceStorageLike } from './prescriptionWorkspaceEngine';

export const PROTOCOL_SECTION_IDS: ProtocolSectionId[] = [
  'lifestyle',
  'exercise',
  'sleep',
  'hydration',
  'supplements',
  'stress_management',
  'chrononutrition'
];

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function getProtocolSectionWorkspaceKey(patientId: string, visitId: string): string {
  return `shuddho_r4_section_workspaces_${patientId}_${visitId || 'default_visit'}`;
}

export function extractSectionData(protocol: R4ProtocolStudioData, sectionId: ProtocolSectionId): any {
  switch (sectionId) {
    case 'exercise':
      return deepClone(protocol.exercise);
    case 'supplements':
      return deepClone(protocol.supplements);
    case 'hydration':
      return deepClone(protocol.hydration);
    case 'sleep':
      return deepClone(protocol.sleep);
    case 'lifestyle':
      return deepClone(protocol.lifestyle);
    case 'stress_management':
      return deepClone(
        protocol.stress_management || {
          recommendations: (protocol.lifestyle?.recommendations || []).filter(r => r.category === 'stress_management')
        }
      );
    case 'chrononutrition':
      return deepClone(protocol.chronotherapy_timeline);
  }
}

export function applySectionDataToProtocol(
  protocol: R4ProtocolStudioData,
  sectionId: ProtocolSectionId,
  data: any,
  mode?: ClinicalAuthoringMode
): R4ProtocolStudioData {
  const next = deepClone(protocol);
  if (mode) {
    next.section_authoring_modes = {
      ...(next.section_authoring_modes || {}),
      [sectionId]: mode
    };
  }
  switch (sectionId) {
    case 'exercise':
      next.exercise = deepClone(data);
      break;
    case 'supplements':
      next.supplements = deepClone(data);
      break;
    case 'hydration':
      next.hydration = deepClone(data);
      break;
    case 'sleep':
      next.sleep = deepClone(data);
      break;
    case 'lifestyle':
      next.lifestyle = deepClone(data);
      break;
    case 'stress_management':
      next.stress_management = deepClone(data);
      break;
    case 'chrononutrition':
      next.chronotherapy_timeline = deepClone(data);
      break;
  }
  next.updated_at = new Date().toISOString();
  return next;
}

export function createBlankSectionData(sectionId: ProtocolSectionId, existingProtocol?: R4ProtocolStudioData | null): any {
  switch (sectionId) {
    case 'exercise':
      return {
        items: [],
        overall_safety_status: 'SAFE',
        clinical_contraindications: existingProtocol?.exercise?.clinical_contraindications || [],
        risk_factors_evaluated: existingProtocol?.exercise?.risk_factors_evaluated || [],
        cardiorespiratory_clearance_status: 'cleared_standard',
        weekly_aerobic_minutes_target: 0,
        weekly_resistance_sessions_target: 0
      };
    case 'supplements':
      return [];
    case 'hydration':
      return {
        baseline_fluid_target_ml: 0,
        clinician_fluid_limit_ml: existingProtocol?.hydration?.clinician_fluid_limit_ml,
        is_restricted: Boolean(existingProtocol?.hydration?.is_restricted),
        restriction_reason_en: existingProtocol?.hydration?.restriction_reason_en,
        restriction_reason_bn: existingProtocol?.hydration?.restriction_reason_bn,
        hydration_events: [],
        total_scheduled_ml: 0,
        timing_guidance_en: '',
        timing_guidance_bn: ''
      };
    case 'sleep':
      return {
        target_sleep_hours: 0,
        wake_time: '',
        bed_time: '',
        sleep_regularity_goal_en: '',
        sleep_regularity_goal_bn: '',
        daylight_exposure: { scheduled_time: '', duration_minutes: 0, instructions_en: '', instructions_bn: '' },
        evening_light: { cutoff_time: '', blue_blockers_recommended: false, screen_curfew_hours_before_bed: 0, instructions_en: '', instructions_bn: '' },
        caffeine_curfew_time: '',
        last_meal_curfew_time: '',
        exercise_curfew_time: '',
        is_shift_worker: Boolean(existingProtocol?.sleep?.is_shift_worker),
        shift_schedule_type: existingProtocol?.sleep?.shift_schedule_type || 'regular',
        relaxation_routine_en: '',
        relaxation_routine_bn: ''
      };
    case 'lifestyle':
      return {
        recommendations: [],
        overall_focus_en: '',
        overall_focus_bn: ''
      };
    case 'stress_management':
      return {
        recommendations: [],
        notes: ''
      };
    case 'chrononutrition':
      return [];
  }
}

export function loadOrInitializeProtocolSectionWorkspaces(
  patientId: string,
  visitId: string,
  protocol: R4ProtocolStudioData | null,
  storage: WorkspaceStorageLike = safeStorage
): R4SectionWorkspaceContainer {
  const effectiveVisitId = visitId || 'default_visit';
  const key = getProtocolSectionWorkspaceKey(patientId, effectiveVisitId);
  const saved = storage.getItem<R4SectionWorkspaceContainer>(key);
  if (saved && saved.patient_id === patientId && saved.visit_id === effectiveVisitId) {
    return deepClone(saved);
  }

  const now = new Date().toISOString();
  const baseMode: ClinicalAuthoringMode =
    protocol?.authoring_mode ||
    (protocol?.mode === 'manual_created' ? 'manual_assisted' : protocol?.mode === 'hybrid_edited' ? 'hybrid' : 'automatic');

  const activeModes: Record<ProtocolSectionId, ClinicalAuthoringMode> = {
    lifestyle: baseMode,
    exercise: baseMode,
    sleep: baseMode,
    hydration: baseMode,
    supplements: baseMode,
    stress_management: baseMode,
    chrononutrition: baseMode
  };

  const sections: R4SectionWorkspaceContainer['sections'] = {};
  if (protocol) {
    for (const sec of PROTOCOL_SECTION_IDS) {
      const m = protocol.section_authoring_modes?.[sec] || baseMode;
      activeModes[sec] = m;
      sections[sec] = {
        [m]: {
          section_id: sec,
          authoring_mode: m,
          data: extractSectionData(protocol, sec),
          status: protocol.is_approved ? 'approved' : 'saved_draft',
          updated_at: now
        }
      };
    }
  }

  const container: R4SectionWorkspaceContainer = {
    patient_id: patientId,
    visit_id: effectiveVisitId,
    active_modes: activeModes,
    sections,
    schema_version: 1,
    updated_at: now
  };

  if (protocol) {
    storage.setItem(key, container);
  }
  return container;
}

export function saveSectionWorkspaceEntry(
  container: R4SectionWorkspaceContainer,
  sectionId: ProtocolSectionId,
  mode: ClinicalAuthoringMode,
  data: any,
  status: R4SectionWorkspaceEntry['status'] = 'saved_draft',
  storage: WorkspaceStorageLike = safeStorage
): { success: boolean; container: R4SectionWorkspaceContainer } {
  const now = new Date().toISOString();
  const next = deepClone(container);
  if (!next.sections[sectionId]) next.sections[sectionId] = {};
  next.sections[sectionId]![mode] = {
    section_id: sectionId,
    authoring_mode: mode,
    data: deepClone(data),
    status,
    updated_at: now
  };
  next.updated_at = now;
  const key = getProtocolSectionWorkspaceKey(next.patient_id, next.visit_id);
  const ok = storage.setItem(key, next);
  return { success: ok, container: next };
}

/**
 * Switches ONLY one protocol section's authoring mode without mutating or resetting any other section
 * or deleting the outgoing mode's saved content.
 */
export function switchProtocolSectionAuthoringMode(
  container: R4SectionWorkspaceContainer,
  currentProtocol: R4ProtocolStudioData,
  sectionId: ProtocolSectionId,
  targetMode: ClinicalAuthoringMode,
  options: { initializeBlankIfMissing?: boolean } = {},
  storage: WorkspaceStorageLike = safeStorage
): {
  success: boolean;
  container: R4SectionWorkspaceContainer;
  updatedProtocol: R4ProtocolStudioData;
  needsInitialization: boolean;
} {
  const outgoingMode = container.active_modes[sectionId] || 'automatic';
  let working = deepClone(container);

  // Persist current outgoing section data safely first
  const outgoingData = extractSectionData(currentProtocol, sectionId);
  const saveOutgoing = saveSectionWorkspaceEntry(
    working,
    sectionId,
    outgoingMode,
    outgoingData,
    currentProtocol.is_approved ? 'approved' : 'saved_draft',
    storage
  );
  if (!saveOutgoing.success) {
    return {
      success: false,
      container,
      updatedProtocol: currentProtocol,
      needsInitialization: false
    };
  }
  working = saveOutgoing.container;
  working.active_modes[sectionId] = targetMode;
  working.updated_at = new Date().toISOString();

  const existingTarget = working.sections[sectionId]?.[targetMode];
  let incomingData: any;
  let needsInitialization = false;

  if (existingTarget) {
    incomingData = deepClone(existingTarget.data);
  } else if (targetMode === 'manual_assisted' && options.initializeBlankIfMissing) {
    incomingData = createBlankSectionData(sectionId, currentProtocol);
    working = saveSectionWorkspaceEntry(working, sectionId, 'manual_assisted', incomingData, 'saved_draft', storage).container;
  } else if (targetMode === 'hybrid' && outgoingData) {
    incomingData = deepClone(outgoingData);
    working = saveSectionWorkspaceEntry(working, sectionId, 'hybrid', incomingData, 'saved_draft', storage).container;
  } else if (targetMode === 'manual_assisted') {
    incomingData = createBlankSectionData(sectionId, currentProtocol);
    needsInitialization = true;
  } else {
    incomingData = deepClone(outgoingData);
    needsInitialization = !existingTarget;
  }

  storage.setItem(getProtocolSectionWorkspaceKey(working.patient_id, working.visit_id), working);
  const updatedProtocol = applySectionDataToProtocol(currentProtocol, sectionId, incomingData, targetMode);
  return {
    success: true,
    container: working,
    updatedProtocol,
    needsInitialization
  };
}
