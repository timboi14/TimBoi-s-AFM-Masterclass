import { SUBJECT } from '@/data/curriculum';

const encoder = new TextEncoder();
const digest = (value: string) => crypto.subtle.digest('SHA-256', encoder.encode(value));
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
const types: Record<string,string> = {
  pdf:'application/pdf', json:'application/json', png:'image/png',
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export async function downloadBooks(input: string, progress: (message:string)=>void) {
  const secret = input.trim();
  const denied = 'That library key did not match. Check it and try again.';
  if (!/^[\w-]{24}$/.test(secret)) throw Error(denied);
  const token = hex(await digest('access-v1:'+SUBJECT+':'+secret));
  const key = await crypto.subtle.importKey('raw',await digest('books-v1:'+SUBJECT+':'+secret),'AES-GCM',false,['decrypt']);
  const pieces: ArrayBuffer[] = [];
  let count = 1, completed = 0;
  async function get(i:number) {
    const url = 'https://apm-masterclass.vercel.app/api/books?subject='+SUBJECT+'&part='+i;
    const res = await fetch(url,{headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
    if (res.status===401) throw Error(denied);
    if (!res.ok) throw Error('The library is temporarily unavailable. Try again shortly.');
    if (!i) count = Number(res.headers.get('X-Book-Parts'));
    if (!Number.isInteger(count)||count<1||count>50) throw Error('Invalid library response.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    pieces[i] = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:encoder.encode(SUBJECT+':'+i+':'+count)},key,bytes.subarray(12));
    progress('Opening books · '+Math.round(++completed/count*100)+'%');
  }
  await get(0);
  for(let start=1;start<count;start+=3) {
    await Promise.all(Array.from({length:Math.min(3,count-start)},(_,j)=>get(start+j)));
  }
  progress('Verifying originals…');
  const stream = new Blob(pieces).stream().pipeThrough(new DecompressionStream('gzip'));
  const data = new Uint8Array(await new Response(stream).arrayBuffer());
  let offset = data.indexOf(10)+1;
  const entries: [string,number][] = JSON.parse(new TextDecoder().decode(data.subarray(0,offset-1)));
  const files = entries.map(([name,size])=>{
    const file = new File([data.subarray(offset,offset+size)],name,{type:types[name.split('.').pop()!]});
    offset += size;
    return file;
  });
  if(offset!==data.length) throw Error('Incomplete book download.');
  return files;
}
