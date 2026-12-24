import {startSync} from './progress-sync';
import { SUBJECT } from '@/data/curriculum';
import { idb } from './db/idb';

const apm='https://apm-masterclass.vercel.app';
const companion=SUBJECT==='APM'?'https://timboi14masterclass.vercel.app':apm;
const keyId='paired-books-'+SUBJECT;
type Grant={otherSync?:string;otherToken?:string;subject:string;books:string;bookToken:string;sync:string;syncToken:string};
export type BookAccess={cipher:CryptoKey;token:string};
export const savedBooks=async()=> (await idb.get<{auth:BookAccess}>('meta',keyId))?.auth;
export const removeAccess=()=>idb.delete('meta',keyId);

async function accept(body:{password:string}|{ticket:string}){
 const result=await fetch(apm+'/api/pair',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
   headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 if(result.status===401)throw Error('Check your password and try again.');
 if(result.status===429)throw Error('Too many sign-in attempts. Try again in ten minutes.');
 if(!result.ok)throw Error('Could not connect the two sites. Please retry.');
 const {grant,ticket}:{grant:Grant;ticket?:string}=await result.json();
 if(grant.subject!==SUBJECT)throw Error('Wrong subject.');
 const importKey=(hex:string,uses:KeyUsage[])=>crypto.subtle.importKey('raw',Uint8Array.from(hex.match(/../g)!,s=>parseInt(s,16)),'AES-GCM',false,uses);
 const book={token:grant.bookToken,cipher:await importKey(grant.books,['decrypt'])};
 const sync={token:grant.syncToken,cipher:await importKey(grant.sync,['encrypt','decrypt'])};
 const records=[{key:keyId,auth:book},{key:'sync-access-'+SUBJECT,auth:sync}];
 if(grant.otherSync&&grant.otherToken)records.push({key:'partner-sync-'+SUBJECT,auth:{token:grant.otherToken,cipher:await importKey(grant.otherSync,['encrypt','decrypt'])}});
 if(!await idb.putMany('meta',records))throw Error('Enable browser storage to stay signed in.');
 return ticket;
}

export async function pair(password:string){
 sessionStorage.setItem('academy-return',location.href);
 const ticket=await accept({password});
 if(!ticket)throw Error('Missing sign-in handoff.');
 location.replace(companion+'/study-room#pair='+ticket);
}

// Consume the short-lived code before the app, analytics or external links start.
export async function finishPair(){
 const code=/^#pair=([\w-]{43})$/.exec(location.hash)?.[1];
 if(code){
   history.replaceState(null,'','/study-room');
   const root=document.getElementById('root')!;
   root.textContent='Connecting '+SUBJECT+' and syncing your progress…';
   try{
     await accept({ticket:code});
     await startSync();
     location.replace(companion+'/study-room#connected');
   }catch{
     root.textContent='The connection expired or storage is unavailable. ';
     const link=document.createElement('a');link.href='/settings#sync';link.textContent='Retry sign-in';root.append(link);
   }
   return true;
 }
 if(location.hash==='#connected'){
   const back=new URL(sessionStorage.getItem('academy-return')||'/study-room?tab=Sources',location.origin);
   sessionStorage.removeItem('academy-return');
   history.replaceState(null,'',back.origin===location.origin?back.href:'/study-room');
 }
 return false;
}
