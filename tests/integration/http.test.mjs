import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,createHmac} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {connect,migrate} from '../../apps/api/dist/db.js';

test('HTTP ownership, JWT verification, staff MFA and private response headers',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
 const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',alg:'ES256',use:'sig'};
 const issuerServer=createServer((req,res)=>{
   if(req.url==='/auth/v1/.well-known/jwks.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({keys:[jwk]}));return;}
   if(req.url==='/auth/v1/user'&&req.headers.authorization?.startsWith('Bearer ')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'export-user',email:'customer@example.test',phone:null,created_at:'2026-01-01T00:00:00Z',user_metadata:{nickname:'test'}}));return;}
   res.writeHead(404).end();
 });
 issuerServer.listen(0,'127.0.0.1');await once(issuerServer,'listening');
 process.env.SUPABASE_URL='http://127.0.0.1:'+issuerServer.address().port;
 const {application}=await import('../../apps/api/dist/app.js');
 const {createRequire}=await import('node:module');
 const apiRequire=createRequire(new URL('../../apps/api/package.json',import.meta.url));
 const {SignJWT}=await import(new URL('file:///'+apiRequire.resolve('jose').replaceAll('\\','/').replace(/^\//,'')));
 const db=await connect({memory:true});let app;
 try{
   await migrate(db);const {seedLab,lab}=await import('../../apps/api/dist/fixtures.js');await seedLab(db);app=await application(db,false);await app.listen(0,'127.0.0.1');
   const base=await app.getUrl()+'/api/v1/';
   const user=randomUUID(),other=randomUUID();
   const {guestIdentity}=await import('../../apps/api/dist/auth.js');
   const token=(sub,aal='aal1',aud='authenticated')=>new SignJWT({aal}).setProtectedHeader({alg:'ES256',kid:jwk.kid})
    .setIssuer(process.env.SUPABASE_URL+'/auth/v1').setAudience(aud).setSubject(sub).setIssuedAt().setExpirationTime('2m').sign(privateKey);
   const a=await token(user),b=await token(other);
   async function call(path,t,method='GET',body,cookie){
     return fetch(base+path,{method,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});
   }
   assert.equal((await call('health')).status,200);
   assert.equal((await call('cart')).status,401);
   assert.equal((await call('cart',await token(user,'aal1','another-app'))).status,401);
   const made=await call('requests',a,'POST',{kind:'support',message:'Synthetic QA ticket'});
   assert.equal(made.status,201);assert.equal(made.headers.get('cache-control'),'no-store');
   assert.equal((await (await call('requests',a)).json()).length,1);
   assert.deepEqual(await (await call('requests',b)).json(),[]);
   const guestToken='c'.repeat(64),guest=guestIdentity('nb_guest='+guestToken),variants=await db.transaction(q=>q("SELECT id,sku FROM nb.variants WHERE sku IN ('toast','popcorn')")),toast=variants.find(v=>v.sku==='toast'),popcorn=variants.find(v=>v.sku==='popcorn');
   await db.transaction(async q=>{
    await q('INSERT INTO nb.carts(subject,lines) VALUES($1,$2)',[user,JSON.stringify([{id:toast.id,qty:1}])]);
    await q('INSERT INTO nb.carts(subject,lines) VALUES($1,$2)',[guest.id,JSON.stringify([{id:toast.id,qty:2},{id:popcorn.id,qty:1}])]);
    await q('INSERT INTO nb.favorites(subject,variant_id) VALUES($1,$2),($3,$4)',[user,popcorn.id,guest.id,toast.id]);
   });
   const merged=await call('cart/merge',a,'POST',{},'nb_guest='+guestToken);assert.equal(merged.status,201);
   assert.deepEqual((await (await call('cart',a)).json()).lines,[{id:toast.id,qty:3},{id:popcorn.id,qty:1}]);
   assert.deepEqual(new Set((await (await call('favorites',a)).json()).map(x=>x.id)),new Set([toast.id,popcorn.id]));
   assert.equal((await call('staff/scopes',a)).status,401);
   assert.deepEqual(await (await call('staff/scopes',await token(user,'aal2'))).json(),[]);
   await db.transaction(async q=>{
    const variants=await q("SELECT id,seller_id,name,price_paise FROM nb.variants WHERE sku IN ('popcorn','toast') ORDER BY sku");
    const pantry=variants.find(v=>v.seller_id===lab.pantry),canteen=variants.find(v=>v.seller_id===lab.canteen);
    const approver=randomUUID(),inventoryUser=randomUUID(),operator=randomUUID();
    await q("INSERT INTO nb.memberships(subject,zone_id,role,seller_id) VALUES($1,$2,'partner',$3)",[user,lab.zone,lab.pantry]);
    await q("INSERT INTO nb.memberships(subject,zone_id,role) VALUES($1,$2,'finance'),($3,$2,'finance')",[user,lab.zone,approver]);
    await q("INSERT INTO nb.memberships(subject,zone_id,role) VALUES($1,$2,'support')",[user,lab.zone]);
    await q("INSERT INTO nb.memberships(subject,zone_id,role) VALUES($1,$2,'inventory'),($3,$2,'operations')",[inventoryUser,lab.zone,operator]);
    const [order]=await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,expires_at,state)
     VALUES($1,$2,'[]',$3,$4,$5,0,now()+interval '1 hour','paid') RETURNING id`,[other,randomUUID(),lab.zone,lab.point,Number(pantry.price_paise)+Number(canteen.price_paise)]);
    await q("UPDATE nb.orders SET provider_payment='pay_test_refund' WHERE id=$1",[order.id]);
    for(const product of [pantry,canteen]){
     await q('INSERT INTO nb.items(order_id,variant_id,seller_id,name,unit_paise,qty) VALUES($1,$2,$3,$4,$5,1)',[order.id,product.id,product.seller_id,product.name,product.price_paise]);
     await q('INSERT INTO nb.groups(order_id,seller_id) VALUES($1,$2)',[order.id,product.seller_id]);
    }
    return [{orderId:order.id,canteenSeller:canteen.seller_id,approver,inventoryUser,operator,toastId:pantry.seller_id===lab.canteen?pantry.id:canteen.id}];
   }).then(async ([created])=>{
    const staffToken=await token(user,'aal2');
    const orders=await call('staff/orders',staffToken);assert.equal(orders.status,200);const scopedOrders=await orders.json();
    assert.equal(scopedOrders.length,1);assert.equal(scopedOrders[0].total,null);assert.equal(scopedOrders[0].currency,null);
    const detail=await call('staff/orders/'+created.orderId,staffToken);assert.equal(detail.status,200);const staffView=await detail.json();
    assert.equal(staffView.items.length,1);assert.equal(staffView.items[0].seller_id,lab.pantry);assert.equal('total' in staffView,false);
    assert.equal((await call('staff/orders/'+created.orderId+'/group',staffToken,'PUT',{seller:lab.pantry,state:'queued'})).status,200);
    assert.equal((await call('staff/orders/'+created.orderId+'/group',staffToken,'PUT',{seller:created.canteenSeller,state:'queued'})).status,401);
    assert.equal((await call('staff/orders/'+created.orderId+'/group',staffToken,'PUT',{seller:lab.pantry,state:'queued'})).status,409);
     const inventoryToken=await token(created.inventoryUser,'aal2'),operatorToken=await token(created.operator,'aal2');
     const inventory=await call('staff/inventory',inventoryToken);assert.equal(inventory.status,200);const batches=await inventory.json();
     const toastBatch=batches.find(batch=>batch.sku==='toast');assert.ok(toastBatch);
     const adjusted=await call('staff/inventory/batches/'+toastBatch.id,inventoryToken,'PUT',{onHand:10,quarantined:true,reason:'Damaged test package'});
     assert.equal(adjusted.status,200);
     const history=await call('staff/inventory/batches/'+toastBatch.id+'/movements',inventoryToken);assert.equal((await history.json()).length,1);
     assert.equal((await call('products?zone='+lab.zone+'&q=toast')).status,200);
     const blocked=await call('staff/inventory/variants/'+created.toastId+'/published',operatorToken,'PUT',{published:false,reason:'Recall drill test'});assert.equal(blocked.status,200);
     assert.equal((await (await call('products?zone='+lab.zone+'&q=toast')).json()).length,0);
     const customerTicket=await call('requests',b,'POST',{kind:'support',message:'Please check this test order',zone:lab.zone,orderId:created.orderId});
     assert.equal(customerTicket.status,201);
     const queue=await call('staff/requests',staffToken);assert.equal(queue.status,200);const tickets=await queue.json();assert.equal(tickets.length,1);
     const response=await call('staff/requests/'+tickets[0].id+'/respond',staffToken,'POST',{state:'acknowledged',reply:'We are reviewing this test request.'});assert.equal(response.status,201);
     const customerRequests=await call('requests',b);assert.equal((await customerRequests.json())[0].reply,'We are reviewing this test request.');
   const saved={fetch:globalThis.fetch,key:process.env.RAZORPAY_KEY_ID,secret:process.env.RAZORPAY_KEY_SECRET,webhook:process.env.RAZORPAY_WEBHOOK_SECRET,publishable:process.env.SUPABASE_PUBLISHABLE_KEY};
    try{
     process.env.RAZORPAY_KEY_ID='test_key';process.env.RAZORPAY_KEY_SECRET='test_secret';process.env.RAZORPAY_WEBHOOK_SECRET='test_webhook_secret';
     const requested=await call('staff/orders/'+created.orderId+'/refunds',staffToken,'POST',{amount:1000,reason:'Product unavailable'});
     assert.equal(requested.status,201);const refund=await requested.json();
     assert.equal((await call('staff/refunds/'+refund.id+'/approve',staffToken,'POST',{})).status,403);
     globalThis.fetch=async(input,init)=>{
      if(String(input)==='https://api.razorpay.com/v1/payments/pay_test_refund/refund'){
       assert.ok(init.headers['X-Refund-Idempotency']);
       return new Response(JSON.stringify({id:'rfnd_test_1',payment_id:'pay_test_refund',amount:1000,currency:'INR',status:'pending',receipt:refund.id}),{status:200,headers:{'Content-Type':'application/json'}});
      }
      return saved.fetch(input,init);
     };
     const financeToken=await token(created.approver,'aal2');
     const approved=await call('staff/refunds/'+refund.id+'/approve',financeToken,'POST',{});assert.equal(approved.status,201);
     assert.equal((await approved.json()).state,'pending');
     assert.equal((await call('staff/refunds/'+refund.id+'/approve',financeToken,'POST',{})).status,409);
     const raw=JSON.stringify({event:'refund.processed',payload:{refund:{entity:{id:'rfnd_test_1',payment_id:'pay_test_refund',amount:1000,status:'processed'}}}});
     const signature=createHmac('sha256',process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex');
     const webhook=await saved.fetch(base+'payments/webhook',{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':signature,'x-razorpay-event-id':'evt_refund_processed'},body:raw});
     assert.equal(webhook.status,201);assert.equal((await webhook.json()).state,'processed');
     const customerOrder=await call('orders/'+created.orderId,b);assert.equal(customerOrder.status,200);
     assert.equal((await customerOrder.json()).refunds[0].state,'processed');
    }finally{
     globalThis.fetch=saved.fetch;
     for(const [name,value] of [['RAZORPAY_KEY_ID',saved.key],['RAZORPAY_KEY_SECRET',saved.secret],['RAZORPAY_WEBHOOK_SECRET',saved.webhook]])if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
   process.env.SUPABASE_PUBLISHABLE_KEY='test-publishable-key';
   const exportToken=await token(user),exportResponse=await call('privacy/export',exportToken);assert.equal(exportResponse.status,200);const exported=await exportResponse.json();assert.equal(exported.identity.email,'customer@example.test');assert.equal(exported.identity.user_metadata.nickname,'test');assert.equal(exported.requests.length,1);
   if(saved.publishable===undefined)delete process.env.SUPABASE_PUBLISHABLE_KEY;else process.env.SUPABASE_PUBLISHABLE_KEY=saved.publishable;
   });
   assert.equal((await call('preferences',a,'PUT',{theme:'modern',marketing:false,transactional:true,role:'admin'})).status,400);
 }finally{if(app)await app.close();await db.close();issuerServer.closeAllConnections();await new Promise(resolve=>issuerServer.close(resolve));}
});

test('Local checkout reserves verified stock and remains idempotent',async()=>{
 const {application}=await import('../../apps/api/dist/app.js');
 const {seedLab,lab}=await import('../../apps/api/dist/fixtures.js');
 const db=await connect({memory:true}); let app;
 try{
  await migrate(db); await seedLab(db); app=await application(db,true); await app.listen(0,'127.0.0.1');
  const base=await app.getUrl()+'/api/v1/';
  let cookie='';
  async function call(path,init={}){
   const headers={...(init.body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})};
   const response=await fetch(base+path,{...init,headers});
   const set=response.headers.get('set-cookie'); if(set) cookie=set.split(';')[0];
   return response;
  }
  const products=await (await call('products?zone='+lab.zone)).json();
  const selected=products[0];
  const point=(await (await call('locations')).json()).find(z=>z.id===lab.zone).points[0].id;
  const input={key:randomUUID(),zone:lab.zone,point,lines:[{id:selected.id,qty:1}],expected:selected.price_paise+1500};
  const first=await call('checkout',{method:'POST',body:JSON.stringify(input)});
  const firstBody=await first.text(); assert.equal(first.status,201,firstBody); const order=JSON.parse(firstBody);
  const again=await call('checkout',{method:'POST',body:JSON.stringify(input)});
  assert.equal(again.status,200); assert.equal((await again.json()).id,order.id);
  const detail=await call('orders/'+order.id);assert.equal(detail.status,200);const privateOrder=await detail.json();
  assert.equal(privateOrder.items.length,1);assert.equal(privateOrder.events.length,2);
  const stored=await db.transaction(q=>q('SELECT state,total FROM nb.orders WHERE id=$1',[order.id]));
  assert.equal(stored[0].total,input.expected); assert.equal(stored[0].state,'awaiting_payment');
  const credentials=['RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET'].map(k=>process.env[k]);delete process.env.RAZORPAY_KEY_ID;delete process.env.RAZORPAY_KEY_SECRET;
  try{
   const intent=await call('orders/'+order.id+'/payment',{method:'POST'});assert.equal(intent.status,503);
   const providerState=await db.transaction(q=>q('SELECT provider_order,provider_state FROM nb.orders WHERE id=$1',[order.id]));
   assert.equal(providerState[0].provider_order,null);assert.equal(providerState[0].provider_state,'none');
  }finally{if(credentials[0]===undefined)delete process.env.RAZORPAY_KEY_ID;else process.env.RAZORPAY_KEY_ID=credentials[0];if(credentials[1]===undefined)delete process.env.RAZORPAY_KEY_SECRET;else process.env.RAZORPAY_KEY_SECRET=credentials[1];}
 }finally{if(app)await app.close();await db.close();}
});
