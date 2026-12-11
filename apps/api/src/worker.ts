import type {Database} from './db.js';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function releaseExpiredOrders(db:Database){
 return db.transaction(async q=>{
  await q("DELETE FROM nb.payment_handoffs WHERE expires_at<now()-interval '30 days'");
  const expired=await q(`SELECT id FROM nb.orders WHERE state='awaiting_payment' AND expires_at<=now()
   ORDER BY expires_at,id FOR UPDATE SKIP LOCKED LIMIT 100`);
  let released=0;
  for(const {id} of expired){
   const holds=await q(`SELECT h.batch_id,h.qty FROM nb.holds h
    WHERE h.order_id=$1 AND h.released_at IS NULL AND h.consumed_at IS NULL FOR UPDATE`,[id]);
   for(const hold of holds){
    const changed=await q('UPDATE nb.batches SET held=held-$1 WHERE id=$2 AND held >= $1 RETURNING id',[hold.qty,hold.batch_id]);
    if(!changed[0])throw new Error('Reserved inventory counters are inconsistent');
    await q('UPDATE nb.holds SET released_at=now() WHERE order_id=$1 AND batch_id=$2',[id,hold.batch_id]);
   }
   await q("UPDATE nb.orders SET state='expired' WHERE id=$1 AND state='awaiting_payment'",[id]);
   const coupon=(await q("UPDATE nb.coupon_redemptions SET state='released' WHERE order_id=$1 AND state='reserved' RETURNING coupon_id",[id]))[0];
   if(coupon)await q('UPDATE nb.coupons SET redemptions=greatest(0,redemptions-1) WHERE id=$1',[coupon.coupon_id]);
   await q("INSERT INTO nb.events(order_id,event) VALUES($1,'reservation_expired')",[id]);
   released++;
  }
  return released;
 });
}

export async function deliverOrderEmails(db:Database){
 const mailKey=process.env.RESEND_API_KEY,mailFrom=process.env.NIGHTBITE_EMAIL_FROM;
 const supabaseUrl=process.env.SUPABASE_URL,adminKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!mailKey||!mailFrom||!supabaseUrl||!adminKey)return 0;
 const authOrigin=new URL(supabaseUrl);
 if(authOrigin.protocol!=='https:'&&authOrigin.hostname!=='localhost'&&authOrigin.hostname!=='127.0.0.1')throw Error('Email worker identity provider must use HTTPS.');
 const jobs=await db.transaction(async q=>{
  const rows=await q(`SELECT b.id,b.order_id,b.kind,b.attempts,o.subject,coalesce(p.transactional,true) AS transactional
   FROM nb.outbox b JOIN nb.orders o ON o.id=b.order_id LEFT JOIN nb.preferences p ON p.subject=o.subject
   WHERE b.completed_at IS NULL AND b.dead_at IS NULL AND b.available_at<=now()
    AND (b.claimed_at IS NULL OR b.claimed_at<now()-interval '2 minutes')
   ORDER BY b.available_at,b.id FOR UPDATE OF b SKIP LOCKED LIMIT 10`);
  const claimed:any[]=[];
  for(const row of rows){const token=randomUUID();await q('UPDATE nb.outbox SET attempts=attempts+1,claim_token=$2,claimed_at=now(),available_at=now()+interval \'2 minutes\' WHERE id=$1',[row.id,token]);claimed.push({...row,attempts:Number(row.attempts)+1,claim_token:token});}
  return claimed;
 });
 let delivered=0;
 for(const job of jobs){
  try{
   if(!job.transactional){await db.transaction(q=>q('UPDATE nb.outbox SET completed_at=now(),claim_token=NULL,claimed_at=NULL,last_error=NULL WHERE id=$1 AND claim_token=$2',[job.id,job.claim_token]));delivered++;continue;}
   const identity=await fetch(new URL('/auth/v1/admin/users/'+job.subject,authOrigin),{headers:{apikey:adminKey,Authorization:'Bearer '+adminKey},cache:'no-store',signal:AbortSignal.timeout(10000)});
   if(identity.status===404){await db.transaction(q=>q('UPDATE nb.outbox SET completed_at=now(),claim_token=NULL,claimed_at=NULL,last_error=NULL WHERE id=$1 AND claim_token=$2',[job.id,job.claim_token]));delivered++;continue;}
   if(!identity.ok)throw Error('identity lookup failed (HTTP '+identity.status+')');
   const user=await identity.json() as {email?:unknown};
   if(typeof user.email!=='string'||!/^\S+@\S+\.\S+$/.test(user.email)){
    await db.transaction(q=>q('UPDATE nb.outbox SET completed_at=now(),claim_token=NULL,claimed_at=NULL,last_error=NULL WHERE id=$1 AND claim_token=$2',[job.id,job.claim_token]));delivered++;continue;
   }
   const paid=job.kind==='order_paid';
   const subject=paid?'Payment confirmed for your NIGHTBITE order':'Your NIGHTBITE order is reserved';
   const message=paid?'Payment was confirmed. Open NIGHTBITE to follow seller preparation and delivery updates.':'Your order is reserved for ten minutes. Complete payment in NIGHTBITE before the reservation expires.';
   const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+mailKey,'Content-Type':'application/json','Idempotency-Key':'nightbite-outbox-'+job.id},body:JSON.stringify({from:mailFrom,to:[user.email],subject,text:message+' Order reference: '+job.order_id,html:'<div style="font-family:Arial,sans-serif;line-height:1.6"><h1>NIGHTBITE</h1><p>'+message+'</p><p>Order reference: <strong>'+job.order_id+'</strong></p></div>'}),signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error('mail provider rejected delivery (HTTP '+response.status+')');
   await db.transaction(q=>q('UPDATE nb.outbox SET completed_at=now(),claim_token=NULL,claimed_at=NULL,last_error=NULL WHERE id=$1 AND claim_token=$2',[job.id,job.claim_token]));
   delivered++;
  }catch(error){
   const attempt=Number(job.attempts),message=error instanceof Error?error.message:'email delivery failed';
   const delaySeconds=Math.min(21600,30*2**Math.min(attempt-1,10));
   await db.transaction(q=>q(`UPDATE nb.outbox SET claim_token=NULL,claimed_at=NULL,last_error=$3,
    dead_at=CASE WHEN attempts>=8 THEN now() ELSE NULL END,
    available_at=CASE WHEN attempts>=8 THEN available_at ELSE now()+make_interval(secs=>$4) END
    WHERE id=$1 AND claim_token=$2`,[job.id,job.claim_token,message.slice(0,160),delaySeconds]));
  }
 }
 return delivered;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(!process.env.DATABASE_URL)throw Error('The local API runs its own expiry loop; standalone worker mode requires DATABASE_URL');
 const {connect}=await import('./db.js');
 const db=await connect({url:process.env.DATABASE_URL});
 let running=false;
 const run=async()=>{if(running)return;running=true;try{await releaseExpiredOrders(db);await deliverOrderEmails(db);}catch(error){console.error('Commerce worker failed',error);}finally{running=false;}};
 const timer=setInterval(run,15000);timer.unref();await run();
 const stop=async()=>{clearInterval(timer);await db.close();process.exit(0);};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
