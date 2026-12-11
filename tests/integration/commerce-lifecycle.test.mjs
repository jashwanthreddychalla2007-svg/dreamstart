import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {connect,migrate} from '../../apps/api/dist/db.js';
import {seedLab,lab} from '../../apps/api/dist/fixtures.js';
import {application,applyCapturedPayment,isOpenNow} from '../../apps/api/dist/app.js';
import {deliverOrderEmails,releaseExpiredOrders} from '../../apps/api/dist/worker.js';

async function orderWithHold(db,{expired=false,qty=1}={}){
 return db.transaction(async q=>{
  const [variant]=await q("SELECT v.id,v.seller_id,v.name,v.price_paise FROM nb.variants v WHERE v.sku='popcorn'");
  const [batch]=await q('SELECT id FROM nb.batches WHERE variant_id=$1',[variant.id]);
  const [order]=await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,expires_at,provider_order,provider_state)
   VALUES($1,$2,'[]',$3,$4,$5,1500,now()+$6::interval,$7,'ready') RETURNING id,total,provider_order,subject`,
   [randomUUID(),randomUUID(),lab.zone,lab.point,Number(variant.price_paise)*qty,expired?'-1 hour':'1 hour','order_'+randomUUID()]);
  await q('UPDATE nb.orders SET provider_receipt=id WHERE id=$1',[order.id]);
  await q('UPDATE nb.batches SET held=held+$1 WHERE id=$2',[qty,batch.id]);
  await q('INSERT INTO nb.holds(order_id,batch_id,qty) VALUES($1,$2,$3)',[order.id,batch.id,qty]);
  return {...order,batch:batch.id};
 });
}

test('Operating windows respect the configured timezone and overnight hours',()=>{
 assert.equal(isOpenNow(new Date('2026-12-11T13:00:00Z'),'18:30','22:30','Asia/Kolkata'),true);
 assert.equal(isOpenNow(new Date('2026-12-11T12:59:00Z'),'18:30','22:30','Asia/Kolkata'),false);
 assert.equal(isOpenNow(new Date('2026-12-11T20:00:00Z'),'22:00','02:00','Asia/Kolkata'),true);
 assert.equal(isOpenNow(new Date('2026-12-11T10:00:00Z'),'00:00','00:00','Asia/Kolkata'),true);
});

test('Checkout rejects baskets below the zone minimum and multiple canteens',async()=>{
 const db=await connect({memory:true});let app;
 try{
  await migrate(db);await seedLab(db);
  app=await application(db,true);await app.listen(0,'127.0.0.1');
  const base=await app.getUrl()+'/api/v1/';let cookie='';
  async function call(path,init={}){const response=await fetch(base+path,{...init,headers:{...(init.body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})}});const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];return response;}
  const items=await (await call('products?zone='+lab.zone)).json(),point=(await (await call('locations')).json()).find(z=>z.id===lab.zone).points[0].id;
  const sample=items.find(p=>p.sku==='popcorn');
  await db.transaction(q=>q('UPDATE nb.zones SET min_paise=10000 WHERE id=$1',[lab.zone]));
  const small={key:randomUUID(),zone:lab.zone,point,lines:[{id:sample.id,qty:1}],expected:sample.price_paise+1500};
  assert.equal((await call('checkout',{method:'POST',body:JSON.stringify(small)})).status,409);
  await db.transaction(q=>q('UPDATE nb.zones SET min_paise=0 WHERE id=$1',[lab.zone]));
  const [seller]=await db.transaction(q=>q("INSERT INTO nb.sellers(zone_id,name,source,enabled) VALUES($1,'Second test kitchen','canteen',true) RETURNING id",[lab.zone]));
  const [variant]=await db.transaction(async q=>{
   const [v]=await q(`INSERT INTO nb.variants(seller_id,sku,name,category,unit,description,disclosures,published,price_paise)
    VALUES($1,'second-kitchen-item','Second kitchen item','Fresh meals','1 portion','Synthetic second kitchen item',
    '{"ingredients":"test","allergens":"none listed","seller":"Second test kitchen","tax":"synthetic","verified_by":"fixture"}',true,4900) RETURNING id,price_paise`,[seller.id]);
   await q("INSERT INTO nb.batches(variant_id,lot,expires_at,on_hand) VALUES($1,'TEST-2',now()+interval '30 days',5)",[v.id]);return [v];
  });
  const total=sample.price_paise+Number(variant.price_paise)+1500;
  const multiple={key:randomUUID(),zone:lab.zone,point,lines:[{id:items.find(p=>p.sku==='toast').id,qty:1},{id:variant.id,qty:1}],expected:total};
  assert.equal((await call('checkout',{method:'POST',body:JSON.stringify(multiple)})).status,409);
 }finally{if(app)await app.close();await db.close();}
});

test('Checkout allocates one product across multiple expiring batches',async()=>{
 const db=await connect({memory:true});let app;
 try{
  await migrate(db);await seedLab(db);app=await application(db,true);await app.listen(0,'127.0.0.1');
  const base=await app.getUrl()+'/api/v1/';let cookie='';
  async function call(path,init={}){const response=await fetch(base+path,{...init,headers:{...(init.body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})}});const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];return response;}
  const products=await (await call('products?zone='+lab.zone)).json(),product=products.find(p=>p.sku==='popcorn');
  await db.transaction(async q=>{
   const [batch]=await q('SELECT id FROM nb.batches WHERE variant_id=$1',[product.id]);
   await q('UPDATE nb.batches SET on_hand=4 WHERE id=$1',[batch.id]);
   await q("INSERT INTO nb.batches(variant_id,lot,expires_at,on_hand) VALUES($1,'DEV-SECOND',now()+interval '31 days',4)",[product.id]);
  });
  const point=(await (await call('locations')).json()).find(z=>z.id===lab.zone).points[0].id;
  const input={key:randomUUID(),zone:lab.zone,point,lines:[{id:product.id,qty:7}],expected:product.price_paise*7+1500};
  const response=await call('checkout',{method:'POST',body:JSON.stringify(input)}),payload=await response.text();assert.equal(response.status,201,payload);
  const order=JSON.parse(payload);const holds=await db.transaction(q=>q('SELECT qty FROM nb.holds WHERE order_id=$1',[order.id]));
  assert.equal(holds.length,2);assert.equal(holds.reduce((n,h)=>n+h.qty,0),7);
 }finally{if(app)await app.close();await db.close();}
});

test('Coupon pricing is server-calculated, replay-safe, and released when a reservation expires',async()=>{
 const db=await connect({memory:true});let app;
 try{
  await migrate(db);await seedLab(db);app=await application(db,true);await app.listen(0,'127.0.0.1');
  const base=await app.getUrl()+'/api/v1/';let cookie='';
  async function call(path,init={}){const response=await fetch(base+path,{...init,headers:{...(init.body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})}});const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];return response;}
  const items=await(await call('products?zone='+lab.zone)).json(),product=items.find(x=>x.sku==='popcorn'),point=(await(await call('locations')).json()).find(x=>x.id===lab.zone).points[0].id;
  await db.transaction(q=>q(`INSERT INTO nb.coupons(code,zone_id,discount_bps,max_discount_paise,min_subtotal_paise,starts_at,ends_at,max_redemptions,enabled,created_by)
   VALUES('LATEBITE',$1,2000,500,2000,now()-interval '1 minute',now()+interval '1 hour',1,true,$2)`,[lab.zone,randomUUID()]));
  const quoteResponse=await call('coupons/quote',{method:'POST',body:JSON.stringify({zone:lab.zone,code:'latebite',subtotal:product.price_paise})});
  assert.equal(quoteResponse.status,201);const quote=await quoteResponse.json();assert.equal(quote.discount_paise,500);assert.equal(quote.total_paise,product.price_paise-500+1500);
  const input={key:randomUUID(),zone:lab.zone,point,lines:[{id:product.id,qty:1}],expected:quote.total_paise,couponCode:'LATEBITE'};
  const first=await call('checkout',{method:'POST',body:JSON.stringify(input)});assert.equal(first.status,201);const order=await first.json();assert.equal(order.total,quote.total_paise);
  const handoffResponse=await call('orders/'+order.id+'/payment-handoff',{method:'POST',body:'{}'});assert.equal(handoffResponse.status,201);const handoff=await handoffResponse.json();assert.match(handoff.ticket,/^[A-Za-z0-9_-]{43}$/);
  const storedHandoff=await db.transaction(q=>q('SELECT token_hash FROM nb.payment_handoffs WHERE order_id=$1',[order.id]));assert.equal(storedHandoff[0].token_hash,createHash('sha256').update(handoff.ticket).digest('hex'));assert.notEqual(storedHandoff[0].token_hash,handoff.ticket);
  const payable=await call('payment-handoffs/'+handoff.ticket);assert.equal(payable.status,200);assert.equal((await payable.json()).orderId,order.id);
  const replay=await call('checkout',{method:'POST',body:JSON.stringify(input)});assert.equal(replay.status,200);assert.equal((await replay.json()).id,order.id);
  const tampered=await call('checkout',{method:'POST',body:JSON.stringify({...input,expected:input.expected+1})});assert.equal(tampered.status,409);
  const before=await db.transaction(async q=>({order:(await q('SELECT discount_paise,coupon_code FROM nb.orders WHERE id=$1',[order.id]))[0],coupon:(await q("SELECT redemptions FROM nb.coupons WHERE code='LATEBITE'"))[0]}));
  assert.equal(Number(before.order.discount_paise),500);assert.equal(before.order.coupon_code,'LATEBITE');assert.equal(Number(before.coupon.redemptions),1);
  await db.transaction(q=>q('UPDATE nb.orders SET expires_at=now()-interval \'1 second\' WHERE id=$1',[order.id]));
  assert.equal(await releaseExpiredOrders(db),1);
  const after=await db.transaction(async q=>({redemption:(await q('SELECT state FROM nb.coupon_redemptions WHERE order_id=$1',[order.id]))[0],coupon:(await q("SELECT redemptions FROM nb.coupons WHERE code='LATEBITE'"))[0]}));
  assert.equal(after.redemption.state,'released');assert.equal(Number(after.coupon.redemptions),0);
 }finally{if(app)await app.close();await db.close();}
});

test('Customer cancellation releases unpaid reservations and queues refunds before seller acceptance',async()=>{
 const db=await connect({memory:true});let app;
 try{
  await migrate(db);await seedLab(db);app=await application(db,true);await app.listen(0,'127.0.0.1');
  const base=await app.getUrl()+'/api/v1/';let cookie='';
  async function call(path,init={}){const response=await fetch(base+path,{...init,headers:{...(init.body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})}});const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];return response;}
  const items=await(await call('products?zone='+lab.zone)).json(),product=items.find(x=>x.sku==='popcorn'),point=(await(await call('locations')).json()).find(x=>x.id===lab.zone).points[0].id;
  const create=async()=>{const response=await call('checkout',{method:'POST',body:JSON.stringify({key:randomUUID(),zone:lab.zone,point,lines:[{id:product.id,qty:1}],expected:product.price_paise+1500})});assert.equal(response.status,201);return response.json();};
  const unpaid=await create(),handoff=await(await call('orders/'+unpaid.id+'/payment-handoff',{method:'POST',body:'{}'})).json();
  const cancelled=await call('orders/'+unpaid.id+'/cancel',{method:'POST',body:'{}'});assert.equal(cancelled.status,201);assert.deepEqual(await cancelled.json(),{id:unpaid.id,state:'cancelled',refundState:null});
  const unpaidState=await db.transaction(async q=>({order:(await q('SELECT state FROM nb.orders WHERE id=$1',[unpaid.id]))[0],holds:(await q('SELECT released_at FROM nb.holds WHERE order_id=$1',[unpaid.id]))[0],batch:(await q('SELECT held FROM nb.batches WHERE variant_id=$1',[product.id]))[0]}));
  assert.equal(unpaidState.order.state,'cancelled');assert.ok(unpaidState.holds.released_at);assert.equal(Number(unpaidState.batch.held),0);assert.equal((await call('payment-handoffs/'+handoff.ticket)).status,404);
  const paid=await create();await db.transaction(q=>q("UPDATE nb.orders SET state='paid',provider_payment='pay_customer_cancel' WHERE id=$1",[paid.id]));
  const requested=await call('orders/'+paid.id+'/cancel',{method:'POST',body:'{}'});assert.equal(requested.status,201);assert.deepEqual(await requested.json(),{id:paid.id,state:'cancelled',refundState:'requested'});
  const refund=await db.transaction(q=>q('SELECT amount,requested_by,state FROM nb.refunds WHERE order_id=$1',[paid.id]));assert.equal(Number(refund[0].amount),paid.total);assert.equal(refund[0].state,'requested');
  assert.equal((await call('orders/'+paid.id+'/cancel',{method:'POST',body:'{}'})).status,409);
 }finally{if(app)await app.close();await db.close();}
});

test('Transactional email outbox sends once and respects the customer preference',async()=>{
 const saved={fetch:globalThis.fetch,env:Object.fromEntries(['RESEND_API_KEY','NIGHTBITE_EMAIL_FROM','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY'].map(name=>[name,process.env[name]]))};
 process.env.RESEND_API_KEY='test-mail-key';process.env.NIGHTBITE_EMAIL_FROM='NIGHTBITE <orders@example.test>';process.env.SUPABASE_URL='https://identity.example.test';process.env.SUPABASE_SERVICE_ROLE_KEY='test-admin-key';
 const db=await connect({memory:true}),deliveries=[];
 try{
  await migrate(db);await seedLab(db);
  const order=await orderWithHold(db);
  await db.transaction(async q=>{await q('INSERT INTO nb.preferences(subject,transactional) VALUES($1,true) ON CONFLICT(subject) DO UPDATE SET transactional=true',[order.subject]);await q("INSERT INTO nb.outbox(order_id,kind) VALUES($1,'order_created')",[order.id]);});
  globalThis.fetch=async(input,init)=>{
   if(String(input)==='https://identity.example.test/auth/v1/admin/users/'+order.subject)return new Response(JSON.stringify({email:'customer@example.test'}),{status:200,headers:{'Content-Type':'application/json'}});
   if(String(input)==='https://api.resend.com/emails'){deliveries.push({headers:init.headers,body:JSON.parse(init.body)});return new Response(JSON.stringify({id:'mail_1'}),{status:200,headers:{'Content-Type':'application/json'}});}
   throw Error('Unexpected network request');
  };
  assert.equal(await deliverOrderEmails(db),1);assert.equal(await deliverOrderEmails(db),0);assert.equal(deliveries.length,1);assert.equal(deliveries[0].headers['Idempotency-Key'].startsWith('nightbite-outbox-'),true);
  const complete=await db.transaction(q=>q('SELECT completed_at,attempts FROM nb.outbox WHERE order_id=$1',[order.id]));assert.ok(complete[0].completed_at);assert.equal(Number(complete[0].attempts),1);
  const optedOut=await orderWithHold(db);await db.transaction(async q=>{await q('INSERT INTO nb.preferences(subject,transactional) VALUES($1,false)',[optedOut.subject]);await q("INSERT INTO nb.outbox(order_id,kind) VALUES($1,'order_created')",[optedOut.id]);});
  assert.equal(await deliverOrderEmails(db),1);assert.equal(deliveries.length,1);
 }finally{
  globalThis.fetch=saved.fetch;for(const [name,value] of Object.entries(saved.env))if(value===undefined)delete process.env[name];else process.env[name]=value;await db.close();
 }
});

test('Captured payment consumes the hold once; duplicate provider deliveries are idempotent',async()=>{
 const db=await connect({memory:true});
 try{
  await migrate(db);await seedLab(db);
  const order=await orderWithHold(db,{qty:2});
  const event={eventId:'evt_capture_1',paymentId:'pay_capture_1',providerOrder:order.provider_order,amount:Number(order.total),currency:'INR'};
  assert.deepEqual(await applyCapturedPayment(db,event),{state:'paid',duplicate:false});
  assert.deepEqual(await applyCapturedPayment(db,{...event,eventId:'evt_capture_duplicate'}),{state:'paid',duplicate:true});
  const stored=await db.transaction(async q=>({
   order:(await q('SELECT state FROM nb.orders WHERE id=$1',[order.id]))[0],
   batch:(await q('SELECT on_hand,held FROM nb.batches WHERE id=$1',[order.batch]))[0],
   hold:(await q('SELECT released_at,consumed_at FROM nb.holds WHERE order_id=$1',[order.id]))[0]
  }));
  assert.equal(stored.order.state,'paid');assert.equal(stored.batch.on_hand,10);assert.equal(stored.batch.held,0);
  assert.equal(stored.hold.released_at,null);assert.ok(stored.hold.consumed_at);
 }finally{await db.close();}
});

test('Expiry releases held stock once and a late captured payment enters review',async()=>{
 const db=await connect({memory:true});
 try{
  await migrate(db);await seedLab(db);
  const order=await orderWithHold(db,{expired:true,qty:3});
  assert.equal(await releaseExpiredOrders(db),1);assert.equal(await releaseExpiredOrders(db),0);
  const released=await db.transaction(q=>q('SELECT state FROM nb.orders WHERE id=$1',[order.id]));
  assert.equal(released[0].state,'expired');
  const result=await applyCapturedPayment(db,{eventId:'evt_late',paymentId:'pay_late',providerOrder:order.provider_order,amount:Number(order.total),currency:'INR'});
  assert.deepEqual(result,{state:'payment_review',duplicate:false});
  const state=await db.transaction(async q=>({
   order:(await q('SELECT state FROM nb.orders WHERE id=$1',[order.id]))[0],
   batch:(await q('SELECT on_hand,held FROM nb.batches WHERE id=$1',[order.batch]))[0]
  }));
  assert.equal(state.order.state,'payment_review');assert.equal(state.batch.on_hand,12);assert.equal(state.batch.held,0);
 }finally{await db.close();}
});

test('Webhook checks the exact body signature and safely deduplicates unmatched captures',async()=>{
 const previousSecret=process.env.RAZORPAY_WEBHOOK_SECRET;process.env.RAZORPAY_WEBHOOK_SECRET='test-hook-secret';
 const db=await connect({memory:true});let app;
 try{
  await migrate(db);await seedLab(db);app=await application(db,true);await app.listen(0,'127.0.0.1');
  const url=await app.getUrl()+'/api/v1/payments/webhook';
  const raw=JSON.stringify({event:'payment.captured',payload:{payment:{entity:{id:'pay_unmatched',order_id:'order_missing',amount:1234,currency:'INR',status:'captured'}}}});
  const signature=createHmac('sha256',process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
  const call=(sig)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':sig,'x-razorpay-event-id':'evt_unmatched'},body:raw});
  assert.equal((await call('0'.repeat(64))).status,400);
  const accepted=await call(signature);assert.equal(accepted.status,201);assert.equal((await accepted.json()).state,'unmatched');
  const duplicate=await call(signature);assert.equal(duplicate.status,201);assert.equal((await duplicate.json()).state,'unmatched');
  const recorded=await db.transaction(q=>q('SELECT order_id,disposition FROM nb.payment_events WHERE provider_payment=$1',['pay_unmatched']));
  assert.equal(recorded[0].order_id,null);assert.equal(recorded[0].disposition,'unmatched');
 }finally{
  if(app)await app.close();await db.close();
  if(previousSecret===undefined)delete process.env.RAZORPAY_WEBHOOK_SECRET;else process.env.RAZORPAY_WEBHOOK_SECRET=previousSecret;
 }
});
