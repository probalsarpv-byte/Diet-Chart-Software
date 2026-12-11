'use client';

import React, { useState } from 'react';
import { usePractice } from '@/context/PracticeContext';
import { useAssessment } from '@/context/AssessmentContext';
import {
  FFQ_FOOD_DEFINITIONS,
  FREQUENCY_NUMERIC_ESTIMATES
} from '@/engine/assessment/ffqEngine';
import {
  FFQFoodGroupId,
  FFQFrequencyOption,
  FFQPortionSize
} from '@/types/assessment';
import {
  Utensils,
  Leaf,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Filter,
  CheckCircle2,
  Clock,
  Sparkles
} from 'lucide-react';

const FREQUENCY_OPTIONS: { value: FFQFrequencyOption; label_en: string; label_bn: string }[] = [
  { value: '0_times', label_en: '0 times', label_bn: '০ বার' },
  { value: '1_2_times', label_en: '1-2 times', label_bn: '১-২ বার' },
  { value: '3_4_times', label_en: '3-4 times', label_bn: '৩-৪ বার' },
  { value: '5_6_times', label_en: '5-6 times', label_bn: '৫-৬ বার' },
  { value: '7_10_times', label_en: '7-10 times (daily)', label_bn: '৭-১০ বার (প্রতিদিন)' },
  { value: '11_14_times', label_en: '11-14 times (~2x/d)', label_bn: '১১-১৪ বার (দিনে ২ বার)' },
  { value: '15_21_times', label_en: '15-21 times (~3x/d)', label_bn: '১৫-২১ বার (দিনে ৩ বার)' },
  { value: '22_plus_times', label_en: '22+ times', label_bn: '২২+ বার' },
  { value: 'not_sure', label_en: 'Not sure', label_bn: 'নিশ্চিত নই' }
];

const PORTION_OPTIONS: { value: FFQPortionSize; label_en: string; label_bn: string }[] = [
  { value: 'small', label_en: 'Small', label_bn: 'ছোট' },
  { value: 'medium', label_en: 'Medium', label_bn: 'মাঝারি' },
  { value: 'large', label_en: 'Large', label_bn: 'বড়' },
  { value: 'extra_large', label_en: 'X-Large', label_bn: 'অনেক বড়' }
];

export const StepFoodFrequency: React.FC = () => {
  const { language } = usePractice();
  const bn = language === 'bn';
  const {
    ffqItems,
    setFFQItem,
    ffqHabits,
    setFFQHabits,
    dietaryRecallDays,
    setDietaryRecallDay,
    ffqAnalysis,
    mode,
    setCurrentStep
  } = useAssessment();

  const [activeTab, setActiveTab] = useState<'survey' | 'recall' | 'habits'>('survey');
  const [filterCategory, setFilterCategory] = useState<string>('all');

  const visibleFoods = FFQ_FOOD_DEFINITIONS.filter(f => {
    if ((mode === 'quick' || mode === 'followup') && !f.isHighValueQuick && !ffqItems[f.id]?.frequency) {
      return false;
    }
    if (filterCategory !== 'all' && f.category !== filterCategory) {
      return false;
    }
    return true;
  });

  const handleFrequencySelect = (foodId: FFQFoodGroupId, freq: FFQFrequencyOption) => {
    const existing = ffqItems[foodId] || { food_group_id: foodId, portion_size: 'medium' };
    setFFQItem(foodId, {
      ...existing,
      frequency: freq
    });
  };

  const handlePortionSelect = (foodId: FFQFoodGroupId, portion: FFQPortionSize) => {
    const existing = ffqItems[foodId] || { food_group_id: foodId, frequency: '0_times' };
    setFFQItem(foodId, {
      ...existing,
      portion_size: portion
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-foreground">
            {bn ? 'ধাপ ৫: ৭ দিনের খাদ্য ফ্রিকোয়েন্সি সমীক্ষা (FFQ)' : 'Step 5: Seven-Day Food Frequency Questionnaire (FFQ)'}
          </h3>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
            {mode === 'quick' || mode === 'followup' ? (bn ? 'দ্রুত খাদ্য সমীক্ষা' : 'Rapid food survey') : mode === 'standard' ? (bn ? 'নিয়মিত খাদ্য সমীক্ষা' : 'Standard food survey') : (bn ? 'পূর্ণাঙ্গ খাদ্য সমীক্ষা' : 'Comprehensive food survey')}
          </span>
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">
          {bn
            ? 'ডায়রি টাইপ করার কোনো প্রয়োজন নেই। গত ৭ দিনে রোগী কতবার খাবারটি গ্রহণ করেছেন তা বাটনে ক্লিক করে নির্বাচন করুন।'
            : 'No daily food diary required. Simply click the frequency options representing the past 7 days of consumption.'}
        </p>
      </div>

      {/* Summary Scorecard */}
      <div className="bg-card border rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            {bn ? 'খাদ্যাভ্যাস বিশ্লেষণ সূচক (FFQ Analysis)' : 'Dietary Pattern Analysis Summary'}
          </h4>
          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
            ffqAnalysis.summary.atypical_week_flag ? 'bg-amber-500/10 text-amber-600' : 'bg-emerald-500/10 text-emerald-600'
          }`}>
            {ffqAnalysis.summary.atypical_week_flag
              ? (bn ? 'ব্যতিক্রমী সপ্তাহ' : 'Atypical Week')
              : (bn ? 'স্বাভাবিক সপ্তাহ' : 'Representative Week')}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
          <div className="p-3 rounded-xl bg-muted/60 border">
            <div className="text-[10px] text-muted-foreground font-semibold">{bn ? "উদ্ভিদজাত খাবারের বৈচিত্র্য" : "Plant Diversity"}</div>
            <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {ffqAnalysis.summary.weekly_plant_diversity_score} / 8
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {ffqAnalysis.summary.weekly_plant_diversity_score >= 5 ? 'Good Diversity' : 'Low Plant Variety'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-muted/60 border">
            <div className="text-[10px] text-muted-foreground font-semibold">{bn ? "দৈনিক ফল ও সবজি" : "Fruit & Veg Daily"}</div>
            <div className="text-base font-bold text-foreground mt-0.5">
              ~{ffqAnalysis.summary.daily_fruit_veg_servings_est} serv/day
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {ffqAnalysis.summary.daily_fruit_veg_servings_est >= 3 ? 'Adequate' : 'Below WHO target'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-muted/60 border">
            <div className="text-[10px] text-muted-foreground font-semibold">{bn ? "অতি প্রক্রিয়াজাত খাবারের পরিমাণ" : "Ultra-Processed Burden"}</div>
            <div className={`text-base font-bold mt-0.5 ${
              ffqAnalysis.summary.ultra_processed_burden === 'high' || ffqAnalysis.summary.ultra_processed_burden === 'very_high'
                ? 'text-rose-500'
                : 'text-emerald-500'
            }`}>
              {ffqAnalysis.summary.ultra_processed_burden.toUpperCase()}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              Street food / Bakery
            </div>
          </div>

          <div className="p-3 rounded-xl bg-muted/60 border">
            <div className="text-[10px] text-muted-foreground font-semibold">{bn ? "যোগ করা চিনি ও সোডিয়াম" : "Added Sugar & Sodium"}</div>
            <div className={`text-base font-bold mt-0.5 ${
              ffqAnalysis.summary.sodium_risk_flag ? 'text-amber-500' : 'text-emerald-500'
            }`}>
              {ffqAnalysis.summary.added_sugar_exposure} / {ffqAnalysis.summary.sodium_risk_flag ? 'High Na' : 'Mod Na'}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5">
              {ffqAnalysis.summary.sodium_risk_flag ? 'Table salt added' : 'Standard salt'}
            </div>
          </div>
        </div>
      </div>

      {/* E08 Explicit Method Distinction Banner: Habitual FFQ vs Retrospective Recall vs Prospective Diet Chart */}
      <div
        data-testid="ffq-recall-separation-banner"
        className="p-3 rounded-xl border border-blue-500/20 bg-blue-500/5 text-[11px] text-foreground grid grid-cols-1 md:grid-cols-3 gap-2"
      >
        <div>
          <strong className="text-blue-600 dark:text-blue-400">
            {bn ? '১. অভ্যাসগত FFQ:' : '1. Habitual FFQ:'}
          </strong>{' '}
          {bn ? 'সাধারণ সাপ্তাহিক খাদ্যাভ্যাস ও বৈচিত্র্য সমীক্ষা।' : 'Usual weekly frequency pattern & plant diversity.'}
        </div>
        <div>
          <strong className="text-emerald-600 dark:text-emerald-400">
            {bn ? '২. বিগত ৭ দিনের রিকল:' : '2. Retrospective 7-Day Recall:'}
          </strong>{' '}
          {bn ? 'গত ১–৭ দিনে বাস্তবে কী খেয়েছেন (আংশিক বা বাদ পড়া দিন অনুমান করা হয় না)।' : 'Actual intake remembered for past 1–7 days (partial/skipped days stay blank).'}
        </div>
        <div>
          <strong className="text-amber-600 dark:text-amber-400">
            {bn ? '৩. আসন্ন ৭ দিনের ডায়েট চার্ট:' : '3. Prospective 7-Day Diet Chart:'}
          </strong>{' '}
          {bn ? 'ডায়েট প্ল্যানার ট্যাবে প্রস্তুতকৃত চিকিৎসক-অনুমোদিত প্রেসক্রিপশন।' : 'Prescribed future 7-day plan created separately in Diet Chart Tab.'}
        </div>
      </div>

      {/* Mode Sub-Tabs: FFQ Survey vs Retrospective 7-Day Recall vs General Dietary Habits */}
      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        <button
          type="button"
          data-testid="tab-ffq-survey"
          onClick={() => setActiveTab('survey')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'survey'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          {bn ? 'অভ্যাসগত FFQ সমীক্ষা (খাবারভিত্তিক)' : 'Habitual FFQ (Food Groups)'}
        </button>

        <button
          type="button"
          data-testid="tab-ffq-recall"
          onClick={() => setActiveTab('recall')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'recall'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          {bn ? 'বিগত ৭ দিনের রিকল (আংশিক অনুমোদিত)' : 'Retrospective 7-Day Recall (Optional)'}
        </button>

        <button
          type="button"
          data-testid="tab-ffq-habits"
          onClick={() => setActiveTab('habits')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'habits'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          {bn ? 'খাবারের সময়সূচি ও রান্না তেল/লবণ' : 'Meal Timing, Oil & Salt Habits'}
        </button>
      </div>

      {/* TAB 1: Food Group Survey */}
      {activeTab === 'survey' && (
        <div className="space-y-4">
          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
            {[
              { id: 'all', label_en: 'All Foods', label_bn: 'সকল খাদ্য' },
              { id: 'grain', label_en: 'Grains & Rice', label_bn: 'চাল ও শস্য' },
              { id: 'protein', label_en: 'Proteins & Dal', label_bn: 'মাছ, মাংস, ডাল ও ডিম' },
              { id: 'vegetable', label_en: 'Vegetables & Shak', label_bn: 'শাকসবজি' },
              { id: 'fruit', label_en: 'Fruits', label_bn: 'ফলমূল' },
              { id: 'dairy', label_en: 'Milk & Yogurt', label_bn: 'দুধ ও দই' },
              { id: 'snack_sweet', label_en: 'Fried & Sweets', label_bn: 'তেলে ভাজা ও মিষ্টি' },
              { id: 'beverage', label_en: 'Tea & Drinks', label_bn: 'চা ও পানীয়' }
            ].map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCategory(cat.id)}
                className={`px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                  filterCategory === cat.id
                    ? 'bg-primary/10 text-primary border border-primary/20 font-bold'
                    : 'bg-card border text-muted-foreground hover:bg-muted'
                }`}
              >
                {bn ? cat.label_bn : cat.label_en}
              </button>
            ))}
          </div>

          {/* Food Cards */}
          <div className="space-y-3">
            {visibleFoods.map(food => {
              const currentResp = ffqItems[food.id] || { frequency: '0_times', portion_size: 'medium' };

              return (
                <div
                  key={food.id}
                  className="bg-card border rounded-2xl p-4 shadow-sm hover:border-primary/40 transition-colors space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-foreground">
                        {bn ? food.name_bn : food.name_en}
                      </h4>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {bn ? `প্রমাণ সার্ভিং: ${food.standardPortionDescription_bn}` : `Standard portion: ${food.standardPortionDescription_en}`}
                      </p>
                    </div>

                    {/* Portion Size Toggle */}
                    <div className="flex items-center gap-1 self-start sm:self-auto">
                      <span className="text-[10px] text-muted-foreground font-semibold mr-1">
                        {bn ? 'পরিমাণ:' : 'Portion:'}
                      </span>
                      {PORTION_OPTIONS.map(p => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => handlePortionSelect(food.id, p.value)}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-all ${
                            currentResp.portion_size === p.value
                              ? 'border-primary bg-primary text-primary-foreground font-bold'
                              : 'border-border text-muted-foreground hover:bg-muted'
                          }`}
                        >
                          {bn ? p.label_bn : p.label_en}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Frequency Click Buttons */}
                  <div>
                    <label className="text-[10px] text-muted-foreground font-semibold block mb-1">
                      {bn ? 'গত ৭ দিনে গ্রহণের সংখ্যা:' : 'Times consumed in past 7 days:'}
                    </label>
                    <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-1.5">
                      {FREQUENCY_OPTIONS.map(opt => {
                        const isSelected = currentResp.frequency === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => handleFrequencySelect(food.id, opt.value)}
                            className={`py-1.5 px-2 rounded-xl border text-[11px] font-medium text-center transition-all ${
                              isSelected
                                ? 'border-primary bg-primary text-primary-foreground font-bold shadow-sm'
                                : 'border-border bg-card text-muted-foreground hover:bg-muted/50'
                            }`}
                          >
                            {bn ? opt.label_bn : opt.label_en}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Retrospective 7-Day Dietary Recall (Distinct from Habitual FFQ & Prospective Diet Chart) */}
      {activeTab === 'recall' && (
        <div data-testid="retrospective-recall-panel" className="bg-card border rounded-2xl p-4 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">
                {bn ? 'বিগত ৭ দিনের প্রকৃত খাদ্য গ্রহণ রিকল (Retrospective Recall)' : 'Retrospective 7-Day Actual Intake Recall'}
              </h4>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {bn
                  ? 'যতটুকু দিন মনে আছে শুধু সেই দিনগুলো লিখুন; খালি বা বাদ দেওয়া দিনগুলোর জন্য কোনো কাল্পনিক ডেটা তৈরি করা হবে না।'
                  : 'Record only days actually recalled (1–7 days). Partial recall is supported cleanly and unrecorded/skipped days are never fabricated.'}
              </p>
            </div>
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              {ffqAnalysis.retrospective_7_day_recall?.recorded_days_count ?? 0} / 7 {bn ? 'দিন লিপিবদ্ধ' : 'days recorded'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {([1, 2, 3, 4, 5, 6, 7] as const).map(offset => {
              const entry = dietaryRecallDays[offset] || { day_offset: offset, status: 'not_recorded' as const };
              const isSkipped = entry.status === 'skipped';
              const dayTitle =
                offset === 1
                  ? (bn ? 'গতকাল (দিন -১)' : 'Yesterday (Day -1)')
                  : (bn ? `দিন -${offset} আগে` : `${offset} Days Ago (Day -${offset})`);
              return (
                <div
                  key={offset}
                  data-testid={`recall-day-${offset}`}
                  className="p-3 rounded-xl border bg-muted/20 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground">{dayTitle}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`recall-skip-day-${offset}`}
                        onClick={() =>
                          setDietaryRecallDay(offset, {
                            ...entry,
                            status: isSkipped ? 'not_recorded' : 'skipped',
                            skipped_reason: isSkipped ? undefined : 'patient_could_not_recall'
                          })
                        }
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition ${
                          isSkipped
                            ? 'bg-amber-500/20 border-amber-500 text-amber-800 dark:text-amber-200'
                            : 'bg-card border-border text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {isSkipped ? (bn ? 'স্কিপড / অজানা' : 'Skipped / Unknown') : (bn ? 'মনে নেই / বাদ দিন' : 'Mark Skipped')}
                      </button>
                    </div>
                  </div>
                  {!isSkipped && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        placeholder={bn ? 'সকাল (যেমন: রুটি/ডিম)' : 'Breakfast recall'}
                        value={entry.breakfast_note || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          const hasAny = Boolean(val.trim() || entry.lunch_note?.trim() || entry.dinner_note?.trim());
                          setDietaryRecallDay(offset, {
                            ...entry,
                            breakfast_note: val,
                            status: hasAny ? 'recorded' : 'not_recorded'
                          });
                        }}
                        className="px-2.5 py-1.5 text-[11px] rounded-lg border bg-background text-foreground outline-none focus:ring-1 focus:ring-primary"
                      />
                      <input
                        type="text"
                        placeholder={bn ? 'দুপুর (যেমন: ভাত/মাছ)' : 'Lunch recall'}
                        value={entry.lunch_note || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          const hasAny = Boolean(entry.breakfast_note?.trim() || val.trim() || entry.dinner_note?.trim());
                          setDietaryRecallDay(offset, {
                            ...entry,
                            lunch_note: val,
                            status: hasAny ? 'recorded' : 'not_recorded'
                          });
                        }}
                        className="px-2.5 py-1.5 text-[11px] rounded-lg border bg-background text-foreground outline-none focus:ring-1 focus:ring-primary"
                      />
                      <input
                        type="text"
                        placeholder={bn ? 'রাত (যেমন: সবজি/ডাল)' : 'Dinner recall'}
                        value={entry.dinner_note || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          const hasAny = Boolean(entry.breakfast_note?.trim() || entry.lunch_note?.trim() || val.trim());
                          setDietaryRecallDay(offset, {
                            ...entry,
                            dinner_note: val,
                            status: hasAny ? 'recorded' : 'not_recorded'
                          });
                        }}
                        className="px-2.5 py-1.5 text-[11px] rounded-lg border bg-background text-foreground outline-none focus:ring-1 focus:ring-primary"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Dietary Habits & Meal Patterns */}
      {activeTab === 'habits' && (
        <div className="bg-card border rounded-2xl p-4 shadow-sm space-y-4">
          <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">
            {bn ? 'দৈনন্দিন আহারের সময়সূচি ও রান্না তেল' : 'Meal Timing, Cooking Oil & Salt Habits'}
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Meal Frequency */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'দৈনিক প্রধান খাবারের সংখ্যা' : 'Daily Meal Frequency'}
              </label>
              <select
                value={ffqHabits.meal_frequency_per_day}
                onChange={(e) => setFFQHabits({ ...ffqHabits, meal_frequency_per_day: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border bg-background text-foreground focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="2_meals">{bn ? "দিনে দুই বেলা" : "2 meals per day"}</option>
                <option value="3_meals">{bn ? "দিনে তিন বেলা" : "3 standard meals per day"}</option>
                <option value="3_meals_1_snack">{bn ? "তিন বেলা ও একটি হালকা নাশতা" : "3 meals + 1 light evening snack"}</option>
                <option value="4_plus_meals">{bn ? "চার বা তার বেশি বেলা" : "4+ frequent meals"}</option>
              </select>
            </div>

            {/* Typical Breakfast */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'সকালের নাশতার ধরন' : 'Typical Breakfast Pattern'}
              </label>
              <select
                value={ffqHabits.typical_breakfast}
                onChange={(e) => setFFQHabits({ ...ffqHabits, typical_breakfast: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border bg-background text-foreground focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="heavy_rice_or_ruti">{bn ? "রুটি, ডাল, ডিম বা ভাত" : "Handmade roti with dal/egg or rice"}</option>
                <option value="light_tea_biscuit">{bn ? "চা ও বিস্কুট বা বেকারির খাবার" : "Light tea and biscuits / bakery"}</option>
                <option value="protein_egg">{bn ? "ডিম বা প্রোটিনসমৃদ্ধ সকালের খাবার" : "Egg / protein-centered breakfast"}</option>
                <option value="skipped">{bn ? "প্রায়ই বাদ যায় বা সরাসরি দুপুরের খাবার" : "Frequently skipped / eats directly at lunch"}</option>
                <option value="variable">{bn ? "অনিয়মিত সময়" : "Irregular / Variable timing"}</option>
              </select>
            </div>

            {/* Dinner Timing */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'রাতের খাবারের স্বাভাবিক সময়' : 'Dinner Timing'}
              </label>
              <select
                value={ffqHabits.dinner_timing}
                onChange={(e) => setFFQHabits({ ...ffqHabits, dinner_timing: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border bg-background text-foreground focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="before_8_pm">{bn ? "রাত ৮টার আগে" : "Early: Before 8:00 PM (Optimal)"}</option>
                <option value="8_to_9_pm">{bn ? "রাত ৮টা থেকে ৯টা" : "Standard: 8:00 - 9:00 PM"}</option>
                <option value="9_to_10_pm">{bn ? "রাত ৯টা থেকে ১০টা" : "Late: 9:00 - 10:00 PM"}</option>
                <option value="after_10_pm">{bn ? "রাত ১০টার পর" : "Very Late: After 10:00 PM"}</option>
              </select>
            </div>

            {/* Primary Cooking Oil */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'বাসায় রান্নার প্রধান তেল' : 'Primary Household Cooking Oil'}
              </label>
              <select
                value={ffqHabits.cooking_oil_primary}
                onChange={(e) => setFFQHabits({ ...ffqHabits, cooking_oil_primary: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border bg-background text-foreground focus:ring-1 focus:ring-primary outline-none"
              >
                <option value="mustard_oil">{bn ? "সরিষার তেল" : "Pure Mustard Oil (Ghani Shorisha)"}</option>
                <option value="soybean_oil">{bn ? "পরিশোধিত সয়াবিন তেল" : "Refined Commercial Soybean Oil"}</option>
                <option value="palm_oil">{bn ? "পাম তেল" : "Palm Oil / Super Palm"}</option>
                <option value="rice_bran">{bn ? "চালের কুঁড়ার তেল" : "Rice Bran Oil"}</option>
                <option value="desi_ghee">{bn ? "গরুর ঘি" : "Desi Cow Ghee (Pure)"}</option>
                <option value="sunflower_olive">{bn ? "জলপাই বা সূর্যমুখীর তেল" : "Olive Oil / Sunflower Oil"}</option>
              </select>
            </div>

            {/* Raw Salt at Table */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'খাবার টেবিলে বাড়তি কাঁচা লবণ খান?' : 'Added Raw Salt at Table?'}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'never', label_en: 'Never', label_bn: 'কখনোই না' },
                  { id: 'sometimes', label_en: 'Sometimes', label_bn: 'মাঝে মাঝে' },
                  { id: 'always', label_en: 'Always', label_bn: 'সবসময়' },
                ].map(s => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFFQHabits({ ...ffqHabits, raw_salt_added_at_table: s.id as any })}
                    className={`py-2 px-2 text-xs font-semibold rounded-xl border text-center transition-all ${
                      ffqHabits.raw_salt_added_at_table === s.id
                        ? 'border-primary bg-primary text-primary-foreground font-bold shadow-sm'
                        : 'border-border bg-card text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {bn ? s.label_bn : s.label_en}
                  </button>
                ))}
              </div>
            </div>

            {/* Is representative week? */}
            <div>
              <label className="text-[11px] font-semibold text-muted-foreground block mb-1">
                {bn ? 'গত ৭ দিন কি স্বাভাবিক খাদ্যভ্যাস ছিল?' : 'Were the past 7 days typical/representative?'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFFQHabits({ ...ffqHabits, is_past_week_representative: true })}
                  className={`py-2 px-3 text-xs font-semibold rounded-xl border text-center transition-all ${
                    ffqHabits.is_past_week_representative
                      ? 'border-primary bg-primary text-primary-foreground font-bold shadow-sm'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {bn ? 'হ্যাঁ (স্বাভাবিক)' : 'Yes, Typical'}
                </button>
                <button
                  type="button"
                  onClick={() => setFFQHabits({ ...ffqHabits, is_past_week_representative: false })}
                  className={`py-2 px-3 text-xs font-semibold rounded-xl border text-center transition-all ${
                    !ffqHabits.is_past_week_representative
                      ? 'border-amber-500 bg-amber-500 text-white font-bold shadow-sm'
                      : 'border-border bg-card text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {bn ? 'না (ব্যতিক্রমী/দাওয়াত/অসুস্থ)' : 'No (Illness/Event)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Controls */}
      <div className="flex items-center justify-between pt-4 border-t">
        <button
          type="button"
          onClick={() => setCurrentStep('step_functional')}
          className="px-4 py-2 border rounded-xl text-xs font-semibold text-muted-foreground hover:bg-muted transition-all flex items-center gap-1.5"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>{bn ? 'পূর্ববর্তী: ফাংশনাল ডোমেন' : 'Previous: Functional Domains'}</span>
        </button>

        <button
          type="button"
          onClick={() => setCurrentStep('step_ayurveda')}
          className="px-5 py-2.5 bg-primary text-primary-foreground rounded-xl text-xs font-bold shadow-sm hover:opacity-90 transition-all flex items-center gap-1.5"
        >
          <span>{bn ? 'পরবর্তী: আয়ুর্বেদিক প্রকৃতি ও অগ্নি' : 'Next: Ayurvedic Assessment'}</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
