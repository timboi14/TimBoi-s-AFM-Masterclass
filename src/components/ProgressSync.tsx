import {PairForm} from './PairForm';
import {useSyncExternalStore} from 'react';
import {disconnect,snapshot,syncNow,watch} from '@/lib/progress-sync';
import {SUBJECT} from '@/data/curriculum';
import '@/styles/progress-sync.css';

export function ProgressSync(){
 const state=useSyncExternalStore(watch,snapshot);
 return <section id="sync" className="progress-sync" data-va-skip>
   <div><h2>{SUBJECT} progress sync</h2>
   <p>One password connects both subjects. Study history, answers, cards and planner settings sync separately for each subject.</p></div>
   <strong role="status">{state.message}</strong>
   {state.active ? <div>
     <button disabled={state.busy} onClick={()=>void syncNow()}>Sync now</button>
     <button disabled={state.busy} onClick={()=>void disconnect()}>Disconnect this browser</button>
     <p>Disconnecting stops sync. Your progress and books stay on this device. Remove the books separately in Study room before sharing a device. When switching devices, sync before closing the first one.</p>
     <details><summary>Reconnect both subjects</summary><PairForm/></details>
   </div> : <PairForm/>}
   {state.refresh&&<button onClick={()=>location.reload()}>Refresh open views with synced progress</button>}
 </section>;
}
