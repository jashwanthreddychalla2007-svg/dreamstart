import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {connect,migrate} from '../../apps/api/dist/db.js';

test('Operations dispatch, rider handoff, and three-person seller settlement',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'}),jwk={...publicKey.export({format:'jwk'}),kid:'ops-test-key',alg:'ES256',use:'sig'};
 const issuerServer=createServer((req,res)=>{if(req.url==='/auth/v1/.well-known/jwks.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({keys:[jwk]}));}else res.writeHead(404).end();});
 issuerServer.listen(0,'127.0.0.1');await once(issuerServer,'listening');
 const env={url:process.env.SUPABASE_URL,secret:process.env.NIGHTBITE_HANDOVER_SECRET};process.env.SUPABASE_URL='http://127.0.0.1:'+issuerServer.address().port;process.env.NIGHTBITE_HANDOVER_SECRET='synthetic-handover-secret-with-32-chars';
 const apiRequire=createRequire(new URL('../../apps/api/package.json',import.meta.url)),{SignJWT}=await import(new URL('file:///'+apiRequire.resolve('jose').replaceAll('\\','/').replace(/^\//,'')));
 const customer=randomUUID(),operations=randomUUID(),rider=randomUUID(),financeRequest=randomUUID(),financeApprove=randomUUID(),financePay=randomUUID();let app;const db=await connect({memory:true});
 try{
  await migrate(db);const {seedLab,lab}=await import('../../apps/api/dist/fixtures.js');await seedLab(db);
  const [order]=await db.transaction(async q=>{
   for(const [subject,role] of [[operations,'operations'],[operations,'admin'],[rider,'rider'],[financeRequest,'finance'],[financeApprove,'finance'],[financePay,'finance']])await q('INSERT INTO nb.memberships(subject,zone_id,role) VALUES($1,$2,$3)',[subject,lab.zone,role]);
   const [variant]=await q("SELECT id,seller_id,name,price_paise FROM nb.variants WHERE sku='popcorn'");
   const [row]=await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,expires_at,state,created_at)
    VALUES($1,$2,'[]',$3,$4,$5,1500,now()+interval '1 hour','paid',now()) RETURNING id,total`,[customer,randomUUID(),lab.zone,lab.point,variant.price_paise]);
   await q('INSERT INTO nb.items(order_id,variant_id,seller_id,name,unit_paise,qty) VALUES($1,$2,$3,$4,$5,1)',[row.id,variant.id,variant.seller_id,variant.name,variant.price_paise]);
   await q("INSERT INTO nb.groups(order_id,seller_id,state) VALUES($1,$2,'ready')",[row.id,variant.seller_id]);return [row];
  });
  const {application}=await import('../../apps/api/dist/app.js');app=await application(db,false);await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1/';
  const token=(sub)=>new SignJWT({aal:'aal2'}).setProtectedHeader({alg:'ES256',kid:jwk.kid}).setIssuer(process.env.SUPABASE_URL+'/auth/v1').setAudience('authenticated').setSubject(sub).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  async function call(path,sub,method='GET',body){return fetch(base+path,{method,headers:{Authorization:'Bearer '+await token(sub),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  const settings=await call('staff/admin/zones/'+lab.zone+'/service-settings',operations,'PUT',{opens:'18:30',closes:'22:30',timezone:'Asia/Kolkata',deliveryPaise:1500,minPaise:0});assert.equal(settings.status,200);
  const dispatched=await call('staff/orders/'+order.id+'/dispatch',operations,'POST',{});assert.equal(dispatched.status,201);const delivery=await dispatched.json();
  const assigned=await call('staff/deliveries/'+delivery.id+'/assign',operations,'POST',{subject:rider});assert.equal(assigned.status,201);
  const pickup=await call('staff/deliveries/'+delivery.id+'/state',rider,'PUT',{state:'picked_up'});assert.equal(pickup.status,200);
  const reveal=await call('orders/'+order.id+'/handover-code',customer),code=await reveal.json();assert.equal(reveal.status,200);assert.match(code.code,/^\d{6}$/);
  const completed=await call('staff/deliveries/'+delivery.id+'/state',rider,'PUT',{state:'delivered',code:code.code}),completedBody=await completed.text();assert.equal(completed.status,200,completedBody);assert.equal(JSON.parse(completedBody).state,'delivered');
  const financial=await db.transaction(async q=>({order:(await q('SELECT state FROM nb.orders WHERE id=$1',[order.id]))[0],ledger:await q('SELECT kind,amount_paise FROM nb.ledger_entries WHERE order_id=$1',[order.id])}));
  assert.equal(financial.order.state,'delivered');assert.equal(financial.ledger.length,1);assert.equal(financial.ledger[0].kind,'sale');
  const today=new Date().toISOString().slice(0,10),requested=await call('staff/settlements',financeRequest,'POST',{seller:lab.pantry,start:today,end:today,reason:'Synthetic settlement workflow'});assert.equal(requested.status,201);const settlement=await requested.json();assert.equal(Number(settlement.net_paise),Number(order.total)-1500);
  assert.equal((await call('staff/settlements/'+settlement.id+'/approve',financeRequest,'POST',{})).status,403);
  assert.equal((await call('staff/settlements/'+settlement.id+'/approve',financeApprove,'POST',{})).status,201);
  const paid=await call('staff/settlements/'+settlement.id+'/paid',financePay,'POST',{reference:'mock-bank-transfer-001'});assert.equal(paid.status,201);assert.equal((await paid.json()).state,'paid');
 }finally{
  if(app)await app.close();await db.close();if(env.url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=env.url;if(env.secret===undefined)delete process.env.NIGHTBITE_HANDOVER_SECRET;else process.env.NIGHTBITE_HANDOVER_SECRET=env.secret;
  issuerServer.closeAllConnections();await new Promise(resolve=>issuerServer.close(resolve));
 }
});
