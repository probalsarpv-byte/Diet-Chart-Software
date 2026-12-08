'use client';

import React, { useMemo, useState } from 'react';
import { usePractice } from '@/context/PracticeContext';
import type { R17NutrientPriorityCategory } from '@/types/r17NutrientIntelligence';
import { getCanonicalFoodDatabaseStats } from '@/engine/r17/foodMatrixEngine';
import { buildR17ToR18OptimizationHandover } from '@/engine/r17/r17IntegrationEngine';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Layers,
  Lock,
  Network,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

type StudioSection = 'priorities' | 'conflicts' | 'dependency' | 'interactions' | 'matrix' | 'contract';

export const R17NutrientIntelligenceStudio: React.FC = () => {
  const {
    patient,
    allFoods,
    selectedClinicalWeeklyPlan,
    r5Medications,
    language,
    currentClinician,
    r17Contract,
    r17DecisionsCorrupted,
    overrideR17NutrientPriority,
    reconcileR17Conflict,
  } = usePractice();
  const bn = language === 'bn';

  const [section, setSection] = useState<StudioSection>('priorities');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [relFilter, setRelFilter] = useState<string>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rationaleInput, setRationaleInput] = useState<string>('');
  const [overrideTargetCategory, setOverrideTargetCategory] = useState<R17NutrientPriorityCategory>('therapeutic_target_priority');
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const foodStats = useMemo(() => getCanonicalFoodDatabaseStats(allFoods), [allFoods]);
  const r18Handover = useMemo(
    () =>
      buildR17ToR18OptimizationHandover({
        contract: r17Contract,
        patient,
        weeklyDietPlan: selectedClinicalWeeklyPlan,
        medications: r5Medications,
        foods: allFoods,
      }),
    [r17Contract, patient, selectedClinicalWeeklyPlan, r5Medications, allFoods]
  );

  const filteredPriorities = useMemo(() => {
    if (priorityFilter === 'all') return r17Contract.nutrient_priorities.records;
    return r17Contract.nutrient_priorities.records.filter(r => r.priority_category === priorityFilter);
  }, [r17Contract.nutrient_priorities.records, priorityFilter]);

  const filteredEdges = useMemo(() => {
    if (relFilter === 'all') return r17Contract.dependency_graph.edges;
    return r17Contract.dependency_graph.edges.filter(e => e.relationship_type === relFilter);
  }, [r17Contract.dependency_graph.edges, relFilter]);

  const tabs: Array<{ id: StudioSection; labelEn: string; labelBn: string }> = [
    { id: 'priorities', labelEn: '1. Nutrient Priority Overview', labelBn: '১. পুষ্টি অগ্রাধিকার' },
    { id: 'conflicts', labelEn: '2. Clinical Conflict Map', labelBn: '২. ক্লিনিক্যাল দ্বন্দ্ব মানচিত্র' },
    { id: 'dependency', labelEn: '3. Dependency Graph', labelBn: '৩. ডিপেন্ডেন্সি গ্রাফ' },
    { id: 'interactions', labelEn: '4. Nutrient Interactions', labelBn: '৪. পুষ্টি ও ওষুধ ইন্টারঅ্যাকশন' },
    { id: 'matrix', labelEn: '5. Food Matrix Intelligence', labelBn: '৫. ফুড ম্যাট্রিক্স ইন্টেলিজেন্স' },
    { id: 'contract', labelEn: '6. Integrated Contract', labelBn: '৬. সমন্বিত পুষ্টি কনট্র্যাক্ট' },
  ];

  const isClinicianSignedIn = Boolean((currentClinician?.name || currentClinician?.id || '').trim());

  const priorityBadgeClass = (cat: R17NutrientPriorityCategory) => {
    if (cat === 'safety_critical_restriction' || cat === 'safety_critical_adequacy') {
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
    }
    if (cat === 'confirmed_deficiency_priority' || cat === 'therapeutic_target_priority') {
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    }
    if (cat === 'insufficient_information') {
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
    }
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  };

  return (
    <div data-testid="r17-nutrient-studio" className="space-y-4 overflow-x-hidden">
      {/* Header Summary */}
      <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-subtle space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-primary">
              <Network className="h-3.5 w-3.5" />
              <span>{bn ? 'R17 উন্নত পুষ্টি ইন্টেলিজেন্স (U35–U39)' : 'R17 Advanced Nutrient Intelligence (U35–U39)'}</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-foreground mt-0.5">
              {bn ? 'সমন্বিত পুষ্টি যুক্তি, দ্বন্দ্ব ও ম্যাট্রিক্স স্টুডিও' : 'Clinician Nutrient Reasoning, Conflict & Matrix Studio'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {bn
                ? 'সফটওয়্যার বিশ্লেষণ দেখায়। পুষ্টিবিদ সিদ্ধান্ত নেন। ক্লিনিক্যাল নিরাপত্তা যাচাই করে।'
                : 'Software suggests. Nutritionist decides. Clinical safety verifies. Patient receives.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="r17-feasibility-badge"
              className={`px-3 py-1 rounded-xl font-bold border ${
                r17Contract.feasibility_status === 'constraints_ready_for_optimization'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : r17Contract.feasibility_status === 'infeasible_hard_conflict'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
              }`}
            >
              {r17Contract.feasibility_status}
            </span>
            <span className="px-2.5 py-1 rounded-xl bg-secondary text-foreground font-mono text-[11px]">
              {r17Contract.context_fingerprint.slice(0, 14)}
            </span>
          </div>
        </div>

        {!isClinicianSignedIn && (
          <div
            data-testid="r17-auth-warning"
            className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {bn
                ? 'অগ্রাধিকার পরিবর্তন বা দ্বন্দ্ব সমন্বয়ের জন্য অনুমোদিত পুষ্টিবিদ হিসেবে সাইন-ইন প্রয়োজন।'
                : 'Authorized clinician sign-in is required before recording priority overrides or conflict reconciliations.'}
            </span>
          </div>
        )}

        {r17DecisionsCorrupted && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-800 dark:text-rose-200">
            {bn ? 'R17 সংরক্ষিত সিদ্ধান্তের চেকসাম ত্রুটি ধরা পড়েছে; নিরাপদ ডিফল্ট অবস্থা ব্যবহার হচ্ছে।' : 'R17 decision checksum mismatch detected; fail-closed clean state active.'}
          </div>
        )}

        {banner && (
          <div
            data-testid="r17-status-banner"
            className={`rounded-xl border p-2.5 text-xs flex items-center justify-between gap-2 ${
              banner.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="underline text-[11px] font-semibold">
              {bn ? 'বন্ধ করুন' : 'Dismiss'}
            </button>
          </div>
        )}

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              data-testid={`r17-tab-${t.id}`}
              onClick={() => setSection(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                section === t.id
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary/60 text-foreground hover:bg-secondary'
              }`}
            >
              {bn ? t.labelBn : t.labelEn}
            </button>
          ))}
        </div>
      </div>

      {/* SECTION 1: NUTRIENT PRIORITY OVERVIEW (U37) */}
      {section === 'priorities' && (
        <div data-testid="r17-panel-priorities" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {bn ? 'রোগী-নির্দিষ্ট পুষ্টি অগ্রাধিকার (U37)' : 'Patient-Specific Nutrient Priority Hierarchy (U37)'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {bn
                  ? 'সীমাবদ্ধতা, ঘাটতি ও পর্যাপ্ততা আলাদাভাবে দেখানো হয়েছে—কখনো একটি সংখ্যায় সংকুচিত করা হয় না।'
                  : 'Restriction, adequacy, deficiency, and missing-data signals remain separated rather than collapsed into an arbitrary single score.'}
              </p>
            </div>
            <select
              aria-label="Filter nutrient priority category"
              data-testid="r17-priority-filter"
              value={priorityFilter}
              onChange={e => setPriorityFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground"
            >
              <option value="all">{bn ? 'সব ধরন' : 'All Categories'}</option>
              <option value="safety_critical_restriction">safety_critical_restriction</option>
              <option value="safety_critical_adequacy">safety_critical_adequacy</option>
              <option value="confirmed_deficiency_priority">confirmed_deficiency_priority</option>
              <option value="therapeutic_target_priority">therapeutic_target_priority</option>
              <option value="monitoring_required">monitoring_required</option>
              <option value="insufficient_information">insufficient_information</option>
            </select>
          </div>

          {/* Clinician Rationale Input for Priority Overrides */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 p-3 rounded-xl bg-secondary/40 border border-border">
            <input
              type="text"
              data-testid="r17-override-rationale"
              value={rationaleInput}
              onChange={e => setRationaleInput(e.target.value)}
              placeholder={bn ? 'অগ্রাধিকার পরিবর্তনের ক্লিনিক্যাল যুক্তি লিখুন...' : 'Enter explicit clinical rationale (min 5 chars)...'}
              className="md:col-span-2 px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            />
            <select
              aria-label="Target priority category"
              value={overrideTargetCategory}
              onChange={e => setOverrideTargetCategory(e.target.value as R17NutrientPriorityCategory)}
              className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
            >
              <option value="therapeutic_target_priority">therapeutic_target_priority</option>
              <option value="supportive_nutrient_consideration">supportive_nutrient_consideration</option>
              <option value="monitoring_required">monitoring_required</option>
            </select>
          </div>

          <div className="space-y-2.5">
            {filteredPriorities.map(rec => {
              const isExpanded = expandedId === `pri_${rec.nutrient_id}`;
              return (
                <div
                  key={rec.nutrient_id}
                  data-testid={`r17-priority-card-${rec.nutrient_id}`}
                  className="border border-border rounded-xl p-3.5 bg-background/60 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs sm:text-sm text-foreground">
                        {bn ? rec.nutrient_label_bn : rec.nutrient_label_en}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${priorityBadgeClass(rec.priority_category)}`}>
                        {rec.priority_category}
                      </span>
                      {rec.adjustability === 'protected' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                          <Lock className="h-3 w-3" />
                          {bn ? 'সুরক্ষিত' : 'Protected'}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid={`r17-btn-override-${rec.nutrient_id}`}
                        onClick={() => {
                          const res = overrideR17NutrientPriority({
                            record: rec,
                            newCategory: overrideTargetCategory,
                            rationale: rationaleInput,
                          });
                          setBanner({
                            ok: res.ok,
                            text: res.ok
                              ? `Priority updated for ${rec.nutrient_id}`
                              : res.error || 'Override blocked',
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg border border-border text-[11px] font-semibold hover:bg-secondary"
                      >
                        {bn ? 'পরিবর্তন প্রয়োগ' : 'Apply Priority'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : `pri_${rec.nutrient_id}`)}
                        className="p-1 rounded-lg hover:bg-secondary text-muted-foreground"
                        aria-label="Toggle rationale"
                      >
                        {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground">{bn ? rec.rationale_bn : rec.rationale_en}</p>

                  <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground font-mono">
                    <span>min={rec.applicable_minimum ?? 'null'}</span>
                    <span>target={rec.applicable_target ?? 'null'}</span>
                    <span>max={rec.applicable_maximum ?? 'null'} {rec.unit}</span>
                    <span>auth={rec.authorization_status}</span>
                    <span>intake={rec.current_estimated_intake ?? 'unknown'} ({rec.intake_provenance})</span>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t border-border text-[11px] text-muted-foreground space-y-1">
                      <div>Evidence: {rec.evidence_reference}</div>
                      {rec.relevant_uncertainty && <div>Uncertainty: {rec.relevant_uncertainty}</div>}
                      {rec.clinician_override && (
                        <div className="text-emerald-700 dark:text-emerald-300 font-semibold">
                          Clinician override by {rec.clinician_override.clinician_id}: {rec.clinician_override.rationale}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 2: CLINICAL CONFLICT MAP (U35) */}
      {section === 'conflicts' && (
        <div data-testid="r17-panel-conflicts" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {bn ? 'মাল্টি-ডিজিজ ক্লিনিক্যাল দ্বন্দ্ব মানচিত্র (U35)' : 'Multimorbidity Clinical Conflict Map (U35)'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {bn
                  ? 'একাধিক রোগের মধ্যে সামঞ্জস্যপূর্ণ ও সাংঘর্ষিক নিয়ম চিহ্নিত করে—কোনো কঠোর সীমা গড় বা শিথিল করা হয় না।'
                  : 'Distinguishes compatible conditions from irreconcilable constraints without designating a dominant disease or averaging limits.'}
              </p>
            </div>
            <span className="text-xs font-bold px-2.5 py-1 rounded-xl bg-secondary">
              {r17Contract.clinical_conflicts.conflicts.length} {bn ? 'টি রেকর্ড' : 'Records'}
            </span>
          </div>

          <input
            type="text"
            data-testid="r17-conflict-rationale"
            value={rationaleInput}
            onChange={e => setRationaleInput(e.target.value)}
            placeholder={bn ? 'দ্বন্দ্ব সমন্বয়ের ক্লিনিক্যাল যুক্তি লিখুন...' : 'Enter clinician conflict reconciliation rationale...'}
            className="w-full px-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground"
          />

          {r17Contract.clinical_conflicts.conflicts.length === 0 ? (
            <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              <span>{bn ? 'বর্তমান নির্বাচিত রোগগুলোর মধ্যে কোনো সাংঘর্ষিক পুষ্টি সীমা নেই।' : 'No conflicting requirements detected across active clinical conditions.'}</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {r17Contract.clinical_conflicts.conflicts.map(c => (
                <div
                  key={c.conflict_id}
                  data-testid={`r17-conflict-card-${c.conflict_id}`}
                  className="border border-border rounded-xl p-3.5 bg-background/60 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-foreground">{c.nutrient_or_intervention}</span>
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-bold">
                        {c.classification}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-secondary text-[11px] font-mono">
                        {c.resolution_status}
                      </span>
                    </div>
                    {c.resolution_status === 'unresolved_review_required' && (
                      <button
                        type="button"
                        data-testid={`r17-btn-reconcile-${c.conflict_id}`}
                        onClick={() => {
                          const res = reconcileR17Conflict({ conflictId: c.conflict_id, rationale: rationaleInput });
                          setBanner({
                            ok: res.ok,
                            text: res.ok ? `Reconciled ${c.conflict_id}` : res.error || 'Reconciliation blocked',
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-bold"
                      >
                        {bn ? 'সমন্বয় অনুমোদন' : 'Reconcile'}
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{bn ? c.clinical_rationale_bn : c.clinical_rationale_en}</p>
                  <div className="text-[11px] text-muted-foreground">
                    {bn ? 'সংশ্লিষ্ট অবস্থা: ' : 'Conditions: '}{c.affected_conditions.join(', ')} • {c.evidence_references.join('; ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: CLINICAL DEPENDENCY GRAPH (U36) */}
      {section === 'dependency' && (
        <div data-testid="r17-panel-dependency" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {bn ? 'ক্লিনিক্যাল ডিপেন্ডেন্সি গ্রাফ ও পুনর্মূল্যায়ন (U36)' : 'Clinical Dependency Graph & Targeted Reassessment (U36)'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {bn
                  ? 'প্রতিষ্ঠিত ক্লিনিক্যাল নির্ভরতা এবং জৈবিক হাইপোথিসিস স্পষ্টভাবে পৃথক রাখা হয়েছে।'
                  : 'Separates established clinical dependencies from statistical associations and exploratory biological hypotheses.'}
              </p>
            </div>
            <select
              aria-label="Filter dependency relationship type"
              value={relFilter}
              onChange={e => setRelFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground"
            >
              <option value="all">{bn ? 'সব সম্পর্ক' : 'All Relationships'}</option>
              <option value="established_clinical_dependency">established_clinical_dependency</option>
              <option value="conditional_relationship">conditional_relationship</option>
              <option value="statistical_association">statistical_association</option>
              <option value="biological_hypothesis">biological_hypothesis</option>
            </select>
          </div>

          {/* Interactive Node Explorer */}
          <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-secondary/40 border border-border">
            {r17Contract.dependency_graph.nodes.map(n => (
              <button
                key={n.node_id}
                type="button"
                data-testid={`r17-node-${n.node_id}`}
                onClick={() => setSelectedNodeId(selectedNodeId === n.node_id ? null : n.node_id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                  selectedNodeId === n.node_id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-foreground border-border hover:bg-secondary'
                }`}
              >
                <GitBranch className="h-3 w-3 inline mr-1" />
                {bn ? n.label_bn : n.label_en}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[360px] overflow-y-auto">
            {filteredEdges
              .filter(e => !selectedNodeId || e.source_id === selectedNodeId || e.destination_id === selectedNodeId)
              .map(e => (
                <div key={e.edge_id} className="border border-border rounded-xl p-3 bg-background/60 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-foreground">
                      {e.source_id} → {e.destination_id}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-secondary text-[10px] font-bold">
                      {e.relationship_type} ({e.verification_status})
                    </span>
                  </div>
                  <div className="text-muted-foreground">{bn ? e.applicability_condition_bn : e.applicability_condition_en}</div>
                  {e.relevant_uncertainty && <div className="text-[11px] text-amber-600 dark:text-amber-300">{e.relevant_uncertainty}</div>}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* SECTION 4: NUTRIENT INTERACTIONS (U38) */}
      {section === 'interactions' && (
        <div data-testid="r17-panel-interactions" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-foreground">
            {bn ? 'পুষ্টি, খাদ্য ও ওষুধ ইন্টারঅ্যাকশন নেটওয়ার্ক (U38)' : 'Nutrient, Food & Medication Interaction Network (U38)'}
          </h3>
          {r17Contract.applicable_interactions.length === 0 ? (
            <div className="text-xs text-muted-foreground p-3 rounded-xl border border-border">
              {bn ? 'বর্তমান প্রোফাইলে কোনো উচ্চ-অগ্রাধিকার ইন্টারঅ্যাকশন শনাক্ত হয়নি।' : 'No active high-relevance nutrient interactions flagged for current regimen.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {r17Contract.applicable_interactions.map(inter => (
                <div key={inter.interaction_id} className="border border-border rounded-xl p-3.5 bg-background/60 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-foreground">
                      {inter.entity_a} ↔ {inter.entity_b} ({inter.kind})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-bold">
                        {inter.action_classification}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${inter.evidence_verified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                        {inter.evidence_verified ? 'Verified' : 'Unverified / Exploratory'}
                      </span>
                    </div>
                  </div>
                  <p className="text-muted-foreground">{bn ? inter.mechanism_bn : inter.mechanism_en}</p>
                  <p className="text-foreground/90 font-medium">{bn ? inter.dose_timing_applicability_bn : inter.dose_timing_applicability_en}</p>
                  <div className="text-[11px] text-muted-foreground">
                    Source scope: {inter.applies_to_source} • {inter.evidence_source}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 5: FOOD MATRIX INTELLIGENCE (U39) */}
      {section === 'matrix' && (
        <div data-testid="r17-panel-matrix" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {bn ? 'ফুড ম্যাট্রিক্স ইন্টেলিজেন্স (U39)' : 'Qualitative Food Matrix Intelligence (U39)'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {bn
                  ? 'খাদ্যের প্রকৃত পুষ্টিমান অপরিবর্তিত রেখে গঠন, প্রক্রিয়াকরণ ও প্রস্তুতি মূল্যায়ন করে।'
                  : 'Evaluates whole-food structure, processing, fiber form, and culinary prep qualitatively without altering FCTB nutrient measurements.'}
              </p>
            </div>
            <span data-testid="r17-food-db-count" className="px-2.5 py-1 rounded-xl bg-secondary text-xs font-mono">
              {foodStats.total_foods} foods ({foodStats.baseline_bangladesh_foods} BD + {foodStats.international_foods} Intl)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {r17Contract.food_matrix_profiles.slice(0, 12).map(mp => (
              <div key={mp.food_id} className="border border-border rounded-xl p-3 bg-background/60 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-foreground">{bn ? mp.food_name_bn : mp.food_name_en}</span>
                  <span className="px-2 py-0.5 rounded bg-secondary text-[10px] font-mono">{mp.whole_food_structure}</span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Processing: {mp.processing_level} • State: {mp.physical_state} • Status: {mp.matrix_data_status}
                </div>
                <div className="text-muted-foreground">{bn ? mp.bioavailability_context_bn : mp.bioavailability_context_en}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 6: INTEGRATED NUTRITION CONTRACT (STAGE F & I) */}
      {section === 'contract' && (
        <div data-testid="r17-panel-contract" className="bg-card border border-border rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <Layers className="h-4 w-4 text-primary" />
            <span>{bn ? 'সমন্বিত পুষ্টি কনট্র্যাক্ট ও R18 হ্যান্ডওভার (Stage F & I)' : 'Integrated Personalized Nutrition Contract & R18 Handover'}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl border border-border bg-background/60 space-y-1">
              <div className="font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>1. Non-Overridable Safety Restrictions ({r17Contract.non_overridable_safety_restrictions.length})</span>
              </div>
              <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                {r17Contract.non_overridable_safety_restrictions.slice(0, 6).map(item => (
                  <li key={item} className="font-mono text-[11px]">{item}</li>
                ))}
              </ul>
            </div>

            <div className="p-3 rounded-xl border border-border bg-background/60 space-y-1">
              <div className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>2. Explicitly Authorized Constraints</span>
              </div>
              <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                {Object.entries(r17Contract.explicitly_authorized_constraints).map(([k, spec]) => (
                  <div key={k}>{k}: {spec.value ?? 'null'} {spec.unit} ({spec.authorization_status})</div>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl border border-border bg-background/60 space-y-1">
              <div className="font-bold text-primary flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5" />
                <span>3. Proposed Nutritional Objectives (Non-Binding)</span>
              </div>
              <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                {Object.entries(r17Contract.proposed_nutritional_objectives).map(([k, spec]) => (
                  <div key={k}>{k}: {spec.value ?? 'null'} {spec.unit} ({spec.authorization_status})</div>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl border border-border bg-background/60 space-y-1">
              <div className="font-bold text-amber-700 dark:text-amber-300">
                5. Unresolved Requirements ({r17Contract.unresolved_clinical_requirements.length})
              </div>
              <div className="font-mono text-[11px] text-muted-foreground space-y-0.5">
                {r17Contract.unresolved_clinical_requirements.length === 0
                  ? 'None'
                  : r17Contract.unresolved_clinical_requirements.slice(0, 6).map(u => <div key={u}>{u}</div>)}
              </div>
              <div className="pt-1 text-[11px] font-semibold">
                R18 Handover Ready: {r18Handover.handover_version} • Locked Items: {r18Handover.locked_prescription_components.length}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
