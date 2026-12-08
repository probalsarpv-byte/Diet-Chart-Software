/** Imported values are not automatically measured. Keep exact definitions distinct. */
export function validEdibleFactor(v:unknown):v is number{return typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=1;}
export function validYield(v:unknown):v is number{return typeof v==='number'&&Number.isFinite(v)&&v>0;}
export function needsFoodCuration(status:unknown):boolean{return status==='unreviewed_import'||status==='flagged_for_review';}
export function importedValueIsUnverified(status:unknown):boolean{return !['measured_numeric','measured_zero','documented_absence'].includes(String(status));}
