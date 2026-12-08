'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  History,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { usePractice } from '@/context/PracticeContext';
import { R8_BASELINE_FOODS } from '@/engine/r8/foodFoundation';
import {
  BANGLA_AFFORDABILITY_LABELS,
  evaluatePersistentReclassificationCandidates,
} from '@/engine/r9/affordabilityClassification';
import { computeFoodHistoricalSummary } from '@/engine/r9/historicalPriceIntelligence';
import { canPublishCentralPriceChanges, exportPriceSnapshotCsv, mergeObservationsIdempotently, validatePriceObservation } from '@/engine/r9/priceRegistry';
import {
  R9BaselineAffordabilityTier,
  R9FoodPriceObservation,
  R9ManualPriceOverride,
} from '@/types/r9Affordability';
import { parseMarketPriceCsv } from '../../../scripts/market-prices/adapters';

type AdminSubTab =
  | 'library'
  | 'tiers'
  | 'sync'
  | 'import'
  | 'overrides'
  | 'history'
  | 'quality';

const DIVISIONS = ['Dhaka', 'Chattogram', 'Rajshahi', 'Sylhet', 'Khulna', 'Barishal', 'Rangpur', 'Mymensingh'];

export function FoodPriceAdminWorkspace() {
  const {
    language,
    currentClinician,
    r9PriceSnapshot,
    setR9PriceSnapshot,
  } = usePractice();
  const bn = language === 'bn';

  const [subTab, setSubTab] = useState<AdminSubTab>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDivision, setSelectedDivision] = useState('Dhaka');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Price edit state
  const [editFoodId, setEditFoodId] = useState('f_01_0012');
  const [editPriceBdt, setEditPriceBdt] = useState('68');
  const [editMarket, setEditMarket] = useState('Karwan Bazar Retail');
  const [editPriceType, setEditPriceType] = useState<'retail' | 'wholesale'>('retail');

  // Override form state
  const [ovFoodId, setOvFoodId] = useState('f_02_0008');
  const [ovPriceBdt, setOvPriceBdt] = useState('120');
  const [ovReason, setOvReason] = useState('Local market monitoring adjustment');
  const [ovExpiry, setOvExpiry] = useState('2026-12-31');

  // CSV import state
  const [csvText, setCsvText] = useState(
    'commodity,division,district,market,price_type,unit,quantity,price_min,price_max,reference_price,observation_date\n' +
      'Coarse Rice (Swarna/BR-11),Dhaka,Dhaka,Karwan Bazar,retail,kg,1,63,67,65,2026-11-28\n' +
      'Mixed Small Indigenous Fish,Dhaka,Dhaka,Karwan Bazar,retail,kg,1,300,350,325,2026-11-28'
  );
  const [stagedReview, setStagedReview] = useState<Array<{ raw_label: string; reason: string; price?: number; division: string }>>([]);

  const isCentralAdmin = canPublishCentralPriceChanges(currentClinician?.role);

  const filteredFoods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return R8_BASELINE_FOODS.filter(
      f =>
        !q ||
        f.id.toLowerCase().includes(q) ||
        f.name_en.toLowerCase().includes(q) ||
        f.name_bn.includes(searchQuery.trim())
    ).slice(0, 40);
  }, [searchQuery]);

  const reclassificationSuggestions = useMemo(
    () => evaluatePersistentReclassificationCandidates(r9PriceSnapshot),
    [r9PriceSnapshot]
  );

  const coverageStats = useMemo(() => {
    const obsFoodIds = new Set(r9PriceSnapshot.observations.filter(o => o.price_type === 'retail').map(o => o.food_id));
    const tierIds = new Set(r9PriceSnapshot.baseline_tiers.filter(t => t.baseline_tier !== 'unclassified').map(t => t.food_id));
    const reviewedTiers = r9PriceSnapshot.baseline_tiers.filter(t => t.admin_review_status === 'approved').length;
    const provisionalTiers = r9PriceSnapshot.baseline_tiers.filter(t => t.admin_review_status === 'provisional_seed').length;
    return {
      totalFoods: R8_BASELINE_FOODS.length,
      pricedFoods: obsFoodIds.size,
      tieredFoods: tierIds.size,
      reviewedTiers,
      provisionalTiers,
      unpricedFoods: R8_BASELINE_FOODS.length - obsFoodIds.size,
      activeOverrides: r9PriceSnapshot.manual_overrides.filter(o => o.is_active).length,
      unresolvedMappings: r9PriceSnapshot.commodity_mappings.filter(m => !m.admin_confirmed).length,
    };
  }, [r9PriceSnapshot]);

  const handleSaveAdminPrice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCentralAdmin) {
      setStatusMsg('Permission denied: Only CLINICAL_DIRECTOR may publish central food price changes.');
      return;
    }
    const res = validatePriceObservation({
      food_id: editFoodId,
      division: selectedDivision,
      district: selectedDivision,
      market: editMarket,
      price_type: editPriceType,
      purchase_unit: 'kg',
      purchase_quantity: 1,
      reference_price: Number(editPriceBdt),
      source_name: 'Administrator Entry',
      source_observation_date: new Date().toISOString().slice(0, 10),
      verification_status: 'admin_reviewed',
      created_by: currentClinician?.name || 'CLINICAL_DIRECTOR',
    });
    if (!res.valid || !res.normalized) {
      setStatusMsg(res.reason || 'Invalid price observation.');
      return;
    }
    const merged = mergeObservationsIdempotently(
      r9PriceSnapshot.observations,
      [res.normalized],
      r9PriceSnapshot.manual_overrides
    );
    setR9PriceSnapshot({
      ...r9PriceSnapshot,
      observations: merged.merged,
      historical_series: [...r9PriceSnapshot.historical_series, res.normalized],
    });
    setStatusMsg(`Saved ${editPriceType} price ${res.normalized.normalized_price} BDT/kg for ${editFoodId} (${selectedDivision}).`);
  };

  const handleAssignTier = (foodId: string, tier: R9BaselineAffordabilityTier) => {
    if (!isCentralAdmin) {
      setStatusMsg('Permission denied: Only CLINICAL_DIRECTOR may modify central baseline tiers.');
      return;
    }
    const food = R8_BASELINE_FOODS.find(f => f.id === foodId);
    const existing = r9PriceSnapshot.baseline_tiers.filter(b => b.food_id !== foodId);
    setR9PriceSnapshot({
      ...r9PriceSnapshot,
      baseline_tiers: [
        ...existing,
        {
          food_id: foodId,
          comparison_group: food?.exchange_group || food?.category || 'other',
          baseline_tier: tier,
          classification_method: 'admin_reviewed',
          evidence_or_rationale: 'Updated via Food Price Administration workspace.',
          reference_period: '2026-Q4',
          geographical_scope: 'Bangladesh National Reference',
          confidence: 'high',
          admin_review_status: 'approved',
          last_reviewed_date: new Date().toISOString().slice(0, 10),
          classification_version: 2,
        },
      ],
    });
    setStatusMsg(`Assigned baseline tier "${tier}" to ${foodId}.`);
  };

  const handleCreateOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCentralAdmin) {
      setStatusMsg('Permission denied: Only CLINICAL_DIRECTOR may create central overrides.');
      return;
    }
    const val = Number(ovPriceBdt);
    if (!Number.isFinite(val) || val <= 0) {
      setStatusMsg('Override price must be a positive number.');
      return;
    }
    const prevObs = r9PriceSnapshot.observations.find(o => o.food_id === ovFoodId && o.division === selectedDivision);
    const override: R9ManualPriceOverride = {
      override_id: `ov_${Date.now()}`,
      food_id: ovFoodId,
      division: selectedDivision,
      override_value_bdt: val,
      purchase_unit: 'kg',
      purchase_quantity: 1,
      reason: ovReason,
      source: 'Administrator Manual Override',
      created_at: new Date().toISOString(),
      effective_from: new Date().toISOString().slice(0, 10),
      effective_until: ovExpiry,
      admin_id: currentClinician?.name || 'CLINICAL_DIRECTOR',
      previous_value_bdt: prevObs?.normalized_price,
      is_active: true,
    };
    setR9PriceSnapshot({
      ...r9PriceSnapshot,
      manual_overrides: [override, ...r9PriceSnapshot.manual_overrides],
    });
    setStatusMsg(`Active override created: ${ovFoodId} = ${val} BDT/kg in ${selectedDivision} (until ${ovExpiry}).`);
  };

  const handleCsvImport = () => {
    const parsed = parseMarketPriceCsv({
      csv_text: csvText,
      source_name: 'CSV_IMPORT',
      default_division: selectedDivision,
      mappings: r9PriceSnapshot.commodity_mappings,
      existing_observations: r9PriceSnapshot.observations,
    });
    setStagedReview(parsed.staged_for_review);
    if (parsed.accepted.length > 0 && isCentralAdmin) {
      const merged = mergeObservationsIdempotently(
        r9PriceSnapshot.observations,
        parsed.accepted,
        r9PriceSnapshot.manual_overrides
      );
      setR9PriceSnapshot({
        ...r9PriceSnapshot,
        observations: merged.merged,
      });
    }
    setStatusMsg(
      `CSV parsed: ${parsed.accepted.length} accepted, ${parsed.staged_for_review.length} staged for review, ${parsed.rejected.length} rejected.`
    );
  };

  const tabs: Array<{ id: AdminSubTab; label_en: string; label_bn: string }> = [
    { id: 'library', label_en: 'Price Library', label_bn: 'মূল্য লাইব্রেরি' },
    { id: 'tiers', label_en: 'Baseline Tiers', label_bn: 'বেসলাইন শ্রেণি' },
    { id: 'sync', label_en: 'Govt Sync (DAM/TCB)', label_bn: 'সরকারি সিঙ্ক' },
    { id: 'import', label_en: 'Import & Mapping', label_bn: 'ইমপোর্ট ও ম্যাপিং' },
    { id: 'overrides', label_en: 'Manual Overrides', label_bn: 'ম্যানুয়াল ওভাররাইড' },
    { id: 'history', label_en: 'Historical Prices', label_bn: 'মূল্য ইতিহাস' },
    { id: 'quality', label_en: 'Data Quality & Coverage', label_bn: 'তথ্য মান ও কভারেজ' },
  ];

  return (
    <div className="space-y-6" data-testid="r9-price-admin-workspace">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
              R9 HYBRID MARKET INTELLIGENCE • ADMIN WORKSPACE
            </div>
            <h1 className="text-lg font-bold text-foreground">
              {bn ? 'খাদ্য মূল্য ও ক্রয়ক্ষমতা প্রশাসন (U09)' : 'Food Price & Affordability Administration'}
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {bn
                ? 'সরকারি বাজারদর সিঙ্ক, আঞ্চলিক মূল্য সংরক্ষণ এবং বেসলাইন শ্রেণি ব্যবস্থাপনা। (ক্লিনিক্যাল নিরাপত্তা সর্বদা অগ্রাধিকার)'
                : 'Central snapshot governance, DAM/TCB source audit, regional prices, and manual overrides. Client-side edits remain local in static mode.'}
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              data-testid="r9-admin-role-badge"
              className={`px-3 py-1.5 rounded-xl font-bold border ${
                isCentralAdmin
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
              }`}
            >
              {isCentralAdmin ? 'CLINICAL_DIRECTOR (Publish Enabled)' : `${currentClinician?.role || 'READ_ONLY'} (Central Publish Blocked)`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              data-testid={`r9-admin-tab-${t.id}`}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                subTab === t.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary/60 text-foreground hover:bg-secondary'
              }`}
            >
              {bn ? t.label_bn : t.label_en}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div
          data-testid="r9-admin-status-msg"
          className="p-3 rounded-xl border border-primary/30 bg-primary/10 text-xs font-semibold text-foreground"
        >
          {statusMsg}
        </div>
      )}

      {subTab === 'library' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSaveAdminPrice} className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <h2 className="font-bold text-sm text-foreground flex items-center gap-1.5">
              <Database className="h-4 w-4 text-primary" />
              <span>{bn ? 'আঞ্চলিক বাজারদর হালনাগাদ' : 'Update Regional Food Price'}</span>
            </h2>
            <div className="space-y-2 text-xs">
              <label className="block font-semibold">
                Food ID
                <select
                  data-testid="r9-admin-food-select"
                  value={editFoodId}
                  onChange={e => setEditFoodId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  {R8_BASELINE_FOODS.slice(0, 80).map(f => (
                    <option key={f.id} value={f.id}>
                      {f.id} — {f.name_en}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block font-semibold">
                Division
                <select
                  data-testid="r9-admin-division-select"
                  value={selectedDivision}
                  onChange={e => setSelectedDivision(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                >
                  {DIVISIONS.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block font-semibold">
                  Price (BDT / kg)
                  <input
                    data-testid="r9-admin-price-input"
                    type="number"
                    min="1"
                    step="0.5"
                    value={editPriceBdt}
                    onChange={e => setEditPriceBdt(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                  />
                </label>
                <label className="block font-semibold">
                  Type
                  <select
                    value={editPriceType}
                    onChange={e => setEditPriceType(e.target.value as 'retail' | 'wholesale')}
                    className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                  >
                    <option value="retail">Retail</option>
                    <option value="wholesale">Wholesale</option>
                  </select>
                </label>
              </div>
              <label className="block font-semibold">
                Market Name
                <input
                  type="text"
                  value={editMarket}
                  onChange={e => setEditMarket(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </label>
              <button
                type="submit"
                data-testid="r9-admin-save-price-btn"
                disabled={!isCentralAdmin}
                className="w-full py-2 rounded-xl bg-primary text-primary-foreground font-bold disabled:opacity-50"
              >
                {bn ? 'মূল্য সংরক্ষণ করুন' : 'Publish Price Observation'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-2 rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm">Active Price Observations ({r9PriceSnapshot.observations.length})</h2>
              <div className="relative w-64">
                <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Filter canonical foods..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-background text-xs"
                />
              </div>
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-xs">
                <thead className="bg-secondary/50 text-left">
                  <tr>
                    <th className="p-2">Food ID / Name</th>
                    <th className="p-2">Region</th>
                    <th className="p-2">Type</th>
                    <th className="p-2">Normalized (BDT)</th>
                    <th className="p-2">Obs Date</th>
                    <th className="p-2">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r9PriceSnapshot.observations.map(obs => {
                    const f = R8_BASELINE_FOODS.find(x => x.id === obs.food_id);
                    return (
                      <tr key={obs.price_observation_id}>
                        <td className="p-2 font-medium">{obs.food_id} · {f?.name_en || obs.source_commodity_name}</td>
                        <td className="p-2">{obs.division}{obs.market ? ` (${obs.market})` : ''}</td>
                        <td className="p-2 uppercase text-[10px] font-bold">{obs.price_type}</td>
                        <td className="p-2 font-bold text-emerald-600 dark:text-emerald-400">
                          ৳{obs.normalized_price} / {obs.purchase_unit}
                          {obs.is_midpoint_estimate && <span className="ml-1 text-[10px] text-amber-500">(midpoint)</span>}
                        </td>
                        <td className="p-2">{obs.source_observation_date}</td>
                        <td className="p-2 text-muted-foreground">{obs.source_name}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'tiers' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm">Layer A — Structural Baseline Affordability Tiers</h2>
              <p className="text-xs text-muted-foreground">Foods without adequate reference data remain Unclassified (never fabricated).</p>
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search canonical food database..."
              className="px-3 py-1.5 rounded-xl border border-border bg-background text-xs w-64"
            />
          </div>
          {reclassificationSuggestions.length > 0 && (
            <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-1">
              <div className="font-bold text-amber-600 dark:text-amber-300">Persistent Reclassification Suggestions</div>
              {reclassificationSuggestions.map(s => (
                <div key={s.food_id}>
                  {s.food_id}: {s.current_baseline_tier} → {s.suggested_tier} ({s.reason_en})
                </div>
              ))}
            </div>
          )}
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-xs">
              <thead className="bg-secondary/50 text-left">
                <tr>
                  <th className="p-2">Food</th>
                  <th className="p-2">Group</th>
                  <th className="p-2">Current Tier</th>
                  <th className="p-2">Assign Tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredFoods.map(f => {
                  const rec = r9PriceSnapshot.baseline_tiers.find(b => b.food_id === f.id);
                  const tier = rec?.baseline_tier || 'unclassified';
                  return (
                    <tr key={f.id}>
                      <td className="p-2 font-medium">{f.id} · {f.name_en}</td>
                      <td className="p-2">{f.exchange_group || f.category}</td>
                      <td className="p-2 font-bold">
                        {BANGLA_AFFORDABILITY_LABELS[tier].en} ({BANGLA_AFFORDABILITY_LABELS[tier].bn})
                      </td>
                      <td className="p-2">
                        <select
                          data-testid={`r9-tier-select-${f.id}`}
                          value={tier}
                          disabled={!isCentralAdmin}
                          onChange={e => handleAssignTier(f.id, e.target.value as R9BaselineAffordabilityTier)}
                          className="rounded-lg border border-border bg-background px-2 py-1 text-xs"
                        >
                          <option value="economy">economy</option>
                          <option value="moderate">moderate</option>
                          <option value="premium">premium</option>
                          <option value="luxury">luxury</option>
                          <option value="unclassified">unclassified</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'sync' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3" data-testid="r9-sync-status-panel">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-primary" />
              <span>Official Bangladesh Market Data Sources (DAM & TCB)</span>
            </h2>
            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              Offline Fallback Active — Snapshot Preserved
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {r9PriceSnapshot.sync_sources.map(src => (
              <div key={src.source_id} className="p-3 rounded-xl border border-border bg-background space-y-1 text-xs">
                <div className="font-bold text-foreground">{src.name}</div>
                <div className="text-[11px] text-primary break-all">{src.url}</div>
                <div className="flex flex-wrap gap-1.5 items-center">
                  <div className="inline-block px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold text-[10px]">
                    {src.status}
                  </div>
                  {src.market_profile && (
                    <div className="inline-block px-2 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold text-[10px]">
                      {src.market_profile}
                    </div>
                  )}
                  <span className="text-[10px] text-muted-foreground">
                    mapped: {src.mapped_count} · staged: {src.unresolved_count}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">{src.status_note}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'import' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-4">
          <h2 className="font-bold text-sm flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            <span>CSV / Official Report Import & Commodity Mapping Review</span>
          </h2>
          <textarea
            data-testid="r9-csv-import-textarea"
            rows={5}
            value={csvText}
            onChange={e => setCsvText(e.target.value)}
            className="w-full rounded-xl border border-border bg-background p-3 font-mono text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="r9-csv-import-btn"
              onClick={handleCsvImport}
              className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold"
            >
              Parse & Import CSV
            </button>
            <button
              type="button"
              data-testid="r9-csv-export-btn"
              onClick={() => {
                const csv = exportPriceSnapshotCsv(r9PriceSnapshot);
                const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `shuddho-market-prices-${selectedDivision.toLowerCase()}.csv`;
                a.click();
              }}
              className="px-4 py-2 rounded-xl border border-border bg-card hover:bg-secondary text-xs font-bold"
            >
              Export Market Prices CSV
            </button>
          </div>
          {stagedReview.length > 0 && (
            <div data-testid="r9-staged-review-list" className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs space-y-1">
              <div className="font-bold">Staged for Admin Mapping Review ({stagedReview.length}):</div>
              {stagedReview.map((s, idx) => (
                <div key={idx}>{s.raw_label} ({s.division}): {s.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'overrides' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleCreateOverride} className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs">
            <h2 className="font-bold text-sm">Create Manual Price Override</h2>
            <label className="block font-semibold">
              Food ID
              <select
                data-testid="r9-override-food-select"
                value={ovFoodId}
                onChange={e => setOvFoodId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
              >
                {R8_BASELINE_FOODS.slice(0, 60).map(f => (
                  <option key={f.id} value={f.id}>{f.id} — {f.name_en}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block font-semibold">
                Override Price (BDT/kg)
                <input
                  data-testid="r9-override-price-input"
                  type="number"
                  value={ovPriceBdt}
                  onChange={e => setOvPriceBdt(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </label>
              <label className="block font-semibold">
                Effective Until
                <input
                  type="date"
                  value={ovExpiry}
                  onChange={e => setOvExpiry(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
                />
              </label>
            </div>
            <label className="block font-semibold">
              Reason
              <input
                type="text"
                value={ovReason}
                onChange={e => setOvReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2"
              />
            </label>
            <button
              type="submit"
              data-testid="r9-override-submit-btn"
              disabled={!isCentralAdmin}
              className="w-full py-2 rounded-xl bg-primary text-primary-foreground font-bold disabled:opacity-50"
            >
              Activate Override
            </button>
          </form>

          <div className="rounded-2xl border border-border bg-card p-4 space-y-2 text-xs">
            <h2 className="font-bold text-sm">Active & Historical Overrides ({r9PriceSnapshot.manual_overrides.length})</h2>
            {r9PriceSnapshot.manual_overrides.map(o => (
              <div key={o.override_id} className="p-2.5 rounded-xl border border-border flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold">{o.food_id} · ৳{o.override_value_bdt}/{o.purchase_unit} ({o.division})</div>
                  <div className="text-[11px] text-muted-foreground">{o.reason} · until {o.effective_until}</div>
                </div>
                {o.is_active && isCentralAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      setR9PriceSnapshot({
                        ...r9PriceSnapshot,
                        manual_overrides: r9PriceSnapshot.manual_overrides.map(x =>
                          x.override_id === o.override_id ? { ...x, is_active: false } : x
                        ),
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-600 text-[11px] font-bold"
                  >
                    Rollback
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'history' && (
        <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
          <h2 className="font-bold text-sm flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <span>Historical Price Medians & Movement Detection</span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {['f_01_0012', 'f_02_0008', 'f_11_0001'].map(fid => {
              const hist = computeFoodHistoricalSummary(fid, r9PriceSnapshot);
              const f = R8_BASELINE_FOODS.find(x => x.id === fid);
              return (
                <div key={fid} className="p-3 rounded-xl border border-border bg-background space-y-1">
                  <div className="font-bold">{f?.name_en || fid}</div>
                  <div>Observations: {hist.observation_count}</div>
                  <div>Latest: ৳{hist.latest_bdt ?? 'N/A'} | 30d Median: ৳{hist.median_30d_bdt ?? 'N/A'} | 90d Median: ৳{hist.median_90d_bdt ?? 'N/A'}</div>
                  <div>Range: ৳{hist.min_bdt ?? 'N/A'} – ৳{hist.max_bdt ?? 'N/A'}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'quality' && (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4" data-testid="r9-quality-coverage-panel">
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Canonical FCTB Foods</div>
            <div className="text-2xl font-bold">{coverageStats.totalFoods}</div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Foods with Current Verified Price</div>
            <div className="text-2xl font-bold text-emerald-600">{coverageStats.pricedFoods}</div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Foods with Approved/Seeded Baseline Tier</div>
            <div className="text-2xl font-bold text-primary">{coverageStats.tieredFoods}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">
              {coverageStats.reviewedTiers} admin-approved · {coverageStats.provisionalTiers} provisional benchmarked
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Unpriced Foods (Honest Missing Status)</div>
            <div className="text-2xl font-bold text-amber-600">{coverageStats.unpricedFoods}</div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Active Admin Overrides</div>
            <div className="text-2xl font-bold">{coverageStats.activeOverrides}</div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="text-xs text-muted-foreground">Unresolved Commodity Mappings</div>
            <div className="text-2xl font-bold">{coverageStats.unresolvedMappings}</div>
          </div>
        </div>
      )}
    </div>
  );
}
