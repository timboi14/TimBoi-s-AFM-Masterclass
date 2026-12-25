import { test, expect } from '@playwright/test';

test('two browsers merge study records, retry conflicts, remember access and disconnect',async ({browser,baseURL})=>{
 test.setTimeout(150000);
 let data:string|null=null,version=0,conflicts=0,auth='';
 const make=async()=>{
  const context=await browser.newContext({baseURL,serviceWorkers:'block'});
  const subject=process.cwd().includes('apm-masterclass')?'APM':'AFM';
  const other=subject==='APM'?'https://timboi14masterclass.vercel.app':'https://apm-masterclass.vercel.app';
  await context.route(other+'/study-room**',route=>route.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(baseURL+'/study-room#connected')+')</script>'}));
  await context.route('**/api/pair',route=>route.fulfill({headers:{'access-control-allow-origin':'*'},json:{
    grant:{subject,books:'10'.repeat(32),sync:'20'.repeat(32),bookToken:'test',syncToken:'isolated'},ticket:'x'.repeat(43)
  }}));
  await context.route('**/api/progress',async route=>{
    const r=route.request(),body=r.postDataJSON(),t=r.headers().authorization;
    const reply=(status:number,value={})=>route.fulfill({status,json:value,headers:{'access-control-allow-origin':'*'}});
    if(!auth)auth=t;
    if(t!==auth)return reply(401);
    if(body.action==='read')return reply(200,{data,version:version?String(version):null});
    if(version===1&&!conflicts++){return reply(409)}
    if(body.version!==(version?String(version):null))return reply(409);
    data=body.data;
    return reply(200,{version:String(++version)});
  });
  const p=await context.newPage();await p.goto('/settings#sync');await p.locator('#sync').waitFor();
  return p;
 };
 const a=await make(),b=await make();
 const connect=async(p:typeof a)=>{
  await p.locator('#sync input[type=password]').fill('test-key-for-isolated-browser');
  await p.getByRole('button',{name:'Unlock AFM and APM'}).click();
  await expect(p.locator('#sync strong')).toContainText('Synced at',{timeout:30000});
 };
 const write=async(p:typeof a,id:string)=>p.evaluate(id=>{
  localStorage.setItem('tba_fanName',id);
  if(id==='alpha'){
    localStorage.setItem('tba_listen_test',JSON.stringify({reviews:{lesson:{reviewDue:1,updatedAt:1,focus:'baseline check'}}}));
    localStorage.setItem('tba_cbe_alpha__example',JSON.stringify({word:'board report'}));
    localStorage.setItem('tba.memorylab.leitner.v1',JSON.stringify([{id:'first',box:3}]));
  }
  localStorage.setItem('tba_library_test',JSON.stringify({[id]:{read:true,recall:'private answer '+id,attempts:[{at:Date.now(),score:12}]}}));
 },id);
 await write(a,'alpha');await connect(a);expect(data).toBeTruthy();expect(data).not.toContain('private answer');
 await write(b,'beta');await connect(b);
 const records=async(p:typeof a)=>p.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('tba_library_test')||'{}')).sort());
 expect(await records(b)).toEqual(['alpha','beta']);
 expect(await b.evaluate(()=>localStorage.getItem('tba_listen_test'))).toContain('baseline check');
 expect(await b.evaluate(()=>localStorage.getItem('tba_cbe_beta__example'))).toContain('board report');
 expect(await b.evaluate(()=>localStorage.getItem('tba.memorylab.leitner.v1'))).toContain('first');
 expect(await b.evaluate(()=>localStorage.getItem('tba_fanName'))).toBe('beta');
 await a.getByRole('button',{name:'Sync now'}).click();
 await expect.poll(()=>records(a),{timeout:20000}).toEqual(['alpha','beta']);
 await a.reload();await expect(a.locator('#sync strong')).toContainText('Synced at',{timeout:30000});
 await a.getByRole('button',{name:'Disconnect this browser'}).click();
 await expect(a.locator('#sync strong')).toContainText('Sync is off');
 expect(await records(a)).toEqual(['alpha','beta']);expect(conflicts).toBeGreaterThan(0);
 await a.context().close();await b.context().close();
});
