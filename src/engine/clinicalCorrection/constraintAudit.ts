/** Clinical correction: independent arithmetic/provenance checks only. No invented thresholds. */
export type BoundResult = 'compliant' | 'violated' | 'review_required';
export interface Subtotal {
  known_total: number;
  unit: string;
  is_incomplete: boolean;
  estimated_food_ids?: readonly string[];
  missing_food_ids?: readonly string[];
  total_foods_count?: number;
}
export interface Bound { limit: number; unit: string }
export function validNonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function normalizeUnit(s: string): string {
  return s.trim().replace(/\s*\/\s*day$/i, '').replace(/μg|µg/g, 'mcg').replace(/^ug$/i, 'mcg');
}
/** Only same units and unambiguous mass conversions. IU, RAE and DFE are not interchangeable. */
export function convertKnownUnit(value: number, from: string, to: string): number | null {
  if (!validNonnegative(value) || !from || !to) return null;
  const a = normalizeUnit(from), b = normalizeUnit(to);
  if (a === b) return value;
  const scale: Record<string, number> = {g: 1, mg: 0.001, mcg: 0.000001};
  if (Object.prototype.hasOwnProperty.call(scale,a) && Object.prototype.hasOwnProperty.call(scale,b)) {
    const result = value * scale[a] / scale[b];
    return Number.isFinite(result) ? result : null;
  }
  return null;
}
export function checkBound(args: {subtotal?: Subtotal; bound: Bound; direction: 'min' | 'max'; extraExposure?: number; extraUncertain?: boolean}): {status: BoundResult; actual: number | null} {
  const {subtotal, bound, direction, extraExposure = 0, extraUncertain = false} = args;
  if (!subtotal || !validNonnegative(bound.limit) || !validNonnegative(extraExposure)) return {status:'review_required',actual:null};
  const value = convertKnownUnit(subtotal.known_total, subtotal.unit, bound.unit);
  if (value === null) return {status:'review_required',actual:null};
  const actual = value + extraExposure;
  if (!Number.isFinite(actual)) return {status:'review_required',actual:null};
  const estimated = Boolean(subtotal.estimated_food_ids?.length);
  const incomplete = subtotal.is_incomplete || Boolean(subtotal.missing_food_ids?.length) || subtotal.total_foods_count === 0;
  // With nonnegative measured quantities, a known dietary subtotal alone over a maximum is a definite violation.
  if (direction === 'max' && value > bound.limit && !estimated) return {status:'violated',actual:value};
  if (estimated || incomplete || extraUncertain) return {status:'review_required',actual};
  return {status: (direction === 'max' ? actual > bound.limit : actual < bound.limit) ? 'violated' : 'compliant',actual};
}
export interface RecipeShape {
  recipe_id?: string;
  version?: string | number;
  recipe_servings_base?: number;
  prescribed_servings?: number;
  ingredients_snapshot?: readonly {food_id: string; raw_weight_g: number}[];
}
export function validRecipeBasis(ref: RecipeShape | null | undefined): boolean {
  return Boolean(ref?.recipe_id && ref.version && validNonnegative(ref.recipe_servings_base) && ref.recipe_servings_base > 0 && validNonnegative(ref.prescribed_servings) && ref.prescribed_servings > 0 && Array.isArray(ref.ingredients_snapshot) && ref.ingredients_snapshot.length > 0 && ref.ingredients_snapshot.every(i=>i && typeof i.food_id === 'string' && i.food_id.trim() && validNonnegative(i.raw_weight_g)) && ref.ingredients_snapshot.some(i=>i.raw_weight_g > 0));
}
/** All required meal slots must exist. A duplicate slot cannot hide a missing/over-limit meal. */
export function mealSlotProblems(slots: readonly string[], constrainedSlots: readonly string[], requiredSlots: readonly string[] = constrainedSlots): string[] {
  const counts = new Map<string, number>();
  for (const slot of slots) counts.set(slot,(counts.get(slot)||0)+1);
  return [...new Set([...constrainedSlots,...requiredSlots])].flatMap(slot => !counts.has(slot) ? (requiredSlots.includes(slot) ? [`missing_meal:${slot}`] : []) : counts.get(slot)! > 1 ? [`duplicate_meal:${slot}`] : []);
}
