import { resolveIdentity } from './identity';
import { SUBJECT } from '@/data/curriculum';
import { idb } from './db/idb';
import { getEvents, importEvents, initEvents, type StudyEvent } from './db/events';

type State = { storage: Record<string,string>; events: StudyEvent[] };
type Access = { token:string; cipher:CryptoKey };
const accessId='sync-access-'+SUBJECT, baseId='sync-base-'+SUBJECT;
const allowed=/^(?:afm-classroom-|tba\.(?:aiMarker|diagnostic|debrief|drills|memorylab|mock|streak\.longest)|tba_(?:listen_|answer_plan|attempts|cards_|cbe_|debrief|drills|exam_|feyn_|library_|notesRead|palace_|points|practice_|scratch_|selfmark_|sh_progress|sr_|theoryRead|timer_pivots|warroom_|weakAreas|weekly_goal))/;
const empty=():State=>({storage:{},events:[]});
const json=JSON.stringify;
const same=(a:unknown,b:unknown)=>json(a)===json(b);
const parse=(s?:string)=>{try{return JSON.parse(s!)}catch{return s}};
const eventId=(e:StudyEvent)=>json([e.ts,e.type,e.ref,e.value,e.minutes]);
// Only sync the active workspace. The local display name and guest handle stay here.
function workspaceKey(k:string, outbound:boolean) {
 const match=/^tba_(cbe|exam|selfmark)_/.exec(k);
 if(!match||k.endsWith('_flagged'))return k;
 if(k==='tba_cbe_users')return '';
 const guest=encodeURIComponent(resolveIdentity(localStorage.getItem('tba_fanName')||'').storageKey);
 const prefix=match[0],from=prefix+(outbound?guest:'@me')+'_';
 return k.startsWith(from)?prefix+(outbound?'@me':guest)+'_'+k.slice(from.length):'';
}
function capture():State {
 const storage:Record<string,string>={};
 for(const k of Object.keys(localStorage).sort())if(allowed.test(k)){
   const name=workspaceKey(k,true);
   if(name)storage[name]=localStorage.getItem(k)!;
 }
 return {storage,events:getEvents().map(({id,...e})=>e)};
}

// Compare with this browser's last successful sync. Keep independent edits on both sides.
function combine(base:any,local:any,remote:any,path:string):any {
 if(same(local,remote)||same(remote,base))return local;
 if((path.endsWith('.recall')||path.endsWith('.response'))&&local===''&&base===undefined)return remote;
 if(same(local,base))return remote;
 if(local===undefined)return remote;
 if(remote===undefined)return local;
 if(Array.isArray(local)&&Array.isArray(remote)){
   const all=[...local,...remote];
   if(all.every(x=>x&&typeof x==='object'&&typeof x.id==='string')){
     const map=(a:any[])=>Object.fromEntries(a.map(x=>[x.id,x]));
     return Object.values(combine(map(base||[]),map(local),map(remote),path));
   }
   if(/attempts$|notesRead|theoryRead|weakAreas|cbe_users/.test(path)){
     const union=[...new Map(all.map(x=>[json(x),x])).values()];
     return path.endsWith('attempts')?union.sort((a,b)=>a.at-b.at):union;
   }
   return local;
 }
 if(local && remote && typeof local==='object'&&typeof remote==='object'&&!Array.isArray(local)&&!Array.isArray(remote)){
   if('front' in local && (local.fsrs || remote.fsrs))return (local.fsrs?.lastReviewedAt||0)>(remote.fsrs?.lastReviewedAt||0)?local:remote;
   if('updatedAt' in local&&'updatedAt' in remote&&('sheet' in local || 'reviewDue' in local))return local.updatedAt>=remote.updatedAt?local:remote;
   if(path.endsWith('.fsrs'))return (remote.lastReviewedAt||0)>(local.lastReviewedAt||0)?remote:local;
   return Object.fromEntries([...new Set([...Object.keys(local),...Object.keys(remote)])].map(k=>[k,combine(base?.[k],local[k],remote[k],path+'.'+k)]));
 }
 if(path==='tba_points'||path==='tba_drills')return typeof base==='number'?Math.max(local,remote,local+remote-base):Math.max(local,remote);
 return local;
}
export function reconcile(base:State,local:State,remote:State):State {
 const out=empty();
 for(const k of [...new Set([...Object.keys(local.storage),...Object.keys(remote.storage)])].sort()){
   if(!allowed.test(k))continue;
   const a=local.storage[k], b=remote.storage[k], prev=base.storage[k];
   // A missing record can be a cleared browser. Never delete another device's work.
   if(a===undefined||b===undefined||a===b||a===prev||b===prev)out.storage[k]=a===undefined?b:b===undefined?a:a===prev?b:a;
   else {
     const value=combine(parse(prev),parse(a),parse(b),k);
     out.storage[k]=typeof value==='string'?value:json(value);
   }
 }
 out.events=[...new Map([...remote.events,...local.events].map(e=>[eventId(e),e])).values()].sort((a,b)=>a.ts-b.ts);
 return out;
}

async function seal(state:State,cipher:CryptoKey){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const stream=new Blob([json(state)]).stream().pipeThrough(new CompressionStream('gzip'));
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},cipher,await new Response(stream).arrayBuffer());
 const raw=new Uint8Array(12+bytes.byteLength);raw.set(iv);raw.set(new Uint8Array(bytes),12);
 let s='';for(let i=0;i<raw.length;i+=16384)s+=String.fromCharCode(...raw.subarray(i,i+16384));
 return btoa(s);
}
async function open(data:string,cipher:CryptoKey):Promise<State>{
 const raw=Uint8Array.from(atob(data),v=>v.charCodeAt(0));
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12)},cipher,raw.slice(12));
 return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
async function request(auth:Access,body:object){
 const res=await fetch('https://apm-masterclass.vercel.app/api/progress',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
 headers:{Authorization:'Bearer '+auth.token,'Content-Type':'application/json'},body:json({subject:SUBJECT,...body}),signal:AbortSignal.timeout(30000)});
 if(!res.ok)throw Error(String(res.status));
 return res.json();
}
let auth:Access|undefined, busy=false, last='', checked=0, retryAfter=0;
let status={active:false,message:'Sync is off',refresh:false,busy:false};
const listeners=new Set<()=>void>();
export const watch=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}};
export const snapshot=()=>status;
function report(message:string,refresh=status.refresh){
 status={message,active:!!auth,refresh,busy}; listeners.forEach(fn=>fn());
}
async function exchange(a:Access){
 await initEvents();
 const base=(await idb.get<{state:State}>('meta',baseId))?.state||empty();
 for(let n=0;n<4;n++){
   const {version,data}=await request(a,{action:'read'});
   const remote:State=data?await open(data,a.cipher):empty();
   const before=capture(), merged=reconcile(base,before,remote);
   if(!same(merged,remote)){
     const payload=await seal(merged,a.cipher);
     if(payload.length>3900000)throw Error('size');
     try{await request(a,{action:'write',version,data:payload})}
     catch(e){if((e as Error).message==='409')continue;throw e}
   }
   // Re-read after the network round trip so typing during a sync is preserved.
   const now=capture(), applied=reconcile(before,now,merged);
   const ids=new Set(now.events.map(eventId));
   const missing=applied.events.filter(e=>!ids.has(eventId(e)));
   if(missing.length)await importEvents(missing);
   let changed=false;
   for(const [k,v] of Object.entries(applied.storage)){
     const target=workspaceKey(k,false);
     if(target&&v!==now.storage[k]&&localStorage.getItem(target)===(now.storage[k]??null)){
       localStorage.setItem(target,v);changed=true;
     }
   }
   if(!await idb.put('meta',{key:baseId,state:merged}))throw Error('storage');
   last=json(merged);checked=Date.now();
   if(changed){status={...status,refresh:true};window.dispatchEvent(new Event('progress-received'))}
   return;
 }
 throw Error('conflict');
}
export async function syncNow(){
 if(busy||!auth)return;
 busy=true;report('Syncing…');
 let message='';
 try{
   const a=auth;
   if(navigator.locks)await navigator.locks.request(baseId,()=>exchange(a!));else await exchange(a);
   retryAfter=0;
   message='Synced at '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
 }catch(e){
   retryAfter=Date.now()+60000;
   const code=(e as Error).message;
   message=code==='401'?'Library key rejected. Check your key.':code==='size'?'Progress exceeds the sync limit. Export a backup.':code==='storage'||(e as Error).name==='QuotaExceededError'?'Browser storage full or blocked. Export a backup.':'Sync interrupted. Local progress is saved. '+(auth?'Will retry.':'Try again.');
 }finally{busy=false;report(message)}
}
export async function disconnect(){
 if(busy)throw Error('Wait for sync to finish.');
 auth=undefined;await idb.delete('meta','partner-sync-'+SUBJECT);await idb.delete('meta',accessId);report('Sync is off',false);
 if('BroadcastChannel' in window){const c=new BroadcastChannel(accessId);c.postMessage('stop');c.close()}
}
export async function startSync(){
 auth=(await idb.get<{auth:Access}>('meta',accessId))?.auth;
 if(auth)await syncNow();
 const check=()=>{if(auth&&!busy&&Date.now()>retryAfter&&navigator.onLine&&document.visibilityState==='visible'&&(Date.now()-checked>60000||json(capture())!==last))void syncNow()};
 setInterval(check,5000);
 window.addEventListener('online',()=>void syncNow());
 window.addEventListener('focus',()=>void syncNow());
 document.addEventListener('visibilitychange',()=>{if(auth&&!busy&&(document.visibilityState==='visible'||json(capture())!==last))void syncNow()});
 if('BroadcastChannel' in window){const c=new BroadcastChannel(accessId);c.onmessage=()=>{auth=undefined;report('Sync is off',false)}}
}

// The companion snapshot is read without importing its events or answers into this subject.
export async function partnerState(settings?:Record<string,unknown>){
 const subject=SUBJECT==='APM'?'AFM':'APM';
 const access=(await idb.get<{auth:Access}>('meta','partner-sync-'+SUBJECT))?.auth;
 if(!access)return null;
 const {data,version}=await request(access,{subject,action:'read'});
 const state:State=data?await open(data,access.cipher):empty();
 const planKey='tba_library_plan_'+subject.toLowerCase()+'_v1';
 if(settings){
   state.storage[planKey]=json({...parse(state.storage[planKey]),...settings});
   await request(access,{subject,action:'write',version,data:await seal(state,access.cipher)});
 }
 return {progress:parse(state.storage['tba_library_'+subject.toLowerCase()+'_v1'])||{},settings:parse(state.storage[planKey])||{},events:state.events};
}
