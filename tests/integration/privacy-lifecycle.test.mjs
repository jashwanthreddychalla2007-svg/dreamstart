import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {connect,migrate} from '../../apps/api/dist/db.js';

test('Account deletion waits safely for provider credentials, then revokes access and anonymizes commerce records',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
 const jwk={...publicKey.export({format:'jwk'}),kid:'privacy-test-key',alg:'ES256',use:'sig'};
 const customer=randomUUID(),support=randomUUID();let providerDeletes=0;
 const identityServer=createServer((req,res)=>{
  if(req.url==='/auth/v1/.well-known/jwks.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({keys:[jwk]}));return;}
  if(req.method==='DELETE'&&req.url==='/auth/v1/admin/users/'+customer){providerDeletes++;res.writeHead(204).end();return;}
  res.writeHead(404).end();
 });
 identityServer.listen(0,'127.0.0.1');await once(identityServer,'listening');
 const old={url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY};process.env.SUPABASE_URL='http://127.0.0.1:'+identityServer.address().port;delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 const apiRequire=createRequire(new URL('../../apps/api/package.json',import.meta.url));
 const {SignJWT}=await import(new URL('file:///'+apiRequire.resolve('jose').replaceAll('\\','/').replace(/^\//,''))),db=await connect({memory:true});let app;
 try{
  await migrate(db);const {seedLab,lab}=await import('../../apps/api/dist/fixtures.js');await seedLab(db);await db.transaction(async q=>{
   await q("INSERT INTO nb.memberships(subject,zone_id,role) VALUES($1,$2,'support')",[support,lab.zone]);
   await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,expires_at,state)
    VALUES($1,$2,'[]',$3,$4,3500,1500,now()-interval '1 day','delivered')`,[customer,randomUUID(),lab.zone,lab.point]);
   await q('INSERT INTO nb.preferences(subject,theme,marketing,transactional) VALUES($1,\'modern\',false,true)',[customer]);
  });
  const {application}=await import('../../apps/api/dist/app.js');app=await application(db,false);await app.listen(0,'127.0.0.1');const base=await app.getUrl()+'/api/v1/';
  const token=(sub,aal='aal1')=>new SignJWT({aal}).setProtectedHeader({alg:'ES256',kid:jwk.kid}).setIssuer(process.env.SUPABASE_URL+'/auth/v1').setAudience('authenticated').setSubject(sub).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  async function call(path,subject,aal='aal1',method='GET',body){return fetch(base+path,{method,headers:{Authorization:'Bearer '+await token(subject,aal),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
  const request=await call('requests',customer,'aal1','POST',{kind:'deletion',message:'Please delete my account',zone:lab.zone});assert.equal(request.status,201);const ticket=await request.json();
  assert.equal((await call('staff/requests/'+ticket.id+'/respond',support,'aal2','POST',{state:'acknowledged',reply:'We verified the request.'})).status,201);
  assert.equal((await call('staff/requests/'+ticket.id+'/respond',support,'aal2','POST',{state:'in_progress',reply:'Deletion is in progress.'})).status,201);
  const waiting=await call('staff/requests/'+ticket.id+'/fulfill-deletion',support,'aal2','DELETE');const waitingBody=await waiting.text();assert.equal(waiting.status,503,waitingBody);
  assert.equal((await db.transaction(q=>q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[customer]))).length,0);
  process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-admin-key';
  const fulfilled=await call('staff/requests/'+ticket.id+'/fulfill-deletion',support,'aal2','DELETE');assert.equal(fulfilled.status,200);assert.deepEqual(await fulfilled.json(),{id:ticket.id,state:'resolved',identity_deleted:true,records_anonymized:true});assert.equal(providerDeletes,1);
  const remaining=await db.transaction(async q=>({order:(await q('SELECT subject FROM nb.orders LIMIT 1'))[0],ticket:(await q('SELECT subject,state FROM nb.requests WHERE id=$1',[ticket.id]))[0],prefs:await q('SELECT subject FROM nb.preferences WHERE subject=$1',[customer]),tombstone:await q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[customer])}));
  assert.notEqual(remaining.order.subject,customer);assert.equal(remaining.ticket.state,'resolved');assert.notEqual(remaining.ticket.subject,customer);assert.equal(remaining.prefs.length,0);assert.equal(remaining.tombstone.length,1);
  assert.equal((await call('cart',customer)).status,401);
 }finally{
  if(app)await app.close();await db.close();
  if(old.url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=old.url;
  if(old.key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=old.key;
  identityServer.closeAllConnections();await new Promise(resolve=>identityServer.close(resolve));
 }
});
