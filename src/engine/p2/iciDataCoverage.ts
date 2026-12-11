/** ICI-01 internal source inventory. Recorded ≠ verified, sufficient, or causally linked.
 * Does not count defaults as complete assessment and does not modify clinical rules. */
export type DomainCoverage={id:string;domain:string;sources:string[];status:'source_present_needs_review'|'not_located'};
type Obj=Record<string,unknown>;
function obj(v:unknown):Obj{return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};}
function present(v:unknown):boolean{
 if(v===undefined||v===null)return false;
 if(typeof v==='number')return Number.isFinite(v);
 if(typeof v==='boolean')return true;
 if(typeof v==='string')return !!v.trim()&&!/^(unknown|unassessed|not_assessed|not_tested|not_sure|unentered|declined|pending)$/i.test(v.trim());
 if(Array.isArray(v))return v.some(present);
 return Object.values(obj(v)).some(present);
}
function labSourceRecorded(v:unknown):boolean{
 return Object.entries(obj(v)).some(([k,x])=>{
  if(k==='lab_flags')return false;
  if(typeof x==='number')return Number.isFinite(x);
  const e=obj(x);return ['previously_tested','pending_result','invalid','declined_unavailable','superseded'].includes(String(e.status));
 });
}
function get(v:unknown,path:string):unknown{return path.split('.').reduce<unknown>((a,k)=>obj(a)[k],v);}
const domains:ReadonlyArray<readonly [string,string,readonly string[],readonly string[],readonly string[]]>=[
 ['IL-01','Laboratory',['labs'],['labs.entries'],[]],
 ['IL-02','Symptoms',['gut_profile.bloating','gut_profile.bristol_stool_score'],[],['chronic_fatigue_pattern','bloating_frequency','muscle_weakness','hair_loss']],
 ['IL-03','Clinical history',['confirmed_conditions','selected_conditions','custom_clinical_notes'],[],['gi_red_flags_blood','unintentional_weight_loss']],
 ['IL-04','Clinical timeline',[],[],['symptom_onset','symptom_duration','illness_onset','medication_start_date','ici_atm_events']],
 ['IL-05','Dietary intake',[],['dietary_frequency.items'],['daily_protein_food_frequency','low_protein_intake','low_vegetable_intake']],
 ['IL-06','Food tolerance',['confirmed_allergies'],[],['food_tolerance','loose_stool_post_dairy','r19_gi_restriction_supervised','r19_gi_reintroduction_review']],
 ['IL-07','Gastrointestinal',['gut_profile.bristol_stool_score','gut_profile.acid_reflux_hypoacidity','gut_profile.bloating'],[],['q_gi_stool_form','q_gi_bristol_type']],
 ['IL-08','Microbiome',[],[],['recent_antibiotic','microbiome_test','q_gi_antibiotic_history']],
 ['IL-09','Anthropometry',['height_cm','weight_kg','waist_cm'],['anthropometrics'],['unintentional_weight_loss']],
 ['IL-10','Body composition',['body_composition'],['anthropometrics.body_composition'],['muscle_mass','fat_mass','visceral_fat','body_composition']],
 ['IL-11','Physical signs',[],[],['hair_loss','muscle_weakness','edema','nail_changes','tongue_changes']],
 ['IL-12','Medication',['medication_records','active_medications','medication_reconciliation.verified_no_medications'],['medication_reconciliation'],['daily_ppi_antacid_dependence']],
 ['IL-13','Supplement',['supplement_records','supplements'],[],['supplement_use','r19_maternal_team_review']],
 ['IL-14','Sleep',['sleep_hours','gut_profile.sleep_quality_score'],[],['sleep_quality','sleep_duration','bedtime']],
 ['IL-15','Stress',[],[],['stress_level','emotional_eating','psychological_stress']],
 ['IL-16','Physical activity',['activity_level'],[],['exercise_frequency','occupation','r19_sports_context','r19_sports_training_pattern']],
 ['IL-17','Circadian rhythm',['shift_worker'],[],['irregular_meal_timing','meal_skipping','r20_routine']],
 ['IL-18','Hormonal context',['menstrual_cycle_profile','trimester','labs.tsh','labs.ft3','labs.ft4'],['population_data.pregnancy'],['menstrual_irregularity','r19_reproductive_planning']],
 ['IL-19','Family history',['family_history'],[],['family_history','family_history_thalassemia']],
 ['IL-20','Environmental exposure',[],[],['alcohol_use','smoking','occupational_exposure']],
 ['IL-21','Physiological stage',['age','population_group'],['population_data'],[]],
 ['IL-22','Ayurveda',['ayurvedic_context','gut_profile.digestive_fire_agni'],['ayurveda'],['q_ayur_agni']],
 ['IL-23','Socioeconomic context',[],[],['r20_food_access_worry','r20_food_access_reduced','r20_primary_barrier','r20_kitchen','r20_prep_time']],
 ['IL-24','Personal preferences',['dietary_preferences'],[],['r20_patient_priority','food_preferences','religious_food_restrictions']],
 ['IL-25','Previous intervention response',['previous_intervention_response'],[],['previous_intervention_response','prior_diet_response','prior_supplement_response']],
];
export function inventoryClinicalSources(patient:unknown,assessment:unknown,answers:unknown):DomainCoverage[]{
 return domains.map(([id,domain,p,a,q])=>{const sources:string[]=[];
 for(const k of p)if((id==='IL-01'&&k==='labs')?labSourceRecorded(get(patient,k)):present(get(patient,k)))sources.push('patient.'+k);
 for(const k of a)if((id==='IL-01'&&k==='labs.entries')?labSourceRecorded(get(assessment,k)):present(get(assessment,k)))sources.push('assessment.'+k);
 const fn04DomainQuestions:Record<string,string[]>={"IL-02": ["fn04_low_appetite", "fn04_early_satiety", "fn04_exercise_intolerance"], "IL-03": ["fn04_gi_surgery"], "IL-05": ["fn04_food_avoidance"], "IL-06": ["fn04_food_avoidance"], "IL-07": ["fn04_fatty_stool"], "IL-10": ["fn04_muscle_loss"], "IL-11": ["fn04_edema"], "IL-12": ["fn04_medication_change"], "IL-13": ["fn04_supplement_adverse"], "IL-17": ["fn04_shift_work"], "IL-18": ["fn04_reproductive_context"], "IL-19": ["fn04_family_metabolic"], "IL-20": ["fn04_alcohol", "fn04_smoking"], "IL-22": ["fn04_ayurveda_preference"], "IL-23": ["fn04_food_access", "fn04_cooking_access"], "IL-24": ["fn04_food_preference"], "IL-25": ["fn04_diet_adverse", "fn04_supplement_adverse"]};
 for(const k of [...q,'ici_context_'+id])if(present(get(answers,k)))sources.push('answers.'+k);
 for(const k of fn04DomainQuestions[id]||[]){const v=get(answers,k);if(v===true||v===false||v==='yes'||v==='no')sources.push('answers.'+k);}
 return {id,domain,sources,status:sources.length?'source_present_needs_review':'not_located'};
 });
}
