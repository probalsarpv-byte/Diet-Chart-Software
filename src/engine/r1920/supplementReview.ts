/** R19/U45-U46: read-only review over the existing R7 exposure result.
 * No numerical limits defined here. Never discontinue or prescribe a product. */
import type { Labels } from './adaptiveIntelligence';
export interface ReviewProduct {
 id:string; generic_nutrient:string; brand_name?:string; chemical_form?:string;
 brand_verification_status?:string; brand_verification_metadata?:{
  product_identity_verified?:boolean; formulation_verified?:boolean; regulatory_status?:string;
  retail_availability_status?:string; verification_source?:string; verification_date?:string; manufacturer?:string;
 };
 ingredients?:readonly {nutrient_id:string;is_elemental_known?:boolean;elemental_amount_per_unit?:number;amount_unit?:string;chemical_form?:string;is_standardized?:boolean}[];
 elemental_dose_numeric?:number; elemental_dose_unit?:string; is_dose_unknown?:boolean;
 is_frequency_unknown?:boolean; is_timing_unknown?:boolean; duration_weeks?:number;
 indication_en?:string; indication_bn?:string; approval_status?:string; is_current_baseline_intake?:boolean;
 evidence_category?:string; clinician_rationale?:string;
}
export interface ExposureBucket {
 nutrient_id:string; nutrient_name:string; unit:string; current_approved_daily:number;
 proposed_candidate_daily:number; fortified_diet_daily:number; combined_daily:number;
 exceeds_ul:boolean; exceeds_single_dose_threshold:boolean; is_incomplete_exposure:boolean;
 contributing_items:readonly {item_id:string; label:string; daily_contribution:number;is_incomplete:boolean}[];
}
export interface ExposureResult {exposures_by_nutrient:Record<string,ExposureBucket>;physical_duplicates:readonly {item_ids:readonly string[];label:string}[];incomplete_items:readonly string[];safety_blocks:readonly string[];safety_reviews:readonly string[];}
export interface ReviewIssue {id:string;kind:'review'|'safety_review';label:Labels;productIds:string[];}
export interface ProductReview {product:ReviewProduct;quality:'documented_metadata'|'needs_verification';issues:ReviewIssue[];}
export interface SupplementReview {products:ProductReview[];issues:ReviewIssue[];exposures:ExposureBucket[];excludedCount:number;}
const issue=(id:string,en:string,bn:string,productIds:string[],kind:ReviewIssue['kind']='review'):ReviewIssue=>({id,kind,label:{en,bn},productIds});
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
export function reviewSupplements(items:readonly ReviewProduct[],exposure:ExposureResult):SupplementReview{
 const active=items.filter(p=>p.approval_status!=='rejected'&&p.approval_status!=='discontinued');
 const activeIds=new Set(active.map(p=>p.id));const issues:ReviewIssue[]=[];
 const products=active.map(product=>{
  const p=product; const flags:ReviewIssue[]=[];const add=(id:string,en:string,bn:string,kind:ReviewIssue['kind']='review')=>flags.push(issue(`${p.id}:${id}`,en,bn,[p.id],kind));
  if(!p.indication_en?.trim()&&!p.indication_bn?.trim())add('indication','Clarify current clinical indication with the treating team.','বর্তমান ক্লিনিক্যাল প্রয়োজন চিকিৎসা দলের সঙ্গে যাচাই করুন।');
  if(!finite(p.duration_weeks)||p.duration_weeks<=0)add('duration','Review intended duration and monitoring date.','ব্যবহারের মেয়াদ ও মনিটরিংয়ের সময় যাচাই করুন।');
  if(p.is_frequency_unknown||p.is_timing_unknown)add('schedule','Reconcile frequency and timing; do not change the prescribed schedule here.','মাত্রার ফ্রিকোয়েন্সি ও সময় যাচাই করুন; এখানে পরিবর্তন করবেন না।');
  const ingredients=p.ingredients||[];
  const doseKnown=ingredients.length>0?ingredients.every(i=>i.is_elemental_known===true&&finite(i.elemental_amount_per_unit)&&Boolean(i.amount_unit)):finite(p.elemental_dose_numeric)&&Boolean(p.elemental_dose_unit);
  if(!doseKnown||p.is_dose_unknown||exposure.incomplete_items.includes(p.id))add('dose','Verify elemental amount, unit, chemical form and administered quantity; compound mass is not elemental dose.','এলিমেন্টাল পরিমাণ, একক, রাসায়নিক রূপ ও ব্যবহৃত পরিমাণ যাচাই করুন।','safety_review');
  const m=p.brand_verification_metadata;
  const documented=Boolean(m?.product_identity_verified&&m.formulation_verified&&m.verification_source?.trim()&&m.verification_date?.trim()&&Number.isFinite(Date.parse(m.verification_date))&&Date.parse(m.verification_date)<=Date.now());
  if(!documented)add('identity','Verify product identity, ingredient label, strength and source/date. No brand endorsement.','পণ্যের পরিচয়, উপাদান, শক্তি, উৎস ও তারিখ যাচাই করুন।');
  if(!m?.regulatory_status||m.regulatory_status==='unverified'||m.regulatory_status==='imported_unregistered')add('regulatory','Check applicable regulatory status; registration alone is not proof of efficacy.','প্রযোজ্য নিয়ন্ত্রক অবস্থা যাচাই করুন; নিবন্ধন কার্যকারিতার প্রমাণ নয়।');
  if(m?.retail_availability_status!=='verified_available')add('availability','Confirm actual availability and cost if the product remains indicated.','প্রয়োজন থাকলে প্রকৃত প্রাপ্যতা ও খরচ যাচাই করুন।');
  issues.push(...flags);return {product:p,quality:documented?'documented_metadata' as const:'needs_verification' as const,issues:flags};
 });
 const exposures=Object.values(exposure.exposures_by_nutrient||{});
 for(const b of exposures){
  const ids=[...new Set(b.contributing_items.map(i=>i.item_id).filter(id=>activeIds.has(id)))];
  if(ids.length>1)issues.push(issue(`overlap:${b.nutrient_id}`,`${b.nutrient_name}: multiple contributing products; review actual versus proposed exposure and necessity.`,`${b.nutrient_name}: একাধিক পণ্যে রয়েছে; বর্তমান ও প্রস্তাবিত গ্রহণ এবং প্রয়োজন যাচাই করুন।`,ids));
  if(b.exceeds_ul||b.exceeds_single_dose_threshold)issues.push(issue(`limit:${b.nutrient_id}`,`${b.nutrient_name}: existing R7 exposure limit flag; prescriber review required.`,`${b.nutrient_name}: R7 সীমার সতর্কতা; প্রেসক্রাইবারের পর্যালোচনা প্রয়োজন।`,ids,'safety_review'));
  if(b.is_incomplete_exposure)issues.push(issue(`incomplete:${b.nutrient_id}`,`${b.nutrient_name}: exposure incomplete; do not infer safety from known subtotal.`,`${b.nutrient_name}: মোট গ্রহণ অসম্পূর্ণ; জানা যোগফল দিয়ে নিরাপত্তা নিশ্চিত নয়।`,ids,'safety_review'));
 }
 for(const [i,d] of exposure.physical_duplicates.entries()){
  const ids=d.item_ids.filter(id=>activeIds.has(id));if(ids.length>1)issues.push(issue(`physical:${i}`,`Possible duplicate physical product: ${d.label}. Reconcile before further use.`,`একই পণ্য একাধিকবার থাকতে পারে: ${d.label}। যাচাই করুন।`,ids,'safety_review'));
 }
 return {products,issues,exposures,excludedCount:items.length-active.length};
}
