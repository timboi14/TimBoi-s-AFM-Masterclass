import {useSyncExternalStore} from 'react';
import {disconnect,snapshot,syncNow,watch} from '@/lib/progress-sync';
import {SUBJECT} from '@/data/curriculum';
import '@/styles/progress-sync.css';

export function ProgressSync(){
 const state=useSyncExternalStore(watch,snapshot);
 return <section id="sync" className="progress-sync" data-va-skip>
   <div><h2>{SUBJECT} progress sync</h2>
   <p>Use your library key to merge study history, answers, cards and planner settings across devices. Each subject syncs separately.</p></div>
   <strong role="status">{state.message}</strong>
   {state.active ? <div>
     <button disabled={state.busy} onClick={()=>void syncNow()}>Sync now</button>
     <button disabled={state.busy} onClick={()=>void disconnect()}>Disconnect this browser</button>
     <p>Disconnecting stops sync and keeps your local work. When switching devices, sync before closing the first one.</p>
   </div> : <form onSubmit={e=>{
     e.preventDefault();const form=new FormData(e.currentTarget);e.currentTarget.reset();
     void syncNow(String(form.get('key')),form.has('remember'));
   }}>
     <label>Library key<input name="key" type="password" required autoComplete="current-password" /></label>
     <label><input name="remember" type="checkbox"/> Stay connected on this trusted browser</label>
     <button disabled={state.busy}>Enable sync</button>
     <p>Saved study progress stays on this device even after you disconnect. Use a personal browser.</p>
   </form>}
   {state.refresh&&<button onClick={()=>location.reload()}>Refresh open views with synced progress</button>}
 </section>;
}
