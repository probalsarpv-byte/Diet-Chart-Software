/** Read-back verified staged writes. This is not a cross-tab database transaction. */
export interface VerifiedStorage {
  getItem<T=any>(key:string):T|null;
  setItem<T=any>(key:string,value:T):boolean;
  removeItem?(key:string):void;
}
const clone = <T>(v:T):T => v == null ? v : JSON.parse(JSON.stringify(v));
export const sameStored = (a:unknown,b:unknown):boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const quarantined = new Set<string>();
export const recoveryRequired = (key:string):boolean => quarantined.has(key);
export const markRecoveryRequired = (key:string):void => { quarantined.add(key); };
export const clearRecoveryRequired = (key:string):void => { quarantined.delete(key); };
export function restoreVerified(storage:VerifiedStorage,key:string,previous:unknown):boolean {
  try {
    if (previous == null) { if (!storage.removeItem) return storage.getItem(key)==null; storage.removeItem(key); }
    else storage.setItem(key,clone(previous));
    return sameStored(storage.getItem(key),previous);
  } catch { return false; }
}
export function verifiedWrite<T>(storage:VerifiedStorage,key:string,next:T):{ok:boolean;rollbackVerified:boolean} {
  const previous=clone(storage.getItem(key));
  try { if(storage.setItem(key,clone(next)) && sameStored(storage.getItem(key),next)) return {ok:true,rollbackVerified:true}; } catch { /* restore below */ }
  const rollbackVerified=restoreVerified(storage,key,previous);
  if(!rollbackVerified) markRecoveryRequired(key);
  return {ok:false,rollbackVerified};
}
export function stageStorage(storage:VerifiedStorage) {
  const before=new Map<string,unknown>(), staged=new Map<string,unknown>();
  const remember=(k:string)=>{if(!before.has(k))before.set(k,clone(storage.getItem(k)));};
  const overlay:VerifiedStorage={
    getItem<T=any>(k:string):T|null{return clone((staged.has(k)?staged.get(k):storage.getItem(k))??null) as T|null;},
    setItem<T=any>(k:string,v:T):boolean{remember(k);staged.set(k,clone(v));return true;},
    removeItem(k:string){remember(k);staged.set(k,null);}
  };
  return {storage:overlay,commit():{ok:boolean;rollbackVerified:boolean;error?:string}{
    for(const [k,v] of before)if(!sameStored(storage.getItem(k),v))return {ok:false,rollbackVerified:true,error:'Concurrent storage change; staged transaction discarded.'};
    const attempted:string[]=[];
    try {
      for(const [k,v] of staged){
        attempted.push(k);
        if(v==null){if(!storage.removeItem)throw Error('Storage cannot remove key');storage.removeItem(k);}
        else if(!storage.setItem(k,clone(v)))throw Error('Storage write failed');
        if(!sameStored(storage.getItem(k),v))throw Error('Storage read-back mismatch');
      }
      return {ok:true,rollbackVerified:true};
    }catch(e){let ok=true;for(const k of attempted.reverse())if(!restoreVerified(storage,k,before.get(k))){ok=false;markRecoveryRequired(k);}
      return {ok:false,rollbackVerified:ok,error:`${String(e)}; ${ok?'previous values restored and verified':'ROLLBACK FAILED; recovery required'}`};}
  }};
}
