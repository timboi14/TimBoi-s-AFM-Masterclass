import {useState} from 'react';
import {pair} from '@/lib/paired-access';
export function PairForm(){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 return <form className="book-unlock" onSubmit={async e=>{
   e.preventDefault();const value=new FormData(e.currentTarget).get('key');
   e.currentTarget.reset();setBusy(true);setError('');
   try{await pair(String(value))}catch(err){setError((err as Error).message);setBusy(false)}
 }}>
   <label>Private password<input required name="key" type="password" autoComplete="current-password" autoCapitalize="none" disabled={busy}/></label>
   <p className="sl-muted">Both sites will remember this browser and sync your study progress. Use a trusted device. You’ll briefly visit the other subject and return here.</p>
   <button type="submit" className="sl-btn sl-btn--primary" disabled={busy}>{busy?'Connecting…':'Unlock AFM and APM'}</button>
   {error&&<p role="alert">{error}</p>}
 </form>;
}
