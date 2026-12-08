/** Source-specific composition aggregation. No clinical targets or absorption estimates. */
export interface AdvancedProfile { central_source_code?:string;top_level?:Record<string,number>;annex?:Record<string,number> }
export interface ComponentDefinition {unit:string;basis:string}
export interface ComponentRegistry {annex?:Record<string,ComponentDefinition>}
export interface SourcePortion {food_id:string;central_source_code?:string;edible_g:number}
export const ADVANCED_COMPONENTS = {
  leucine:{tag:'LEU',unit:'mg'},lysine:{tag:'LYS',unit:'mg'},tryptophan:{tag:'TRP',unit:'mg'},
  epa:{tag:'F20D5CN3',unit:'g'},dha:{tag:'F22D6CN3',unit:'g'},ala_omega3:{tag:'F18D3CN3',unit:'g'},
  oxalate:{tag:'OXALAC',unit:'mg'},phytate:{tag:'PHYTAC',unit:'mg'},cholesterol:{tag:'CHOL',unit:'mg'},total_sugars:{tag:'SUGAR',unit:'g'}
} as const;
export type AdvancedId=keyof typeof ADVANCED_COMPONENTS;
export function advancedMeasurement(food:Pick<SourcePortion,'food_id'|'central_source_code'>,id:AdvancedId,profiles:Record<string,AdvancedProfile>,registry:ComponentRegistry):{value:number|null;unit:string}{
  const spec=ADVANCED_COMPONENTS[id],p=profiles[food.food_id],d=registry.annex?.[spec.tag];
  const n=p?.annex?.[spec.tag];
  // Do not join across unrelated food identities or differing source definitions.
  if(!p||!food.central_source_code||p.central_source_code!==food.central_source_code||d?.unit!==spec.unit||d.basis!=='per 100 g edible portion'||typeof n!=='number'||!Number.isFinite(n)||n<0)return {value:null,unit:spec.unit};
  return {value:n,unit:spec.unit};
}
export function aggregateAdvanced(portions:readonly SourcePortion[],id:AdvancedId,profiles:Record<string,AdvancedProfile>,registry:ComponentRegistry){
  let known=0;const missing:string[]=[];
  for(const p of portions){if(!Number.isFinite(p.edible_g)||p.edible_g<0){missing.push(p.food_id);continue;}if(p.edible_g===0)continue;
    const m=advancedMeasurement(p,id,profiles,registry);if(m.value===null){missing.push(p.food_id);continue;}known+=m.value*p.edible_g/100;}
  return {known_total:known,unit:ADVANCED_COMPONENTS[id].unit,missing_food_ids:[...new Set(missing)],is_incomplete:missing.length>0,quality:'published_unverified' as const};
}
