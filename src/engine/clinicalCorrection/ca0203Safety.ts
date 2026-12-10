/** CA02/03: strict arithmetic and reconciliation. No new therapeutic thresholds. */
export function finiteQuantity(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}
const unit = (v: string | undefined) => (v || '').trim().toLowerCase().replace(/[µμ]g/g,'mcg').replace(/^ug$/,'mcg');
export function strictDoseConversion(value: number, from: string | undefined, to: string | undefined, nutrientId?: string): number | null {
  if (!finiteQuantity(value)) return null;
  const a=unit(from), b=unit(to);
  if (!a || !b) return null;
  if (a===b) return value;
  const mass: Record<string,number>={g:1000,mg:1,mcg:0.001};
  let result: number;
  if (Object.prototype.hasOwnProperty.call(mass,a) && Object.prototype.hasOwnProperty.call(mass,b)) result=value*mass[a]/mass[b];
  else if (nutrientId==='vitamin_d3' || nutrientId==='vitamin_d') {
    if (a==='iu' && b==='mcg') result=value/40;
    else if (a==='mcg' && b==='iu') result=value*40;
    else return null;
  } else return null;
  return finiteQuantity(result)?result:null;
}
/** Only compare like-for-like fluid ceilings. Null/undefined mean absent, not zero. */
export function reconcileFluidCeilings(values: readonly unknown[], restrictionActive=false): {active:boolean; limit:number|null; invalid:boolean; conflict:boolean} {
  const present=values.filter(v=>v!==undefined&&v!==null);
  const valid=present.filter((v):v is number=>finiteQuantity(v)&&v>0);
  const active=restrictionActive||present.length>0;
  return {active,limit:valid.length?Math.min(...valid):null,invalid:present.length!==valid.length||(active&&valid.length===0),conflict:new Set(valid).size>1};
}
/** Supplement names/ingredient IDs indicate a need for review, not a proven interaction or dose. */
export function warfarinReviewCandidate(tokens: readonly (string|undefined|null)[]): boolean {
  return tokens.some(t=>{const s=(t||'').toLowerCase().replace(/[_-]/g,' ');return /\b(?:vitamin\s*k\s*[12]?|phytonadione|phytomenadione|phylloquinone|menaquinone|mk\s*[47]|ginkgo|garlic|turmeric|curcumin|fish oil|omega\s*3|ginseng)\b/.test(s);});
}
/** Arithmetic only. A missing/invalid portion cannot contribute a verified subtotal. */
export function portionContribution(per100: unknown, grams: unknown): number | null {
  if (!finiteQuantity(per100)||!finiteQuantity(grams)) return null;
  const v=per100*(grams/100);return finiteQuantity(v)?v:null;
}
