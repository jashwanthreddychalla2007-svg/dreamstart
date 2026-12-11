import 'reflect-metadata';
import { Body, Controller, Delete, Get, HttpException, Module, Post, Put, Query, Req, Res, UnauthorizedException, RawBodyRequest } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { type Database, asCustomer } from './db.js';
import { guestIdentity,identity } from './auth.js';
import { linesSchema,locations,products } from './catalogue.js';
import {configuredKey,createRazorpayOrder,createRazorpayRefund,getRazorpayPayment,verifyCheckout,verifyWebhook} from './payments.js';
import {releaseExpiredOrders} from './worker.js';

function localMinute(now:Date,tz:string){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:tz,hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).formatToParts(now);
 const hour=Number(parts.find(p=>p.type==='hour')?.value),minute=Number(parts.find(p=>p.type==='minute')?.value);
 return hour*60+minute;
}
function minuteOfDay(value:string){const [hour,minute]=value.split(':').map(Number);return hour*60+minute;}
function handoverKey(){
 const secret=process.env.NIGHTBITE_HANDOVER_SECRET;
 if(!secret||secret.length<32)throw new HttpException('Delivery handover is not configured.',503);
 return createHash('sha256').update(secret).digest();
}
function createHandoverCode(deliveryId:string){
 const code=String(randomInt(0,1_000_000)).padStart(6,'0'),key=handoverKey(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 const encrypted=Buffer.concat([cipher.update(code,'utf8'),cipher.final()]);
 return {code,hash:createHmac('sha256',key).update(deliveryId+':'+code).digest('hex'),ciphertext:[iv,cipher.getAuthTag(),encrypted].map(x=>x.toString('base64url')).join('.')};
}
function revealHandoverCode(deliveryId:string,ciphertext:string){
 const [iv,tag,encrypted]=ciphertext.split('.').map(x=>Buffer.from(x,'base64url'));
 if(!iv||!tag||!encrypted)throw new HttpException('Delivery code is unavailable.',503);
 const decipher=createDecipheriv('aes-256-gcm',handoverKey(),iv);decipher.setAuthTag(tag);
 return Buffer.concat([decipher.update(encrypted),decipher.final()]).toString('utf8');
}
function matchesHandoverCode(deliveryId:string,code:string,hash:string){
 const expected=Buffer.from(hash,'hex'),actual=createHmac('sha256',handoverKey()).update(deliveryId+':'+code).digest();
 return expected.length===actual.length&&timingSafeEqual(expected,actual);
}
async function notifyOrder(q:any,orderId:string,kind:string,title:string,body:string){
 await q(`INSERT INTO nb.notifications(subject,order_id,kind,title,body)
   SELECT subject,id,$2,$3,$4 FROM nb.orders WHERE id=$1`,[orderId,kind,title,body]);
}
async function quoteCoupon(q:any,input:{zone:string,code:string,subtotal:number,subject?:string}){
 const coupon=(await q(`SELECT id,discount_bps,max_discount_paise,min_subtotal_paise,starts_at,ends_at,max_redemptions,redemptions
   FROM nb.coupons WHERE zone_id=$1 AND code=$2 AND enabled FOR UPDATE`,[input.zone,input.code]))[0];
 if(!coupon||new Date(coupon.starts_at).getTime()>Date.now()||new Date(coupon.ends_at).getTime()<=Date.now())throw new HttpException('This offer is unavailable or expired.',409);
 if(input.subtotal<Number(coupon.min_subtotal_paise))throw new HttpException('Your items total does not meet this offer’s minimum.',409);
 if(coupon.max_redemptions!==null&&Number(coupon.redemptions)>=Number(coupon.max_redemptions))throw new HttpException('This offer has reached its redemption limit.',409);
 if(input.subject&&(await q(`SELECT order_id FROM nb.coupon_redemptions WHERE coupon_id=$1 AND subject=$2 AND state IN ('reserved','used')`,[coupon.id,input.subject]))[0])throw new HttpException('This account has already used this offer.',409);
 const amount=Math.min(Number(coupon.max_discount_paise),Math.floor(input.subtotal*Number(coupon.discount_bps)/10000));
 if(amount<1)throw new HttpException('This offer does not apply to the current basket.',409);
 return {coupon,amount};
}
async function releaseReservation(q:any,orderId:string){
 const holds=await q('SELECT batch_id,qty FROM nb.holds WHERE order_id=$1 AND released_at IS NULL AND consumed_at IS NULL FOR UPDATE',[orderId]);
 for(const hold of holds){
  const changed=await q('UPDATE nb.batches SET held=held-$1 WHERE id=$2 AND held >= $1 RETURNING id',[hold.qty,hold.batch_id]);
  if(!changed[0])throw new Error('Reserved inventory counters are inconsistent');
  await q('UPDATE nb.holds SET released_at=now() WHERE order_id=$1 AND batch_id=$2',[orderId,hold.batch_id]);
 }
 const coupons=await q("UPDATE nb.coupon_redemptions SET state='released' WHERE order_id=$1 AND state='reserved' RETURNING coupon_id",[orderId]);
 for(const coupon of coupons)await q('UPDATE nb.coupons SET redemptions=greatest(0,redemptions-1) WHERE id=$1',[coupon.coupon_id]);
}
export function isOpenNow(now:Date,opens:string,closes:string,tz:string){
 const start=minuteOfDay(opens),end=minuteOfDay(closes);
 if(start===end)return true;
 const current=localMinute(now,tz);
 return start<end?current>=start&&current<end:current>=start||current<end;
}

export async function applyCapturedPayment(db:Database,input:{eventId:string,paymentId:string,providerOrder:string,amount:number,currency:string}){
 return db.transaction(async q=>{
  const previous=(await q('SELECT order_id,amount,currency,disposition FROM nb.payment_events WHERE provider_payment=$1 OR provider_event_id=$2',[input.paymentId,input.eventId]))[0];
  if(previous)return {state:previous.disposition==='captured'?'paid':previous.disposition,duplicate:true};
  const order=(await q(`SELECT id,total,state,provider_order,(expires_at>now()) AS unexpired FROM nb.orders
   WHERE provider_order=$1 FOR UPDATE`,[input.providerOrder]))[0];
  if(!order){
   await q(`INSERT INTO nb.payment_events(provider_payment,provider_event_id,order_id,amount,currency,disposition)
    VALUES($1,$2,NULL,$3,$4,'unmatched') ON CONFLICT DO NOTHING`,[input.paymentId,input.eventId,input.amount,input.currency]);
   return {state:'unmatched',duplicate:false};
  }
  const valid=order.state==='awaiting_payment'&&order.unexpired
   &&Number(order.total)===input.amount&&input.currency==='INR'&&order.provider_order===input.providerOrder;
  if(!valid){
   if(order.state!=='payment_review')await q("UPDATE nb.orders SET state='payment_review' WHERE id=$1",[order.id]);
   await q(`INSERT INTO nb.payment_events(provider_payment,provider_event_id,order_id,amount,currency,disposition)
    VALUES($1,$2,$3,$4,$5,'review') ON CONFLICT DO NOTHING`,[input.paymentId,input.eventId,order.id,input.amount,input.currency]);
   await q("INSERT INTO nb.events(order_id,event) VALUES($1,'payment_requires_review')",[order.id]);
   return {state:'payment_review',duplicate:false};
  }
  const holds=await q(`SELECT h.batch_id,h.qty,b.quarantined FROM nb.holds h JOIN nb.batches b ON b.id=h.batch_id WHERE h.order_id=$1
   AND h.released_at IS NULL AND h.consumed_at IS NULL FOR UPDATE OF h,b`,[order.id]);
  if(!holds.length||holds.some(h=>h.quarantined)){
   await q("UPDATE nb.orders SET state='payment_review' WHERE id=$1",[order.id]);
   await q(`INSERT INTO nb.payment_events(provider_payment,provider_event_id,order_id,amount,currency,disposition)
    VALUES($1,$2,$3,$4,$5,'review') ON CONFLICT DO NOTHING`,[input.paymentId,input.eventId,order.id,input.amount,input.currency]);
   await q("INSERT INTO nb.events(order_id,event) VALUES($1,'payment_requires_review')",[order.id]);
   return {state:'payment_review',duplicate:false};
  }
  for(const hold of holds){
   const changed=await q('UPDATE nb.batches SET held=held-$1,on_hand=on_hand-$1 WHERE id=$2 AND held >= $1 AND on_hand >= $1 RETURNING id',[hold.qty,hold.batch_id]);
   if(!changed[0])throw new Error('Reserved inventory counters are inconsistent');
   await q('UPDATE nb.holds SET consumed_at=now() WHERE order_id=$1 AND batch_id=$2',[order.id,hold.batch_id]);
  }
  await q("UPDATE nb.orders SET state='paid',provider_payment=$2 WHERE id=$1",[order.id,input.paymentId]);
  await q("UPDATE nb.coupon_redemptions SET state='used' WHERE order_id=$1 AND state='reserved'",[order.id]);
  await q(`INSERT INTO nb.payment_events(provider_payment,provider_event_id,order_id,amount,currency,disposition)
   VALUES($1,$2,$3,$4,$5,'captured') ON CONFLICT DO NOTHING`,[input.paymentId,input.eventId,order.id,input.amount,input.currency]);
  await q("INSERT INTO nb.events(order_id,event) VALUES($1,'payment_captured'),($1,'order_paid')",[order.id]);
  await notifyOrder(q,order.id,'order_paid','Payment confirmed','Your payment is confirmed and the seller is preparing your order.');
  await q("INSERT INTO nb.outbox(order_id,kind) VALUES($1,'order_paid') ON CONFLICT DO NOTHING",[order.id]);
  return {state:'paid',duplicate:false};
 });
}

export async function applyRefundEvent(db:Database,input:{eventId:string,refundId:string,paymentId:string,amount:number,status:'pending'|'processed'|'failed'}){
 return db.transaction(async q=>{
  const prior=(await q('SELECT provider_refund,status FROM nb.refund_webhook_events WHERE provider_event_id=$1',[input.eventId]))[0];
  if(prior)return {state:prior.status,duplicate:true};
  const refund=(await q('SELECT id,order_id,provider_payment,amount,state FROM nb.refunds WHERE provider_refund=$1 FOR UPDATE',[input.refundId]))[0];
  if(!refund){
   await q('INSERT INTO nb.refund_webhook_events(provider_event_id,refund_id,provider_refund,status) VALUES($1,NULL,$2,$3) ON CONFLICT DO NOTHING',[input.eventId,input.refundId,input.status]);
   return {state:'unmatched',duplicate:false};
  }
  if(refund.provider_payment!==input.paymentId||Number(refund.amount)!==input.amount){
   await q("UPDATE nb.refunds SET state='reconciliation',updated_at=now() WHERE id=$1 AND state NOT IN ('processed','failed','rejected')",[refund.id]);
   await q('INSERT INTO nb.refund_webhook_events(provider_event_id,refund_id,provider_refund,status) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[input.eventId,refund.id,input.refundId,'mismatch']);
   return {state:'review',duplicate:false};
  }
  const terminal=['processed','failed'].includes(refund.state),state=terminal?refund.state:input.status;
  if(!terminal)await q('UPDATE nb.refunds SET state=$2,provider_status=$2,updated_at=now() WHERE id=$1',[refund.id,state]);
  await q('INSERT INTO nb.refund_webhook_events(provider_event_id,refund_id,provider_refund,status) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[input.eventId,refund.id,input.refundId,input.status]);
  if(!terminal)await q('INSERT INTO nb.events(order_id,event) VALUES($1,$2)',[refund.order_id,'refund_'+input.status]);
  if(!terminal)await notifyOrder(q,refund.order_id,'refund_'+input.status,'Refund '+input.status,'Your refund status is '+input.status+'.');
  return {state,duplicate:false};
 });
}

export async function application(db:Database, localGuest:boolean,guestCheckout=localGuest||process.env.GUEST_CHECKOUT_ENABLED==='true'){
 async function subject(req:Request,res:Response){
   if(req.headers.authorization){
    const id=(await identity(req.headers.authorization)).id;
    if((await db.transaction(q=>q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[id])))[0])throw new UnauthorizedException('This account is no longer active.');
    return id;
   }
   if(!guestCheckout)return (await identity(undefined)).id;
   const guest=guestIdentity(req.headers.cookie);
   res.cookie('nb_guest',guest.token,{httpOnly:true,sameSite:'strict',secure:!localGuest,maxAge:7*86400000,path:'/'});
   return guest.id;
 }
  async function paymentHandoff(token:string,allowComplete=false){
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new HttpException('Payment link is invalid or expired.',404);
    const tokenHash=createHash('sha256').update(token).digest('hex');
    const row=(await db.transaction(q=>q(`SELECT h.id,h.order_id,h.expires_at,h.used_at,o.state,o.total,o.currency,o.provider_order
     FROM nb.payment_handoffs h JOIN nb.orders o ON o.id=h.order_id WHERE h.token_hash=$1
     AND ((h.expires_at>now() AND h.used_at IS NULL AND o.state='awaiting_payment')
       OR ($2::boolean AND o.state IN ('paid','delivered','payment_review')))`,[tokenHash,allowComplete])))[0];
    if(!row)throw new HttpException('Payment link is invalid or expired.',404);
    return row;
  }
 @Controller('api/v1')
 class Api {
   @Get('health') async health(){ await db.transaction(q=>q('SELECT 1')); return {status:'ok',commercial:false}; }
   @Get('locations') areas(){return locations(db);}
   @Get('products') catalogue(@Query('zone') zone:string,@Query('q') search=''){return products(db,zone,search);}
   @Get('cart') async cart(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return asCustomer(db,id,async q=>(await q('SELECT lines FROM nb.carts WHERE subject=$1',[id]))[0]??{lines:[]});
   }
   @Put('cart') async updateCart(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res);
      const {lines}=z.object({lines:linesSchema}).strict().parse(body);
      return asCustomer(db,id,async q=>(await q(`INSERT INTO nb.carts(subject,lines) VALUES($1,$2)
       ON CONFLICT(subject) DO UPDATE SET lines=excluded.lines,updated_at=now() RETURNING lines`,[id,JSON.stringify(lines)]))[0]);
   }
   @Post('cart/merge') async mergeGuestCart(@Req() req:Request){
      const user=(await identity(req.headers.authorization)).id;
      if((await db.transaction(q=>q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[user])))[0])throw new UnauthorizedException('This account is no longer active.');
      const guestCookie=req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>/^nb_guest=[a-f0-9]{64}$/.test(c));
      if(!guestCookie)return {merged:false};
      const guest=guestIdentity(guestCookie).id;
      if(guest===user)return {merged:false};
      return db.transaction(async q=>{
       const [guestCart]=await q('SELECT lines FROM nb.carts WHERE subject=$1',[guest]);
       const [userCart]=await q('SELECT lines FROM nb.carts WHERE subject=$1',[user]);
       const merged=new Map<string,number>();
       for(const line of [...(userCart?.lines??[]),...(guestCart?.lines??[])])merged.set(line.id,Math.min(30,(merged.get(line.id)??0)+line.qty));
       const lines=[...merged].map(([product,qty])=>({id:product,qty}));
       if(lines.length)await q(`INSERT INTO nb.carts(subject,lines) VALUES($1,$2) ON CONFLICT(subject)
        DO UPDATE SET lines=excluded.lines,updated_at=now()`,[user,JSON.stringify(lines)]);
       await q('DELETE FROM nb.carts WHERE subject=$1',[guest]);
       await q(`INSERT INTO nb.favorites(subject,variant_id) SELECT $1,variant_id FROM nb.favorites WHERE subject=$2
        ON CONFLICT DO NOTHING`,[user,guest]);
       await q('DELETE FROM nb.favorites WHERE subject=$1',[guest]);
       return {merged:true,lines};
      });
   }
   @Get('favorites') async favorites(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return asCustomer(db,id,q=>q('SELECT variant_id AS id FROM nb.favorites WHERE subject=$1 ORDER BY created_at DESC LIMIT 100',[id]));
   }
   @Put('favorites') async updateFavorites(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res);
      const favorites=z.array(z.uuid()).max(100).refine(values=>new Set(values).size===values.length).parse((body as any)?.favorites);
      return asCustomer(db,id,async q=>{
       const found=favorites.length?await q('SELECT id FROM nb.variants WHERE id=ANY($1::uuid[]) AND published',[favorites]):[];
       if(found.length!==favorites.length)throw new HttpException('One or more saved products are no longer available.',409);
       await q('DELETE FROM nb.favorites WHERE subject=$1',[id]);
       for(const product of favorites)await q('INSERT INTO nb.favorites(subject,variant_id) VALUES($1,$2)',[id,product]);
       return favorites;
      });
   }
   @Get('preferences') async prefs(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return asCustomer(db,id,async q=>(await q('SELECT theme,marketing,transactional FROM nb.preferences WHERE subject=$1',[id]))[0]??{theme:'system',marketing:false,transactional:true});
   }
   @Put('preferences') async preference(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res); const p=z.object({theme:z.enum(['system','midnight','modern']),marketing:z.boolean(),transactional:z.boolean()}).strict().parse(body);
      return asCustomer(db,id,async q=>(await q(`INSERT INTO nb.preferences(subject,theme,marketing,transactional) VALUES($1,$2,$3,$4)
        ON CONFLICT(subject) DO UPDATE SET theme=excluded.theme,marketing=excluded.marketing,transactional=excluded.transactional
        RETURNING theme,marketing,transactional`,[id,p.theme,p.marketing,p.transactional]))[0]);
   }
   @Post('requests') async request(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res);
      const input=z.object({kind:z.enum(['support','deletion','export','correction']),message:z.string().trim().min(1).max(1500),zone:z.uuid().optional(),orderId:z.uuid().optional()}).strict().parse(body);
      if(['deletion','export','correction'].includes(input.kind)&&!req.headers.authorization)throw new UnauthorizedException('Sign in to submit a verified privacy request.');
      return db.transaction(async q=>{
       let zoneId=input.zone??null;
       if(zoneId&&!(await q('SELECT id FROM nb.zones WHERE id=$1',[zoneId]))[0])throw new HttpException('Choose a valid service area.',400);
       if(input.orderId){
        const order=(await q('SELECT id,zone_id FROM nb.orders WHERE id=$1 AND subject=$2',[input.orderId,id]))[0];
        if(!order)throw new HttpException('Order not found.',404);
        if(zoneId&&zoneId!==order.zone_id)throw new HttpException('The order does not belong to this service area.',400);
        zoneId=order.zone_id;
       }
       return (await q(`INSERT INTO nb.requests(subject,kind,message,zone_id,order_id,due_at)
        VALUES($1,$2,$3,$4,$5,now()+interval '48 hours') RETURNING id,kind,state,message,reply,created_at,updated_at,due_at`,[id,input.kind,input.message,zoneId,input.orderId??null]))[0];
      });
   }
   @Get('requests') async requests(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return asCustomer(db,id,q=>q('SELECT id,kind,state,message,reply,created_at,updated_at,due_at FROM nb.requests WHERE subject=$1 ORDER BY created_at DESC LIMIT 50',[id]));
   }
   @Get('privacy/export') async privacyExport(@Req() req:Request){
      const id=(await identity(req.headers.authorization)).id;
      if((await db.transaction(q=>q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[id])))[0])throw new UnauthorizedException('This account is no longer active.');
      const identityUrl=process.env.SUPABASE_URL,publishableKey=process.env.SUPABASE_PUBLISHABLE_KEY;
      if(!identityUrl||!publishableKey)throw new HttpException('Account export is waiting for identity provider configuration.',503);
      let accountResponse:Awaited<ReturnType<typeof fetch>>;
      try{accountResponse=await fetch(new URL('/auth/v1/user',identityUrl),{headers:{apikey:publishableKey,Authorization:req.headers.authorization!},cache:'no-store',signal:AbortSignal.timeout(10000)});}
      catch{throw new HttpException('Account details are temporarily unavailable. Retry the export shortly.',503);}
      if(!accountResponse.ok)throw new HttpException('Account details could not be verified for export.',503);
      const account=await accountResponse.json() as {id?:string,email?:string|null,phone?:string|null,created_at?:string,user_metadata?:unknown};
      return asCustomer(db,id,async q=>({
       exported_at:new Date().toISOString(),
       identity:{id:account.id??id,email:account.email??null,phone:account.phone??null,created_at:account.created_at??null,user_metadata:account.user_metadata??{}},
       preferences:(await q('SELECT theme,marketing,transactional FROM nb.preferences WHERE subject=$1',[id]))[0]??null,
       cart:(await q('SELECT lines,updated_at FROM nb.carts WHERE subject=$1',[id]))[0]??{lines:[]},
       favorites:await q('SELECT variant_id,created_at FROM nb.favorites WHERE subject=$1 ORDER BY created_at DESC',[id]),
       orders:await q(`SELECT o.id,o.state,o.subtotal,o.discount_paise,o.fee,o.tax_paise,o.coupon_code,o.total,o.currency,o.created_at,
        coalesce((SELECT jsonb_agg(jsonb_build_object('name',i.name,'unit_paise',i.unit_paise,'qty',i.qty) ORDER BY i.name) FROM nb.items i WHERE i.order_id=o.id),'[]'::jsonb) AS items,
        coalesce((SELECT jsonb_agg(jsonb_build_object('seller_id',g.seller_id,'state',g.state) ORDER BY g.seller_id) FROM nb.groups g WHERE g.order_id=o.id),'[]'::jsonb) AS groups,
        coalesce((SELECT jsonb_agg(jsonb_build_object('event',e.event,'created_at',e.created_at) ORDER BY e.created_at) FROM nb.events e WHERE e.order_id=o.id),'[]'::jsonb) AS events,
        coalesce((SELECT jsonb_agg(jsonb_build_object('amount',r.amount,'state',r.state,'created_at',r.created_at,'updated_at',r.updated_at) ORDER BY r.created_at) FROM nb.refunds r WHERE r.order_id=o.id),'[]'::jsonb) AS refunds,
        (SELECT jsonb_build_object('state',d.state,'created_at',d.created_at,'assigned_at',d.assigned_at,'picked_up_at',d.picked_up_at,'delivered_at',d.delivered_at) FROM nb.deliveries d WHERE d.order_id=o.id) AS delivery
        FROM nb.orders o WHERE o.subject=$1 ORDER BY o.created_at DESC`,[id]),
       requests:await q('SELECT id,kind,state,message,reply,order_id,created_at,updated_at,due_at FROM nb.requests WHERE subject=$1 ORDER BY created_at DESC',[id]),
       notifications:await q('SELECT id,order_id,kind,title,body,read_at,created_at FROM nb.notifications WHERE subject=$1 ORDER BY created_at DESC',[id])
      }));
   }
   @Get('notifications') async notifications(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return db.transaction(q=>q('SELECT id,order_id,kind,title,body,read_at,created_at FROM nb.notifications WHERE subject=$1 ORDER BY created_at DESC LIMIT 100',[id]));
   }
   @Put('notifications/:id/read') async markNotificationRead(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res),notificationId=z.uuid().parse(req.params.id);
      const row=(await db.transaction(q=>q('UPDATE nb.notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND subject=$2 RETURNING id,read_at',[notificationId,id])))[0];
      if(!row)throw new HttpException('Notification not found.',404);
      return row;
   }
   @Post('coupons/quote') async couponQuote(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res),input=z.object({zone:z.uuid(),code:z.string().trim().toUpperCase().min(3).max(32),subtotal:z.number().int().positive()}).strict().parse(body);
      return db.transaction(async q=>{
       const zone=(await q('SELECT delivery_paise,tax_bps,tax_terms_ref,enabled FROM nb.zones WHERE id=$1',[input.zone]))[0];
       if(!zone?.enabled)throw new HttpException('This service area is closed.',409);
       if(!zone.tax_terms_ref)throw new HttpException('Pricing tax terms are not configured for this location.',503);
       const {coupon,amount}=await quoteCoupon(q,{...input,subject:id});
       const tax=Math.round((input.subtotal-amount)*Number(zone.tax_bps)/10000);
       return {code:input.code,discount_paise:amount,tax_paise:tax,total_paise:input.subtotal-amount+Number(zone.delivery_paise)+tax,coupon_id:coupon.id};
      });
   }
   @Post('checkout') async checkout(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res);
      const input=z.object({key:z.uuid(),zone:z.uuid(),point:z.uuid(),lines:linesSchema,expected:z.number().int().positive(),couponCode:z.string().trim().toUpperCase().min(3).max(32).optional()}).strict().parse(body);
      return db.transaction(async q=>{
        const fingerprint=JSON.stringify({zone:input.zone,point:input.point,lines:input.lines,expected:input.expected,couponCode:input.couponCode??null});
        const existing=await q('SELECT id,state,total,currency,created_at,fingerprint FROM nb.orders WHERE subject=$1 AND key=$2',[id,input.key]);
        if(existing[0]) {if(existing[0].fingerprint!==fingerprint)throw new HttpException('This checkout key was already used for different order details.',409);res.status(200);delete existing[0].fingerprint;return existing[0];}
        const zone=(await q('SELECT id,delivery_paise,min_paise,tax_bps,tax_terms_ref,enabled,opens,closes,tz FROM nb.zones WHERE id=$1',[input.zone]))[0];
        if(!zone?.enabled) throw new HttpException('This service area is closed.',409);
        if(!zone.tax_terms_ref||!(await q('SELECT id FROM nb.commission_terms WHERE zone_id=$1 AND effective_from<=now() ORDER BY effective_from DESC LIMIT 1',[input.zone]))[0])throw new HttpException('Approved pricing and commission terms are not configured for this location.',503);
        if(!isOpenNow(new Date(),zone.opens,zone.closes,zone.tz)) throw new HttpException('Ordering is outside this location’s service hours.',409);
        if(!(await q('SELECT id FROM nb.points WHERE id=$1 AND zone_id=$2 AND approved',[input.point,input.zone]))[0]) throw new HttpException('Choose an approved handover point.',400);
        const ids=input.lines.map(line=>line.id);
        const found=await q("SELECT v.id,v.seller_id,v.name,v.price_paise,v.published,s.zone_id,s.source FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=ANY($1::uuid[]) AND s.zone_id=$2 AND s.enabled AND s.verification_state='approved' AND v.published",[ids,input.zone]);
        if(found.length!==ids.length) throw new HttpException('One or more products are unavailable.',409);
        if(new Set(found.filter(row=>row.source==='canteen').map(row=>row.seller_id)).size>1) throw new HttpException('Choose items from one canteen per order.',409);
        if(new Set(found.map(row=>row.seller_id)).size>2) throw new HttpException('An order can include products from up to two pickup points.',409);
        const subtotal=found.reduce((sum,row)=>sum+Number(row.price_paise)*(input.lines.find(line=>line.id===row.id)?.qty??0),0);
        if(subtotal<Number(zone.min_paise)) throw new HttpException('Your basket is below this location’s minimum order.',409);
        let coupon:any=null,discount=0;
        if(input.couponCode){const quoted=await quoteCoupon(q,{zone:input.zone,code:input.couponCode,subtotal,subject:id});coupon=quoted.coupon;discount=quoted.amount;}
        const tax=Math.round((subtotal-discount)*Number(zone.tax_bps)/10000),total=subtotal-discount+Number(zone.delivery_paise)+tax;
        if(total!==input.expected) throw new HttpException('Prices changed. Review your cart again.',409);
        const [order]=await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,discount_paise,tax_paise,coupon_code,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '10 minutes') RETURNING id,state,total,currency,created_at`,
          [id,input.key,fingerprint,input.zone,input.point,subtotal,zone.delivery_paise,discount,tax,input.couponCode??null]);
        if(coupon){
         await q("INSERT INTO nb.coupon_redemptions(coupon_id,order_id,subject,amount_paise) VALUES($1,$2,$3,$4)",[coupon.id,order.id,id,discount]);
         await q('UPDATE nb.coupons SET redemptions=redemptions+1 WHERE id=$1',[coupon.id]);
        }
        for(const row of found){
          const qty=input.lines.find(line=>line.id===row.id)!.qty;
          const batches=await q('SELECT id,on_hand,held FROM nb.batches WHERE variant_id=$1 AND NOT quarantined AND expires_at>now() AND on_hand>held ORDER BY expires_at,id FOR UPDATE',[row.id]);
          let remaining=qty;
          for(const batch of batches){
            if(remaining<=0)break;
            const take=Math.min(remaining,Number(batch.on_hand)-Number(batch.held));
            if(take<=0)continue;
            await q('UPDATE nb.batches SET held=held+$1 WHERE id=$2',[take,batch.id]);
            await q('INSERT INTO nb.holds(order_id,batch_id,qty) VALUES($1,$2,$3)',[order.id,batch.id,take]);
            remaining-=take;
          }
          if(remaining>0)throw new HttpException('Stock changed. Review your cart again.',409);
          await q('INSERT INTO nb.items(order_id,variant_id,seller_id,name,unit_paise,qty) VALUES($1,$2,$3,$4,$5,$6)',[order.id,row.id,row.seller_id,row.name,row.price_paise,qty]);
          await q('INSERT INTO nb.groups(order_id,seller_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[order.id,row.seller_id]);
        }
        await q("INSERT INTO nb.events(order_id,event) VALUES($1,'order_placed'),($1,'inventory_reserved')",[order.id]);
        await q("INSERT INTO nb.outbox(order_id,kind) VALUES($1,'order_created')",[order.id]);
        return order;
      });
   }
   @Get('orders') async orders(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res);
      return asCustomer(db,id,q=>q('SELECT id,state,total,currency,created_at,provider_order FROM nb.orders WHERE subject=$1 ORDER BY created_at DESC LIMIT 50',[id]));
   }
   @Get('orders/:id') async order(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res); const orderId=z.uuid().parse(req.params.id);
      return asCustomer(db,id,async q=>{
        const order=(await q('SELECT id,state,total,currency,created_at,provider_order,subtotal,discount_paise,fee,tax_paise,coupon_code FROM nb.orders WHERE id=$1 AND subject=$2',[orderId,id]))[0];
        if(!order) throw new HttpException('Order not found.',404);
        const events=await q('SELECT event,created_at FROM nb.events WHERE order_id=$1 ORDER BY created_at',[orderId]);
        const items=await q('SELECT name,unit_paise,qty FROM nb.items WHERE order_id=$1 ORDER BY name',[orderId]);
        const groups=await q('SELECT seller_id,state FROM nb.groups WHERE order_id=$1 ORDER BY seller_id',[orderId]);
        const refunds=await q('SELECT id,amount,state,created_at,updated_at FROM nb.refunds WHERE order_id=$1 ORDER BY created_at',[orderId]);
        const delivery=(await q('SELECT state,created_at,assigned_at,picked_up_at,delivered_at FROM nb.deliveries WHERE order_id=$1',[orderId]))[0]??null;
        return {...order,events,items,groups,refunds,delivery};
      });
   }
   @Post('orders/:id/cancel') async cancelOrder(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res),orderId=z.uuid().parse(req.params.id);
      return db.transaction(async q=>{
       const order=(await q('SELECT id,state,total,provider_payment,zone_id FROM nb.orders WHERE id=$1 AND subject=$2 FOR UPDATE',[orderId,id]))[0];
       if(!order)throw new HttpException('Order not found.',404);
       if(order.state==='awaiting_payment'){
        await releaseReservation(q,orderId);
        await q("UPDATE nb.orders SET state='cancelled' WHERE id=$1",[orderId]);
        await q('UPDATE nb.payment_handoffs SET used_at=coalesce(used_at,now()) WHERE order_id=$1',[orderId]);
        await q("INSERT INTO nb.events(order_id,event) VALUES($1,'order_cancelled')",[orderId]);
        await notifyOrder(q,orderId,'order_cancelled','Reservation cancelled','Your unpaid reservation has been cancelled and its stock hold released.');
        return {id:orderId,state:'cancelled',refundState:null};
       }
       if(order.state!=='paid'||!order.provider_payment)throw new HttpException('This order can no longer be cancelled from the app. Contact support for help.',409);
       const groups=await q('SELECT state FROM nb.groups WHERE order_id=$1 FOR UPDATE',[orderId]);
       if(!groups.length||groups.some(group=>group.state!=='waiting'))throw new HttpException('A seller has started reviewing this order. Contact support to request cancellation.',409);
       const existing=(await q("SELECT id FROM nb.refunds WHERE order_id=$1 AND state NOT IN ('failed','rejected') LIMIT 1",[orderId]))[0];
       if(existing)throw new HttpException('A refund is already under review for this order.',409);
       await q(`INSERT INTO nb.refunds(order_id,provider_payment,amount,reason,requested_by)
        VALUES($1,$2,$3,'Customer cancelled before seller acceptance',$4)`,[orderId,order.provider_payment,order.total,id]);
       await q("UPDATE nb.orders SET state='cancelled' WHERE id=$1",[orderId]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'order_cancelled'),($1,'refund_requested')",[orderId]);
       await notifyOrder(q,orderId,'order_cancelled','Cancellation requested','Your order was cancelled before seller acceptance. The full refund is awaiting finance review.');
       return {id:orderId,state:'cancelled',refundState:'requested'};
      });
   }
   @Get('orders/:id/handover-code') async handoverCode(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res),orderId=z.uuid().parse(req.params.id);
      const delivery=(await db.transaction(q=>q(`SELECT d.id,d.state,d.handover_ciphertext FROM nb.deliveries d
       JOIN nb.orders o ON o.id=d.order_id WHERE d.order_id=$1 AND o.subject=$2`,[orderId,id])))[0];
      if(!delivery)throw new HttpException('Delivery is not assigned yet.',404);
      if(!['assigned','picked_up'].includes(delivery.state))throw new HttpException('The handover code is available after a rider is assigned.',409);
      return {code:revealHandoverCode(delivery.id,delivery.handover_ciphertext)};
   }
   @Post('orders/:id/payment-handoff') async createPaymentHandoff(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res),orderId=z.uuid().parse(req.params.id),token=randomBytes(32).toString('base64url'),tokenHash=createHash('sha256').update(token).digest('hex');
      const order=(await db.transaction(q=>q('SELECT id,state,expires_at FROM nb.orders WHERE id=$1 AND subject=$2',[orderId,id])))[0];
      if(!order)throw new HttpException('Order not found.',404);
      if(order.state!=='awaiting_payment'||new Date(order.expires_at).getTime()<=Date.now())throw new HttpException('This reservation is no longer payable.',409);
      const [handoff]=await db.transaction(q=>q(`INSERT INTO nb.payment_handoffs(order_id,subject,token_hash,expires_at)
       VALUES($1,$2,$3,least($4::timestamptz,now()+interval '15 minutes')) RETURNING expires_at`,[orderId,id,tokenHash,order.expires_at]));
      return {ticket:token,expires_at:handoff.expires_at};
   }
   @Get('payment-handoffs/:ticket') async readPaymentHandoff(@Req() req:Request){
      const handoff=await paymentHandoff(z.string().parse(req.params.ticket),true);
      const items=await db.transaction(q=>q('SELECT name,unit_paise,qty FROM nb.items WHERE order_id=$1 ORDER BY name',[handoff.order_id]));
      return {orderId:handoff.order_id,state:handoff.state,total:handoff.total,currency:handoff.currency,providerOrder:handoff.provider_order,expiresAt:handoff.expires_at,items};
   }
   @Post('orders/:id/payment') async payment(@Req() req:Request,@Res({passthrough:true}) res:Response){
      const id=await subject(req,res),orderId=z.uuid().parse(req.params.id);
      if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET)throw new HttpException('Test payment provider is not configured.',503);
      let prepared=await db.transaction(async q=>{
        const order=(await q(`SELECT id,total,state,provider_order,provider_state,(expires_at>now()) AS unexpired FROM nb.orders
          WHERE id=$1 AND subject=$2`,[orderId,id]))[0];
        if(!order)throw new HttpException('Order not found.',404);
        if(order.state!=='awaiting_payment'||!order.unexpired)throw new HttpException('This order is no longer payable.',409);
        if(order.provider_state==='ready'&&order.provider_order)return {order,create:false};
        if(order.provider_state!=='none')throw new HttpException('Payment setup is being reconciled. Try again shortly or contact support.',409);
        const [claimed]=await q(`UPDATE nb.orders SET provider_state='creating',provider_receipt=id
          WHERE id=$1 AND provider_state='none' RETURNING id`,[orderId]);
        if(!claimed)throw new HttpException('Payment setup is being reconciled. Try again shortly.',409);
        return {order,create:true};
      });
      if(prepared.create){
        let remote;
        try{remote=await createRazorpayOrder({receipt:orderId,orderId,amount:Number(prepared.order.total)});}
        catch{await db.transaction(q=>q("UPDATE nb.orders SET provider_state='review' WHERE id=$1 AND provider_state='creating'",[orderId]));throw new HttpException('Payment setup needs reconciliation. Contact support before retrying.',503);}
        if(!remote.id||remote.amount!==Number(prepared.order.total)||remote.currency!=='INR'||remote.status!=='created'){
          await db.transaction(q=>q("UPDATE nb.orders SET provider_state='review' WHERE id=$1 AND provider_state='creating'",[orderId]));
          throw new HttpException('Payment provider returned an unexpected order. Contact support.',502);
        }
        await db.transaction(q=>q("UPDATE nb.orders SET provider_order=$2,provider_state='ready' WHERE id=$1 AND provider_state='creating'",[orderId,remote.id]));
        prepared={...prepared,order:{...prepared.order,provider_order:remote.id,provider_state:'ready'}};
      }
      if(!prepared.order.provider_order)throw new HttpException('Payment order is unavailable.',503);
      return {key:configuredKey(),orderId:prepared.order.provider_order,amount:Number(prepared.order.total),currency:'INR'};
   }
   @Post('orders/:id/verify-payment') async verifyPayment(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res),orderId=z.uuid().parse(req.params.id);
      const input=z.object({paymentId:z.string().min(1).max(100),providerOrder:z.string().min(1).max(100),signature:z.string().regex(/^[a-f0-9]{64}$/i)}).strict().parse(body);
      const order=(await db.transaction(q=>q('SELECT id,total,state,provider_order FROM nb.orders WHERE id=$1 AND subject=$2',[orderId,id])))[0];
      if(!order)throw new HttpException('Order not found.',404);
      if(!order.provider_order||input.providerOrder!==order.provider_order||!verifyCheckout(order.provider_order,input.paymentId,input.signature))throw new HttpException('Payment confirmation could not be verified.',400);
      let payment;
      try{payment=await getRazorpayPayment(input.paymentId);}catch{throw new HttpException('Payment status is still being confirmed. Refresh this order shortly.',503);}
      if(payment.order_id!==order.provider_order||payment.amount!==Number(order.total)||payment.currency!=='INR')throw new HttpException('Payment details do not match this order.',409);
      if(payment.status!=='captured')throw new HttpException('Payment is not captured yet. Refresh this order shortly.',409);
      const result=await applyCapturedPayment(db,{eventId:'checkout_'+input.paymentId,paymentId:payment.id,providerOrder:payment.order_id,amount:payment.amount,currency:payment.currency});
      return {state:result.state};
   }
   @Post('payment-handoffs/:ticket/payment') async paymentForHandoff(@Req() req:Request){
      const handoff=await paymentHandoff(z.string().parse(req.params.ticket),false);
      if(handoff.used_at||handoff.state!=='awaiting_payment'||new Date(handoff.expires_at).getTime()<=Date.now())throw new HttpException('This payment link is no longer active.',409);
      if(!process.env.RAZORPAY_KEY_ID||!process.env.RAZORPAY_KEY_SECRET)throw new HttpException('Test payment provider is not configured.',503);
      const orderId=handoff.order_id;
      let prepared=await db.transaction(async q=>{
       const order=(await q(`SELECT id,total,state,provider_order,provider_state,(expires_at>now()) AS unexpired FROM nb.orders WHERE id=$1`,[orderId]))[0];
       if(!order||order.state!=='awaiting_payment'||!order.unexpired)throw new HttpException('This reservation is no longer payable.',409);
       if(order.provider_state==='ready'&&order.provider_order)return {order,create:false};
       if(order.provider_state!=='none')throw new HttpException('Payment setup is being reconciled. Refresh this page shortly.',409);
       const [claimed]=await q("UPDATE nb.orders SET provider_state='creating',provider_receipt=id WHERE id=$1 AND provider_state='none' RETURNING id",[orderId]);
       if(!claimed)throw new HttpException('Payment setup is being reconciled. Try again shortly.',409);
       return {order,create:true};
      });
      if(prepared.create){
       let remote;
       try{remote=await createRazorpayOrder({receipt:orderId,orderId,amount:Number(prepared.order.total)});}
       catch{await db.transaction(q=>q("UPDATE nb.orders SET provider_state='review' WHERE id=$1 AND provider_state='creating'",[orderId]));throw new HttpException('Payment setup needs reconciliation. Contact support.',503);}
       if(!remote.id||remote.amount!==Number(prepared.order.total)||remote.currency!=='INR'||remote.status!=='created'){
        await db.transaction(q=>q("UPDATE nb.orders SET provider_state='review' WHERE id=$1 AND provider_state='creating'",[orderId]));throw new HttpException('Payment provider returned an unexpected order.',502);
       }
       await db.transaction(q=>q("UPDATE nb.orders SET provider_order=$2,provider_state='ready' WHERE id=$1 AND provider_state='creating'",[orderId,remote.id]));
       prepared={...prepared,order:{...prepared.order,provider_order:remote.id,provider_state:'ready'}};
      }
      return {key:configuredKey(),orderId:prepared.order.provider_order,amount:Number(prepared.order.total),currency:'INR'};
   }
   @Post('payment-handoffs/:ticket/verify-payment') async verifyHandoffPayment(@Req() req:Request,@Body() body:unknown){
      const handoff=await paymentHandoff(z.string().parse(req.params.ticket),false);
      if(handoff.used_at)throw new HttpException('This payment link has already been completed.',409);
      const orderId=handoff.order_id,input=z.object({paymentId:z.string().min(1).max(100),providerOrder:z.string().min(1).max(100),signature:z.string().regex(/^[a-f0-9]{64}$/i)}).strict().parse(body);
      const order=(await db.transaction(q=>q('SELECT id,total,state,provider_order FROM nb.orders WHERE id=$1',[orderId])))[0];
      if(!order||order.state!=='awaiting_payment')throw new HttpException('This order is no longer payable.',409);
      if(!order.provider_order||input.providerOrder!==order.provider_order||!verifyCheckout(order.provider_order,input.paymentId,input.signature))throw new HttpException('Payment confirmation could not be verified.',400);
      let payment;try{payment=await getRazorpayPayment(input.paymentId);}catch{throw new HttpException('Payment status is still being confirmed. Refresh shortly.',503);}
      if(payment.order_id!==order.provider_order||payment.amount!==Number(order.total)||payment.currency!=='INR')throw new HttpException('Payment details do not match this order.',409);
      if(payment.status!=='captured')throw new HttpException('Payment is not captured yet. Refresh this order shortly.',409);
      const result=await applyCapturedPayment(db,{eventId:'checkout_'+payment.id,paymentId:payment.id,providerOrder:payment.order_id,amount:payment.amount,currency:payment.currency});
      if(result.state==='paid')await db.transaction(q=>q("UPDATE nb.payment_handoffs SET used_at=coalesce(used_at,now()) WHERE order_id=$1",[orderId]));
      return {state:result.state,orderId};
   }
   @Post('payments/webhook') async webhook(@Req() req:RawBodyRequest<Request>){
      const secret=process.env.RAZORPAY_WEBHOOK_SECRET,signature=req.headers['x-razorpay-signature'];
      if(!secret)throw new HttpException('Payment webhook is not configured.',503);
      if(!req.rawBody||typeof signature!=='string'||!verifyWebhook(req.rawBody,signature,secret))throw new HttpException('Invalid webhook signature.',400);
      const eventId=req.headers['x-razorpay-event-id'];
      if(typeof eventId!=='string'||eventId.length<1||eventId.length>200)throw new HttpException('Missing provider event identifier.',400);
      const body=z.object({event:z.string(),payload:z.unknown()}).parse(JSON.parse(req.rawBody.toString('utf8')));
      if(['refund.created','refund.processed','refund.failed'].includes(body.event)){
       const refund=z.object({id:z.string().min(1).max(100),payment_id:z.string().min(1).max(100),amount:z.number().int().positive(),status:z.enum(['pending','processed','failed'])}).parse((body.payload as any)?.refund?.entity);
       const result=await applyRefundEvent(db,{eventId,refundId:refund.id,paymentId:refund.payment_id,amount:refund.amount,status:refund.status});
       return {received:true,state:result.state};
      }
      if(body.event!=='payment.captured')return {received:true,ignored:true};
      const entity=z.object({id:z.string().min(1).max(100),order_id:z.string().min(1).max(100),amount:z.number().int().positive(),currency:z.string(),status:z.literal('captured')}).parse((body.payload as any)?.payment?.entity);
      const result=await applyCapturedPayment(db,{eventId,paymentId:entity.id,providerOrder:entity.order_id,amount:entity.amount,currency:entity.currency});
      return {received:true,state:result.state};
   }
   async staff(req:Request){
      const actor=await identity(req.headers.authorization);
      if((await db.transaction(q=>q('SELECT subject FROM nb.revoked_subjects WHERE subject=$1',[actor.id])))[0])throw new UnauthorizedException('This account is no longer active.');
      if(!actor.mfa)throw new UnauthorizedException('Staff MFA required');
      const memberships=await db.transaction(async q=>{
       const active=await q('SELECT role,zone_id,seller_id FROM nb.memberships WHERE subject=$1',[actor.id]);
       const superAdmins=(process.env.NB_SUPER_ADMIN_SUBJECTS??'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
       if(!superAdmins.includes(actor.id.toLowerCase()))return active;
       const zones=await q('SELECT id AS zone_id FROM nb.zones');
       for(const zone of zones)if(!active.some(m=>m.zone_id===zone.zone_id&&m.role==='admin'))active.push({zone_id:zone.zone_id,role:'admin',seller_id:null});
       return active;
      });
      const broadRoles=['admin','operations'];
      return {actor,memberships,isSuperAdmin:(process.env.NB_SUPER_ADMIN_SUBJECTS??'').split(',').map(x=>x.trim().toLowerCase()).includes(actor.id.toLowerCase()),zoneIds:[...new Set(memberships.map(x=>x.zone_id))],
       broadZoneIds:[...new Set(memberships.filter(x=>broadRoles.includes(x.role)).map(x=>x.zone_id))],
       financeZoneIds:[...new Set(memberships.filter(x=>x.role==='finance'||x.role==='admin').map(x=>x.zone_id))],
       sellerIds:[...new Set(memberships.filter(x=>x.role==='partner').map(x=>x.seller_id))]};
   }
   @Get('staff/scopes') async scopes(@Req() req:Request){return (await this.staff(req)).memberships;}
   @Get('staff/deliveries') async staffDeliveries(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>['operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      const maySeeQueue=zones.length>0,mayRide=memberships.some(m=>m.role==='rider');
      if(!maySeeQueue&&!mayRide)return [];
      return db.transaction(q=>q(`SELECT d.id,d.order_id,d.zone_id,d.point_id,d.rider_subject,d.state,d.created_at,d.assigned_at,d.picked_up_at,
       p.name AS point_name,CASE WHEN d.zone_id=ANY($3::uuid[]) THEN o.total ELSE NULL END AS total,
       CASE WHEN d.zone_id=ANY($3::uuid[]) THEN o.currency ELSE NULL END AS currency,
       coalesce(jsonb_agg(jsonb_build_object('name',i.name,'qty',i.qty)) FILTER(WHERE i.name IS NOT NULL),'[]') AS items
       FROM nb.deliveries d JOIN nb.orders o ON o.id=d.order_id JOIN nb.points p ON p.id=d.point_id
       LEFT JOIN nb.items i ON i.order_id=o.id
       WHERE (d.rider_subject=$1 AND $2) OR (d.rider_subject IS NULL AND d.zone_id=ANY($3::uuid[]))
       GROUP BY d.id,o.id,p.id ORDER BY CASE WHEN d.state='awaiting_assignment' THEN 0 ELSE 1 END,d.created_at LIMIT 100`,[actor.id,mayRide,zones]));
   }
   @Get('staff/riders') async staffRiders(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>['operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      if(!zones.length)throw new UnauthorizedException('Operations access required.');
      return db.transaction(q=>q("SELECT subject,zone_id FROM nb.memberships WHERE zone_id=ANY($1::uuid[]) AND role='rider' ORDER BY zone_id,subject LIMIT 250",[zones]));
   }
   @Post('staff/orders/:id/dispatch') async dispatchOrder(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),orderId=z.uuid().parse(req.params.id);
      const deliveryId=randomUUID();
      return db.transaction(async q=>{
       const order=(await q('SELECT id,state,zone_id,point_id,created_at FROM nb.orders WHERE id=$1 FOR UPDATE',[orderId]))[0];
       if(!order||order.state!=='paid')throw new HttpException('A paid order is required before dispatch.',409);
       if(!memberships.some(m=>m.zone_id===order.zone_id&&['operations','admin'].includes(m.role)))throw new UnauthorizedException('Operations access required for this service area.');
       const groups=await q('SELECT state FROM nb.groups WHERE order_id=$1 FOR UPDATE',[orderId]);
       if(!groups.length||groups.some(g=>g.state!=='ready'))throw new HttpException('Every seller group must be ready before a rider can be assigned.',409);
       if((await q('SELECT id FROM nb.deliveries WHERE order_id=$1',[orderId]))[0])throw new HttpException('This order is already in the delivery queue.',409);
       if(!(await q('SELECT id FROM nb.commission_terms WHERE zone_id=$1 AND effective_from<=$2 ORDER BY effective_from DESC LIMIT 1',[order.zone_id,order.created_at]))[0])throw new HttpException('Approved commission terms for this order are missing.',409);
       const handover=createHandoverCode(deliveryId);
       const [delivery]=await q(`INSERT INTO nb.deliveries(id,order_id,zone_id,point_id,handover_hash,handover_ciphertext)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING id,order_id,state,created_at`,[deliveryId,orderId,order.zone_id,order.point_id,handover.hash,handover.ciphertext]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'delivery_awaiting_assignment')",[orderId]);
       await notifyOrder(q,orderId,'delivery_awaiting_assignment','Order packed','Your order is packed and waiting for a rider.');
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'delivery_dispatched\',$2)',[actor.id,deliveryId]);
       return delivery;
      });
   }
   @Post('staff/deliveries/:id/assign') async assignRider(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),deliveryId=z.uuid().parse(req.params.id),rider=z.object({subject:z.uuid()}).strict().parse(body).subject;
      return db.transaction(async q=>{
       const delivery=(await q('SELECT id,order_id,zone_id,state FROM nb.deliveries WHERE id=$1 FOR UPDATE',[deliveryId]))[0];
       if(!delivery||!['awaiting_assignment','assigned'].includes(delivery.state))throw new HttpException('This delivery cannot be assigned now.',409);
       if(!memberships.some(m=>m.zone_id===delivery.zone_id&&['operations','admin'].includes(m.role)))throw new UnauthorizedException('Operations access required for rider assignment.');
       if(!(await q("SELECT subject FROM nb.memberships WHERE subject=$1 AND zone_id=$2 AND role='rider'",[rider,delivery.zone_id]))[0])throw new HttpException('Choose an active rider in this service area.',400);
       await q("UPDATE nb.deliveries SET rider_subject=$2,state='assigned',assigned_by=$3,assigned_at=now(),attempts=0,updated_at=now() WHERE id=$1",[deliveryId,rider,actor.id]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'rider_assigned')",[delivery.order_id]);
       await notifyOrder(q,delivery.order_id,'rider_assigned','Rider assigned','A rider is on the way to collect your order.');
       await q("INSERT INTO nb.notifications(subject,order_id,kind,title,body) VALUES($1,$2,'delivery_assignment','New delivery assignment','Open the rider queue to collect this order.')",[rider,delivery.order_id]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'rider_assigned\',$2)',[actor.id,deliveryId]);
       return {id:deliveryId,state:'assigned',rider_subject:rider};
      });
   }
   @Put('staff/deliveries/:id/state') async updateDelivery(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),deliveryId=z.uuid().parse(req.params.id);
      const input=z.object({state:z.enum(['picked_up','delivered']),code:z.string().regex(/^\d{6}$/).optional()}).strict().parse(body);
      const result=await db.transaction(async q=>{
       const delivery=(await q('SELECT d.*,o.state AS order_state,o.created_at AS order_created FROM nb.deliveries d JOIN nb.orders o ON o.id=d.order_id WHERE d.id=$1 FOR UPDATE OF d,o',[deliveryId]))[0];
       if(!delivery||delivery.rider_subject!==actor.id||!memberships.some(m=>m.zone_id===delivery.zone_id&&m.role==='rider'))throw new HttpException('Delivery not found in your assigned rider scope.',404);
       if(input.state==='picked_up'){
        if(delivery.state!=='assigned')throw new HttpException('Only an assigned order can be collected.',409);
        await q("UPDATE nb.deliveries SET state='picked_up',picked_up_at=now(),updated_at=now() WHERE id=$1",[deliveryId]);
        await q("INSERT INTO nb.events(order_id,event) VALUES($1,'order_picked_up')",[delivery.order_id]);
        await notifyOrder(q,delivery.order_id,'order_picked_up','Order picked up','Your rider has collected the order and is heading to the handover point.');
        return {state:'picked_up'};
       }
       if(delivery.state!=='picked_up')throw new HttpException('Collect this order before completing handover.',409);
       if(!input.code)throw new HttpException('Enter the customer’s handover code.',400);
       if(Number(delivery.attempts)>=5)throw new HttpException('Handover is locked. Ask operations to review this delivery.',409);
       if(!matchesHandoverCode(delivery.id,input.code,delivery.handover_hash)){
        const attempts=Number(delivery.attempts)+1,state=attempts>=5?'handover_review':'picked_up';
        await q('UPDATE nb.deliveries SET attempts=$2,state=$3,updated_at=now() WHERE id=$1',[deliveryId,attempts,state]);
        return {invalid:true,attempts,state};
       }
       const terms=(await q('SELECT commission_bps FROM nb.commission_terms WHERE zone_id=$1 AND effective_from<=$2 ORDER BY effective_from DESC LIMIT 1',[delivery.zone_id,delivery.order_created]))[0];
       if(!terms)throw new HttpException('Approved commission terms for this order are missing.',409);
       const sums=await q('SELECT seller_id,sum(unit_paise*qty)::integer AS gross FROM nb.items WHERE order_id=$1 GROUP BY seller_id',[delivery.order_id]);
       for(const row of sums){
        const gross=Number(row.gross),commission=Math.round(gross*Number(terms.commission_bps)/10000),seller=row.seller_id;
        await q("INSERT INTO nb.ledger_entries(order_id,seller_id,kind,amount_paise,reference) VALUES($1,$2,'sale',$3,$4) ON CONFLICT(reference) DO NOTHING",[delivery.order_id,seller,gross,'sale:'+delivery.order_id+':'+seller]);
        if(commission)await q("INSERT INTO nb.ledger_entries(order_id,seller_id,kind,amount_paise,reference) VALUES($1,$2,'commission',$3,$4) ON CONFLICT(reference) DO NOTHING",[delivery.order_id,seller,-commission,'commission:'+delivery.order_id+':'+seller]);
       }
       await q("UPDATE nb.deliveries SET state='delivered',delivered_at=now(),updated_at=now() WHERE id=$1",[deliveryId]);
       await q("UPDATE nb.orders SET state='delivered' WHERE id=$1",[delivery.order_id]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'order_delivered')",[delivery.order_id]);
       await notifyOrder(q,delivery.order_id,'order_delivered','Order delivered','Your order has been handed over successfully.');
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'delivery_completed\',$2)',[actor.id,deliveryId]);
       return {state:'delivered'};
      });
      if('invalid' in result&&result.invalid)throw new HttpException(`Handover code did not match. ${Math.max(0,5-result.attempts)} attempt(s) remain.`,409);
      return result;
   }
   @Post('staff/deliveries/:id/reset-code') async resetHandoverCode(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),deliveryId=z.uuid().parse(req.params.id);
      return db.transaction(async q=>{
       const delivery=(await q('SELECT id,order_id,zone_id,state FROM nb.deliveries WHERE id=$1 FOR UPDATE',[deliveryId]))[0];
       if(!delivery||delivery.state!=='handover_review')throw new HttpException('Only a locked handover can be reset.',409);
       if(!memberships.some(m=>m.zone_id===delivery.zone_id&&['operations','admin'].includes(m.role)))throw new UnauthorizedException('Operations access required.');
       const handover=createHandoverCode(deliveryId);
       await q("UPDATE nb.deliveries SET state='picked_up',handover_hash=$2,handover_ciphertext=$3,attempts=0,updated_at=now() WHERE id=$1",[deliveryId,handover.hash,handover.ciphertext]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'handover_code_reset')",[delivery.order_id]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'handover_code_reset\',$2)',[actor.id,deliveryId]);
       return {id:deliveryId,state:'assigned'};
      });
   }
   @Get('staff/orders') async staffOrders(@Req() req:Request,@Query('state') state?:string){
      const {broadZoneIds,sellerIds}=await this.staff(req);if(!broadZoneIds.length&&!sellerIds.length)return [];
      const stateFilter=state?z.enum(['awaiting_payment','paid','expired','payment_review','delivered','cancelled']).parse(state):null;
      return db.transaction(q=>q(`SELECT o.id,o.state,
       CASE WHEN o.zone_id=ANY($1::uuid[]) THEN o.total ELSE NULL END AS total,
       CASE WHEN o.zone_id=ANY($1::uuid[]) THEN o.currency ELSE NULL END AS currency,
       o.created_at,o.zone_id,o.point_id FROM nb.orders o
       WHERE (o.zone_id=ANY($1::uuid[]) OR EXISTS(SELECT 1 FROM nb.groups g WHERE g.order_id=o.id AND g.seller_id=ANY($2::uuid[])))
       AND ($3::text IS NULL OR o.state=$3) ORDER BY o.created_at DESC LIMIT 100`,[broadZoneIds,sellerIds,stateFilter]));
   }
   @Get('staff/payment-reviews') async paymentReviews(@Req() req:Request){
      const {memberships,financeZoneIds}=await this.staff(req);
      if(!memberships.some(m=>m.role==='finance'||m.role==='admin'))throw new UnauthorizedException('Finance staff access required.');
      return db.transaction(q=>q(`SELECT * FROM (
       SELECT o.id AS order_id,o.state,o.total,o.currency,p.provider_payment,p.amount,p.disposition,p.created_at
       FROM nb.payment_events p JOIN nb.orders o ON o.id=p.order_id WHERE o.zone_id=ANY($1::uuid[])
        AND (o.state='payment_review' OR p.disposition='review')
       UNION ALL
       SELECT o.id AS order_id,o.state,o.total,o.currency,NULL::text AS provider_payment,o.total AS amount,
        'provider_order_review'::text AS disposition,o.created_at
       FROM nb.orders o WHERE o.zone_id=ANY($1::uuid[]) AND o.provider_state='review'
      ) reviews ORDER BY created_at DESC LIMIT 100`,[financeZoneIds]));
   }
   @Get('staff/refunds') async staffRefunds(@Req() req:Request){
      const {memberships,financeZoneIds}=await this.staff(req);
      if(!memberships.some(m=>m.role==='finance'||m.role==='admin'))throw new UnauthorizedException('Finance staff access required.');
      return db.transaction(q=>q(`SELECT r.id,r.order_id,r.amount,r.reason,r.state,r.provider_refund,r.provider_status,r.requested_by,r.approved_by,r.created_at,o.zone_id
       FROM nb.refunds r JOIN nb.orders o ON o.id=r.order_id WHERE o.zone_id=ANY($1::uuid[])
       ORDER BY r.created_at DESC LIMIT 100`,[financeZoneIds]));
   }
   @Get('staff/requests') async staffRequests(@Req() req:Request){
      const {memberships}=await this.staff(req);
      const supportZones=[...new Set(memberships.filter(m=>['support','operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      if(!supportZones.length)return [];
      return db.transaction(q=>q(`SELECT id,kind,state,message,reply,order_id,assigned_to,created_at,updated_at,due_at,zone_id
       FROM nb.requests WHERE zone_id=ANY($1::uuid[]) ORDER BY CASE WHEN state='received' THEN 0 ELSE 1 END,due_at,created_at LIMIT 100`,[supportZones]));
   }
   @Post('staff/requests/:id/respond') async respondToRequest(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),requestId=z.uuid().parse(req.params.id);
      const input=z.object({state:z.enum(['acknowledged','in_progress','resolved']),reply:z.string().trim().min(1).max(1500)}).strict().parse(body);
      return db.transaction(async q=>{
       const ticket=(await q('SELECT id,state,zone_id,assigned_to,order_id FROM nb.requests WHERE id=$1 FOR UPDATE',[requestId]))[0];
       if(!ticket)throw new HttpException('Support request not found.',404);
       const scope=memberships.find(m=>m.zone_id===ticket.zone_id&&['support','operations','admin'].includes(m.role));
       if(!scope)throw new UnauthorizedException('Support staff access required for this zone.');
       if(ticket.assigned_to&&ticket.assigned_to!==actor.id&&scope.role!=='admin')throw new UnauthorizedException('This request is assigned to another staff member.');
       const transitions:Record<string,string[]>={received:['acknowledged','in_progress'],acknowledged:['in_progress','resolved'],in_progress:['resolved']};
       if(!transitions[ticket.state]?.includes(input.state))throw new HttpException('This support request cannot move to that state.',409);
       await q('UPDATE nb.requests SET state=$2,reply=$3,assigned_to=coalesce(assigned_to,$4),updated_at=now() WHERE id=$1',[requestId,input.state,input.reply,actor.id]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,$2,$3)',[actor.id,'support_request_'+input.state,requestId]);
       if(ticket.order_id)await q('INSERT INTO nb.events(order_id,event) VALUES($1,$2)',[ticket.order_id,'support_'+input.state]);
       return {id:requestId,state:input.state,reply:input.reply};
      });
   }
   @Delete('staff/requests/:id/fulfill-deletion') async fulfillDeletion(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),requestId=z.uuid().parse(req.params.id);
      const plan=await db.transaction(async q=>{
       const ticket=(await q("SELECT id,subject,state,zone_id FROM nb.requests WHERE id=$1 AND kind='deletion' FOR UPDATE",[requestId]))[0];
       if(!ticket)throw new HttpException('Deletion request not found.',404);
       if(!memberships.some(m=>m.zone_id===ticket.zone_id&&['support','operations','admin'].includes(m.role)))throw new UnauthorizedException('Privacy request access required for this service area.');
       if(!['in_progress','deleting'].includes(ticket.state))throw new HttpException('Move the request to in progress before fulfilling deletion.',409);
       if((await q("SELECT id FROM nb.orders WHERE subject=$1 AND state IN ('awaiting_payment','paid','payment_review') LIMIT 1",[ticket.subject]))[0])throw new HttpException('Resolve or complete active orders and payment reviews before deleting this account.',409);
       if((await q("SELECT id FROM nb.deliveries WHERE rider_subject=$1 AND state IN ('assigned','picked_up','handover_review') LIMIT 1",[ticket.subject]))[0])throw new HttpException('Reassign this rider’s open deliveries before deleting the account.',409);
       if((await q("SELECT r.id FROM nb.refunds r JOIN nb.orders o ON o.id=r.order_id WHERE o.subject=$1 AND r.state IN ('requested','submitting','reconciliation','pending') LIMIT 1",[ticket.subject]))[0])throw new HttpException('Resolve outstanding refunds before deleting this account.',409);
       await q("INSERT INTO nb.revoked_subjects(subject,reason) VALUES($1,'account deletion in progress') ON CONFLICT(subject) DO UPDATE SET reason=excluded.reason",[ticket.subject]);
       await q("UPDATE nb.requests SET state='deleting',assigned_to=$2,updated_at=now() WHERE id=$1",[requestId,actor.id]);
       return {subject:ticket.subject,zone:ticket.zone_id};
      });
      const base=process.env.SUPABASE_URL,adminKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
      if(!base||!adminKey){
       await db.transaction(async q=>{await q('DELETE FROM nb.revoked_subjects WHERE subject=$1',[plan.subject]);await q("UPDATE nb.requests SET state='in_progress',reply='Identity provider admin credentials are not configured; deletion remains pending.',updated_at=now() WHERE id=$1",[requestId]);});
       throw new HttpException('Account deletion is waiting for the server-side identity admin credential.',503);
      }
      let deleteSucceeded=false;
      try{
       const root=new URL(base);
       if(root.protocol!=='https:'&&root.hostname!=='localhost'&&root.hostname!=='127.0.0.1')throw new Error('Identity provider URL must use HTTPS.');
       const response=await fetch(new URL('/auth/v1/admin/users/'+plan.subject,root),{method:'DELETE',headers:{apikey:adminKey,Authorization:'Bearer '+adminKey},signal:AbortSignal.timeout(10000)});
       deleteSucceeded=response.ok||response.status===404;
      }catch{}
      if(!deleteSucceeded){
       await db.transaction(async q=>{await q('DELETE FROM nb.revoked_subjects WHERE subject=$1',[plan.subject]);await q("UPDATE nb.requests SET state='in_progress',reply='Identity provider deletion could not be confirmed; please retry or review the provider response.',updated_at=now() WHERE id=$1",[requestId]);});
       throw new HttpException('Identity provider deletion was not confirmed. The request remains open for safe retry.',503);
      }
      const anonymous= randomUUID(),systemA='00000000-0000-4000-8000-000000000001',systemB='00000000-0000-4000-8000-000000000002',systemC='00000000-0000-4000-8000-000000000003';
      await db.transaction(async q=>{
       await q('DELETE FROM nb.carts WHERE subject=$1',[plan.subject]);
       await q('DELETE FROM nb.preferences WHERE subject=$1',[plan.subject]);
       await q('DELETE FROM nb.favorites WHERE subject=$1',[plan.subject]);
       await q('DELETE FROM nb.notifications WHERE subject=$1',[plan.subject]);
       await q('DELETE FROM nb.payment_handoffs WHERE subject=$1',[plan.subject]);
       await q('DELETE FROM nb.memberships WHERE subject=$1',[plan.subject]);
       await q('UPDATE nb.orders SET subject=$2 WHERE subject=$1',[plan.subject,anonymous]);
      await q("UPDATE nb.deliveries SET rider_subject=NULL,assigned_by=CASE WHEN assigned_by=$1 THEN $2 ELSE assigned_by END WHERE rider_subject=$1 OR assigned_by=$1",[plan.subject,systemA]);
       await q('UPDATE nb.requests SET assigned_to=$2 WHERE assigned_to=$1',[plan.subject,systemA]);
       await q('UPDATE nb.coupon_redemptions SET subject=$2 WHERE subject=$1',[plan.subject,anonymous]);
       await q('UPDATE nb.seller_documents SET reviewed_by=$2 WHERE reviewed_by=$1',[plan.subject,systemA]);
       await q('UPDATE nb.coupons SET created_by=$2 WHERE created_by=$1',[plan.subject,systemA]);
       await q('DELETE FROM nb.requests WHERE subject=$1 AND id<>$2',[plan.subject,requestId]);
       await q("UPDATE nb.requests SET subject=$2,message='Account deletion fulfilled.',reply='Identity and active sessions removed. Transaction records retained in anonymized form.',state='resolved',assigned_to=$3,updated_at=now() WHERE id=$1",[requestId,anonymous,systemA]);
       await q('UPDATE nb.audit SET actor=$2 WHERE actor=$1',[plan.subject,systemA]);
       await q('UPDATE nb.stock_movements SET actor=$2 WHERE actor=$1',[plan.subject,systemA]);
       await q('UPDATE nb.commission_terms SET approved_by=$2 WHERE approved_by=$1',[plan.subject,systemA]);
       await q('UPDATE nb.refunds SET requested_by=$2 WHERE requested_by=$1',[plan.subject,systemA]);
       await q('UPDATE nb.refunds SET approved_by=$2 WHERE approved_by=$1',[plan.subject,systemB]);
       await q('UPDATE nb.refunds SET rejected_by=$2 WHERE rejected_by=$1',[plan.subject,systemC]);
       await q('UPDATE nb.settlements SET requested_by=$2 WHERE requested_by=$1',[plan.subject,systemA]);
       await q('UPDATE nb.settlements SET approved_by=$2 WHERE approved_by=$1',[plan.subject,systemB]);
       await q('UPDATE nb.settlements SET paid_by=$2 WHERE paid_by=$1',[plan.subject,systemC]);
       await q("UPDATE nb.revoked_subjects SET reason='account deleted' WHERE subject=$1",[plan.subject]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'account_deletion_fulfilled\',$2,$3)',[actor.id,requestId,'Auth account deleted; application data anonymized.']);
      });
      return {id:requestId,state:'resolved',identity_deleted:true,records_anonymized:true};
   }
   @Get('staff/inventory') async inventory(@Req() req:Request){
      const {memberships}=await this.staff(req),zoneIds=[...new Set(memberships.filter(m=>['inventory','operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      if(!zoneIds.length)return [];
      return db.transaction(q=>q(`SELECT b.id,b.variant_id,v.sku,v.name,s.name AS seller,b.lot,b.expires_at,b.on_hand,b.held,
       b.quarantined,(b.on_hand-b.held)::integer AS available,s.zone_id
       FROM nb.batches b JOIN nb.variants v ON v.id=b.variant_id JOIN nb.sellers s ON s.id=v.seller_id
       WHERE s.zone_id=ANY($1::uuid[]) ORDER BY b.expires_at,b.id LIMIT 500`,[zoneIds]));
   }
   @Get('staff/inventory/variants') async stockProducts(@Req() req:Request){
      const {memberships}=await this.staff(req),zoneIds=[...new Set(memberships.filter(m=>['inventory','operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      if(!zoneIds.length)return [];
      return db.transaction(q=>q(`SELECT v.id,v.sku,v.name,s.name AS seller,s.zone_id,v.published FROM nb.variants v
       JOIN nb.sellers s ON s.id=v.seller_id WHERE s.zone_id=ANY($1::uuid[]) ORDER BY s.name,v.name LIMIT 500`,[zoneIds]));
   }
   @Get('staff/seller-products') async sellerProducts(@Req() req:Request){
      const {memberships}=await this.staff(req),sellerIds=[...new Set(memberships.filter(m=>m.role==='partner').map(m=>m.seller_id))],zoneIds=[...new Set(memberships.filter(m=>['operations','admin'].includes(m.role)).map(m=>m.zone_id))];
      if(!sellerIds.length&&!zoneIds.length)return [];
      return db.transaction(q=>q(`SELECT v.id,v.seller_id,v.sku,v.name,v.category,v.unit,v.description,v.price_paise,v.disclosures,v.published,
       s.name AS seller,s.zone_id,s.verification_state FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id
       WHERE v.seller_id=ANY($1::uuid[]) OR s.zone_id=ANY($2::uuid[]) ORDER BY s.name,v.name LIMIT 500`,[sellerIds,zoneIds]));
   }
   @Get('staff/catalogue-sellers') async catalogueSellers(@Req() req:Request){
      const {memberships}=await this.staff(req),sellerIds=[...new Set(memberships.filter(m=>m.role==='partner').map(m=>m.seller_id))],zoneIds=[...new Set(memberships.filter(m=>['operations','admin','finance'].includes(m.role)).map(m=>m.zone_id))];
      if(!sellerIds.length&&!zoneIds.length)return [];
      return db.transaction(q=>q('SELECT id,zone_id,name,source,verification_state FROM nb.sellers WHERE id=ANY($1::uuid[]) OR zone_id=ANY($2::uuid[]) ORDER BY name LIMIT 250',[sellerIds,zoneIds]));
   }
   @Post('staff/seller-products') async createSellerProduct(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req);
      const input=z.object({seller:z.uuid(),sku:z.string().trim().toUpperCase().min(2).max(80).regex(/^[A-Z0-9._-]+$/),name:z.string().trim().min(2).max(120),category:z.string().trim().min(2).max(60),unit:z.string().trim().min(1).max(60),description:z.string().trim().min(5).max(1000),pricePaise:z.number().int().min(1).max(1000000),ingredients:z.string().trim().min(1).max(1000),allergens:z.string().trim().min(1).max(500),tax:z.string().trim().min(1).max(300)}).strict().parse(body);
      return db.transaction(async q=>{
       const seller=(await q('SELECT id,name,zone_id FROM nb.sellers WHERE id=$1',[input.seller]))[0];
       if(!seller)throw new HttpException('Seller not found.',404);
       if(!memberships.some(m=>m.zone_id===seller.zone_id&&(m.role==='admin'||m.role==='operations'||(m.role==='partner'&&m.seller_id===seller.id))))throw new UnauthorizedException('You cannot manage this seller catalogue.');
       const disclosures={ingredients:input.ingredients,allergens:input.allergens,seller:seller.name,tax:input.tax,verified_by:'pending-review'};
       const [product]=await q(`INSERT INTO nb.variants(seller_id,sku,name,category,unit,description,price_paise,disclosures,published)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,false) RETURNING id,seller_id,sku,name,category,unit,description,price_paise,disclosures,published`,[seller.id,input.sku,input.name,input.category,input.unit,input.description,input.pricePaise,JSON.stringify(disclosures)]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'catalogue_product_created\',$2,$3)',[actor.id,product.id,'seller '+seller.id]);
       return product;
      });
   }
   @Put('staff/seller-products/:id') async editSellerProduct(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),variantId=z.uuid().parse(req.params.id);
      const input=z.object({sku:z.string().trim().toUpperCase().min(2).max(80).regex(/^[A-Z0-9._-]+$/),name:z.string().trim().min(2).max(120),category:z.string().trim().min(2).max(60),unit:z.string().trim().min(1).max(60),description:z.string().trim().min(5).max(1000),pricePaise:z.number().int().min(1).max(1000000),ingredients:z.string().trim().min(1).max(1000),allergens:z.string().trim().min(1).max(500),tax:z.string().trim().min(1).max(300)}).strict().parse(body);
      return db.transaction(async q=>{
       const current=(await q('SELECT v.id,v.seller_id,s.name AS seller,s.zone_id FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=$1 FOR UPDATE OF v',[variantId]))[0];
       if(!current)throw new HttpException('Product not found.',404);
       if(!memberships.some(m=>m.zone_id===current.zone_id&&(m.role==='admin'||m.role==='operations'||(m.role==='partner'&&m.seller_id===current.seller_id))))throw new UnauthorizedException('You cannot manage this seller catalogue.');
       const disclosures={ingredients:input.ingredients,allergens:input.allergens,seller:current.seller,tax:input.tax,verified_by:'pending-review'};
       const [product]=await q(`UPDATE nb.variants SET sku=$2,name=$3,category=$4,unit=$5,description=$6,price_paise=$7,disclosures=$8,published=false,updated_at=now()
         WHERE id=$1 RETURNING id,seller_id,sku,name,category,unit,description,price_paise,disclosures,published`,[variantId,input.sku,input.name,input.category,input.unit,input.description,input.pricePaise,JSON.stringify(disclosures)]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'catalogue_product_updated\',$2)',[actor.id,variantId]);
       return product;
      });
   }
   @Get('staff/inventory/batches/:id/movements') async inventoryMovements(@Req() req:Request){
      const {memberships}=await this.staff(req),batchId=z.uuid().parse(req.params.id);
      return db.transaction(async q=>{
       const batch=(await q(`SELECT b.id,s.zone_id FROM nb.batches b JOIN nb.variants v ON v.id=b.variant_id
        JOIN nb.sellers s ON s.id=v.seller_id WHERE b.id=$1`,[batchId]))[0];
       if(!batch)throw new HttpException('Inventory batch not found.',404);
       if(!memberships.some(m=>m.zone_id===batch.zone_id&&['inventory','operations','admin'].includes(m.role)))throw new UnauthorizedException('Inventory staff access required for this zone.');
       return q('SELECT action,on_hand_before,on_hand_after,quarantined_before,quarantined_after,reason,created_at FROM nb.stock_movements WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 50',[batchId]);
      });
   }
   @Post('staff/inventory/batches') async receiveBatch(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req);
      const input=z.object({variant:z.uuid(),lot:z.string().trim().min(1).max(80),expiresAt:z.string().datetime({offset:true}),qty:z.number().int().min(1).max(10000),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      return db.transaction(async q=>{
       const variant=(await q(`SELECT v.id,s.zone_id FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=$1`,[input.variant]))[0];
       if(!variant)throw new HttpException('Product not found.',404);
       if(!memberships.some(m=>m.zone_id===variant.zone_id&&['inventory','operations','admin'].includes(m.role)))throw new UnauthorizedException('Inventory staff access required for this zone.');
       const [batch]=await q(`INSERT INTO nb.batches(variant_id,lot,expires_at,on_hand)
        SELECT $1,$2,$3,$4 WHERE $3::timestamptz>now() ON CONFLICT(variant_id,lot) DO NOTHING RETURNING id,on_hand,quarantined`,[input.variant,input.lot,input.expiresAt,input.qty]);
       if(!batch)throw new HttpException('Batch lot already exists or its expiry date has passed.',409);
       await q(`INSERT INTO nb.stock_movements(batch_id,actor,action,on_hand_before,on_hand_after,quarantined_before,quarantined_after,reason)
        VALUES($1,$2,'received',0,$3,false,false,$4)`,[batch.id,actor.id,input.qty,input.reason]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'stock_received\',$2)',[actor.id,batch.id]);
       return batch;
      });
   }
   @Put('staff/inventory/batches/:id') async changeBatch(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),batchId=z.uuid().parse(req.params.id);
      const input=z.object({onHand:z.number().int().min(0).max(10000),quarantined:z.boolean(),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      return db.transaction(async q=>{
       const batch=(await q(`SELECT b.id,b.on_hand,b.held,b.quarantined,s.zone_id FROM nb.batches b
        JOIN nb.variants v ON v.id=b.variant_id JOIN nb.sellers s ON s.id=v.seller_id WHERE b.id=$1 FOR UPDATE OF b`,[batchId]))[0];
       if(!batch)throw new HttpException('Inventory batch not found.',404);
       if(!memberships.some(m=>m.zone_id===batch.zone_id&&['inventory','operations','admin'].includes(m.role)))throw new UnauthorizedException('Inventory staff access required for this zone.');
       if(input.onHand<Number(batch.held))throw new HttpException('On-hand stock cannot be lower than active reservations.',409);
       if(input.onHand===Number(batch.on_hand)&&input.quarantined===batch.quarantined)throw new HttpException('No inventory change was submitted.',409);
       const action=input.quarantined&&!batch.quarantined?'quarantined':!input.quarantined&&batch.quarantined?'released':'reconciled';
       await q('UPDATE nb.batches SET on_hand=$2,quarantined=$3 WHERE id=$1',[batchId,input.onHand,input.quarantined]);
       await q(`INSERT INTO nb.stock_movements(batch_id,actor,action,on_hand_before,on_hand_after,quarantined_before,quarantined_after,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[batchId,actor.id,action,batch.on_hand,input.onHand,batch.quarantined,input.quarantined,input.reason]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,$2,$3)',[actor.id,'stock_'+action,batchId]);
       return {id:batchId,on_hand:input.onHand,held:Number(batch.held),quarantined:input.quarantined};
      });
   }
   @Put('staff/inventory/variants/:id/published') async publishVariant(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),variantId=z.uuid().parse(req.params.id);
      const input=z.object({published:z.boolean(),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      return db.transaction(async q=>{
       const variant=(await q('SELECT v.id,v.published,v.disclosures,s.zone_id,s.verification_state,s.approval_ref FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=$1 FOR UPDATE OF v',[variantId]))[0];
       if(!variant)throw new HttpException('Product not found.',404);
       if(!memberships.some(m=>m.zone_id===variant.zone_id&&['operations','admin'].includes(m.role)))throw new UnauthorizedException('Operations access required for this zone.');
       if(input.published&&(!variant.verification_state||variant.verification_state!=='approved'||!variant.approval_ref))throw new HttpException('The seller must pass verification before products can be published.',409);
       if(input.published&&['ingredients','allergens','seller','tax'].some(key=>typeof variant.disclosures?.[key]!=='string'||!variant.disclosures[key].trim()))throw new HttpException('Review all required product disclosures before publishing.',409);
       const disclosures=input.published?JSON.stringify({...variant.disclosures,verified_by:actor.id}):JSON.stringify(variant.disclosures);
       await q('UPDATE nb.variants SET published=$2,disclosures=$3,updated_at=now() WHERE id=$1',[variantId,input.published,disclosures]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,$2,$3,$4)',[actor.id,input.published?'variant_published':'variant_blocked',variantId,input.reason]);
       return {id:variantId,published:input.published};
      });
   }
   @Get('staff/admin/overview') async adminOverview(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>m.role==='admin').map(m=>m.zone_id))];
      if(!zones.length)throw new UnauthorizedException('Administrator access required.');
      return db.transaction(async q=>({
       zones:await q('SELECT id,hostel,enabled,approval_ref FROM nb.zones WHERE id=ANY($1::uuid[]) ORDER BY hostel',[zones]),
       sellers:await q(`SELECT s.id,s.name,s.source,s.enabled,s.verification_state,s.zone_id,count(v.id)::integer AS products
         FROM nb.sellers s LEFT JOIN nb.variants v ON v.seller_id=s.id WHERE s.zone_id=ANY($1::uuid[])
         GROUP BY s.id ORDER BY s.name`,[zones]),
       orders:await q(`SELECT state,count(*)::integer AS count,coalesce(sum(total),0)::integer AS total_paise
         FROM nb.orders WHERE zone_id=ANY($1::uuid[]) AND created_at>now()-interval '30 days' GROUP BY state ORDER BY state`,[zones]),
       open_requests:await q("SELECT count(*)::integer AS count FROM nb.requests WHERE zone_id=ANY($1::uuid[]) AND state<>'resolved'",[zones]),
       unassigned_deliveries:await q("SELECT count(*)::integer AS count FROM nb.deliveries WHERE zone_id=ANY($1::uuid[]) AND state='awaiting_assignment'",[zones])
      }));
   }
   @Get('staff/admin/capabilities') async adminCapabilities(@Req() req:Request){
      const {isSuperAdmin}=await this.staff(req);
      return {superAdmin:isSuperAdmin};
   }
   @Get('staff/admin/locations') async adminLocations(@Req() req:Request){
      const {memberships,isSuperAdmin}=await this.staff(req),zones=[...new Set(memberships.filter(m=>m.role==='admin').map(m=>m.zone_id))];
      if(!zones.length&&!isSuperAdmin)throw new UnauthorizedException('Administrator access required.');
      return db.transaction(q=>q(`SELECT c.id AS campus_id,c.name AS campus,c.country,c.state,c.city,c.university,c.synthetic,
       z.id AS zone_id,z.hostel,z.enabled,z.approval_ref,z.opens,z.closes,z.tz,z.delivery_paise,z.min_paise,z.tax_bps,z.tax_terms_ref,
       coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'approved',p.approved,'approval_ref',p.approval_ref)) FILTER(WHERE p.id IS NOT NULL),'[]') AS points
       FROM nb.campuses c LEFT JOIN nb.zones z ON z.campus_id=c.id LEFT JOIN nb.points p ON p.zone_id=z.id
       WHERE $2::boolean OR z.id=ANY($1::uuid[]) GROUP BY c.id,z.id ORDER BY c.name,z.hostel`,[zones,isSuperAdmin]));
   }
   @Post('staff/admin/campuses') async createCampus(@Req() req:Request,@Body() body:unknown){
      const {actor,isSuperAdmin}=await this.staff(req),input=z.object({name:z.string().trim().min(2).max(120),country:z.string().trim().min(2).max(80),state:z.string().trim().min(2).max(80),city:z.string().trim().min(2).max(100),university:z.string().trim().min(2).max(160)}).strict().parse(body);
      if(!isSuperAdmin)throw new UnauthorizedException('Platform super administrator access required to create a campus.');
      return db.transaction(async q=>{
       const [campus]=await q('INSERT INTO nb.campuses(name,country,state,city,university,synthetic) VALUES($1,$2,$3,$4,$5,false) RETURNING id,name,country,state,city,university',[input.name,input.country,input.state,input.city,input.university]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'campus_created\',$2,$3)',[actor.id,campus.id,input.university]);
       return campus;
      });
   }
   @Post('staff/admin/zones') async createZone(@Req() req:Request,@Body() body:unknown){
      const {actor,isSuperAdmin}=await this.staff(req),input=z.object({campus:z.uuid(),hostel:z.string().trim().min(2).max(120),opens:z.string().regex(/^\d{2}:\d{2}$/),closes:z.string().regex(/^\d{2}:\d{2}$/),timezone:z.string().trim().min(3).max(80),deliveryPaise:z.number().int().min(0).max(100000),minPaise:z.number().int().min(0).max(1000000)}).strict().parse(body);
      if(!isSuperAdmin)throw new UnauthorizedException('Platform super administrator access required to create a service area.');
      try{new Intl.DateTimeFormat('en-US',{timeZone:input.timezone});}catch{throw new HttpException('Enter a supported IANA timezone.',400);}
      return db.transaction(async q=>{
       const [zone]=await q(`INSERT INTO nb.zones(campus_id,hostel,enabled,opens,closes,tz,delivery_paise,min_paise)
        VALUES($1,$2,false,$3,$4,$5,$6,$7) RETURNING id,campus_id,hostel,enabled,opens,closes,tz,delivery_paise,min_paise`,[input.campus,input.hostel,input.opens,input.closes,input.timezone,input.deliveryPaise,input.minPaise]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'service_area_created\',$2)',[actor.id,zone.id]);
       return zone;
      });
   }
   @Put('staff/admin/zones/:id/service-settings') async updateServiceSettings(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),zoneId=z.uuid().parse(req.params.id),input=z.object({opens:z.string().regex(/^\d{2}:\d{2}$/),closes:z.string().regex(/^\d{2}:\d{2}$/),timezone:z.string().trim().min(3).max(80),deliveryPaise:z.number().int().min(0).max(100000),minPaise:z.number().int().min(0).max(1000000)}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===zoneId&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
      try{new Intl.DateTimeFormat('en-US',{timeZone:input.timezone});}catch{throw new HttpException('Enter a supported IANA timezone.',400);}
      return db.transaction(async q=>{
       const [zone]=await q('UPDATE nb.zones SET opens=$2,closes=$3,tz=$4,delivery_paise=$5,min_paise=$6 WHERE id=$1 RETURNING id,hostel,opens,closes,tz,delivery_paise,min_paise',[zoneId,input.opens,input.closes,input.timezone,input.deliveryPaise,input.minPaise]);
       if(!zone)throw new HttpException('Service area not found.',404);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'service_area_settings_updated\',$2)',[actor.id,zoneId]);
       return zone;
      });
   }
   @Put('staff/admin/zones/:id/availability') async updateZoneAvailability(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),zoneId=z.uuid().parse(req.params.id),input=z.object({enabled:z.boolean(),approvalRef:z.string().trim().min(4).max(200)}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===zoneId&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
      return db.transaction(async q=>{
       const zone=(await q('SELECT tax_terms_ref FROM nb.zones WHERE id=$1 FOR UPDATE',[zoneId]))[0];
       if(!zone)throw new HttpException('Service area not found.',404);
       if(input.enabled&&(!zone.tax_terms_ref||!(await q('SELECT id FROM nb.commission_terms WHERE zone_id=$1 AND effective_from<=now() ORDER BY effective_from DESC LIMIT 1',[zoneId]))[0]))throw new HttpException('Set approved tax and commission terms before opening this service area.',409);
       await q('UPDATE nb.zones SET enabled=$2,approval_ref=$3 WHERE id=$1',[zoneId,input.enabled,input.approvalRef]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,$2,$3,$4)',[actor.id,input.enabled?'service_area_opened':'service_area_closed',zoneId,input.approvalRef]);
       return {id:zoneId,enabled:input.enabled};
      });
   }
   @Post('staff/admin/zones/:id/points') async createHandoverPoint(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),zoneId=z.uuid().parse(req.params.id),name=z.object({name:z.string().trim().min(2).max(120)}).strict().parse(body).name;
      if(!memberships.some(m=>m.zone_id===zoneId&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
      return db.transaction(async q=>{
       const [point]=await q('INSERT INTO nb.points(zone_id,name,approved) VALUES($1,$2,false) RETURNING id,zone_id,name,approved',[zoneId,name]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'handover_point_created\',$2)',[actor.id,point.id]);
       return point;
      });
   }
   @Put('staff/admin/points/:id/approval') async approveHandoverPoint(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),pointId=z.uuid().parse(req.params.id),input=z.object({approved:z.boolean(),reference:z.string().trim().min(4).max(200)}).strict().parse(body);
      return db.transaction(async q=>{
       const point=(await q('SELECT id,zone_id FROM nb.points WHERE id=$1',[pointId]))[0];
       if(!point)throw new HttpException('Handover point not found.',404);
       if(!memberships.some(m=>m.zone_id===point.zone_id&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
       await q('UPDATE nb.points SET approved=$2,approval_ref=$3 WHERE id=$1',[pointId,input.approved,input.reference]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,$2,$3,$4)',[actor.id,input.approved?'handover_point_approved':'handover_point_blocked',pointId,input.reference]);
       return {id:pointId,approved:input.approved};
      });
   }
   @Get('staff/admin/sellers') async adminSellers(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>m.role==='admin').map(m=>m.zone_id))];
      if(!zones.length)throw new UnauthorizedException('Administrator access required.');
      return db.transaction(q=>q(`SELECT s.id,s.zone_id,s.name,s.source,s.enabled,s.verification_state,s.approval_ref,s.updated_at,
       count(v.id)::integer AS product_count FROM nb.sellers s LEFT JOIN nb.variants v ON v.seller_id=s.id
       WHERE s.zone_id=ANY($1::uuid[]) GROUP BY s.id ORDER BY s.updated_at DESC LIMIT 250`,[zones]));
   }
   @Post('staff/admin/sellers') async createSeller(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({zone:z.uuid(),name:z.string().trim().min(2).max(120),source:z.enum(['pantry','canteen'])}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===input.zone&&m.role==='admin'))throw new UnauthorizedException('Administrator access required for this service area.');
      return db.transaction(async q=>{
       const [seller]=await q("INSERT INTO nb.sellers(zone_id,name,source,enabled,verification_state) VALUES($1,$2,$3,false,'pending') RETURNING id,zone_id,name,source,enabled,verification_state",[input.zone,input.name,input.source]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'seller_application_created\',$2,$3)',[actor.id,seller.id,'Seller onboarding request']);
       return seller;
      });
   }
   @Put('staff/admin/sellers/:id/review') async reviewSeller(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),sellerId=z.uuid().parse(req.params.id),input=z.object({state:z.enum(['approved','suspended','rejected']),reference:z.string().trim().min(4).max(200)}).strict().parse(body);
      return db.transaction(async q=>{
       const seller=(await q('SELECT id,zone_id FROM nb.sellers WHERE id=$1 FOR UPDATE',[sellerId]))[0];
       if(!seller)throw new HttpException('Seller not found.',404);
       if(!memberships.some(m=>m.zone_id===seller.zone_id&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
       const enabled=input.state==='approved';
       await q('UPDATE nb.sellers SET verification_state=$2,approval_ref=$3,enabled=$4,updated_at=now() WHERE id=$1',[sellerId,input.state,input.reference,enabled]);
       if(!enabled)await q('UPDATE nb.variants SET published=false,updated_at=now() WHERE seller_id=$1',[sellerId]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,$2,$3,$4)',[actor.id,'seller_'+input.state,sellerId,input.reference]);
       return {id:sellerId,verification_state:input.state,enabled};
      });
   }
   @Post('staff/admin/memberships') async grantMembership(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({subject:z.uuid(),zone:z.uuid(),role:z.enum(['partner','rider','inventory','operations','finance','support','admin']),seller:z.uuid().nullable().optional()}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===input.zone&&m.role==='admin'))throw new UnauthorizedException('Administrator access required for this service area.');
      if((input.role==='partner')!==Boolean(input.seller))throw new HttpException('Partner memberships require a seller; other roles must omit seller.',400);
      return db.transaction(async q=>{
       if(input.seller&&!(await q('SELECT id FROM nb.sellers WHERE id=$1 AND zone_id=$2',[input.seller,input.zone]))[0])throw new HttpException('The seller does not belong to this service area.',400);
       const [row]=await q(`INSERT INTO nb.memberships(subject,zone_id,role,seller_id) VALUES($1,$2,$3,$4)
         ON CONFLICT DO NOTHING RETURNING subject,zone_id,role,seller_id`,[input.subject,input.zone,input.role,input.seller??null]);
       if(!row)throw new HttpException('This staff membership already exists.',409);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'staff_membership_granted\',$2,$3)',[actor.id,input.subject,input.role+' · '+input.zone]);
       return row;
      });
   }
   @Get('staff/admin/memberships') async adminMemberships(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>m.role==='admin').map(m=>m.zone_id))];
      if(!zones.length)throw new UnauthorizedException('Administrator access required.');
      return db.transaction(q=>q('SELECT subject,zone_id,role,seller_id FROM nb.memberships WHERE zone_id=ANY($1::uuid[]) ORDER BY zone_id,role,subject LIMIT 500',[zones]));
   }
   @Delete('staff/admin/memberships') async revokeMembership(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({subject:z.uuid(),zone:z.uuid(),role:z.enum(['partner','rider','inventory','operations','finance','support','admin']),seller:z.uuid().nullable().optional()}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===input.zone&&m.role==='admin'))throw new UnauthorizedException('Administrator access required for this service area.');
      if(input.subject===actor.id&&input.role==='admin')throw new HttpException('You cannot revoke your own administrator access.',409);
      return db.transaction(async q=>{
       const row=(await q('DELETE FROM nb.memberships WHERE subject=$1 AND zone_id=$2 AND role=$3 AND seller_id IS NOT DISTINCT FROM $4 RETURNING subject,zone_id,role,seller_id',[input.subject,input.zone,input.role,input.seller??null]))[0];
       if(!row)throw new HttpException('Membership not found.',404);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'staff_membership_revoked\',$2,$3)',[actor.id,input.subject,input.role+' · '+input.zone]);
       return {revoked:true};
      });
   }
   @Post('staff/admin/commission-terms') async createCommissionTerms(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({zone:z.uuid(),commissionBps:z.number().int().min(0).max(5000),effectiveFrom:z.string().datetime({offset:true}),reference:z.string().trim().min(4).max(200)}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===input.zone&&m.role==='admin'))throw new UnauthorizedException('Administrator access required for approved commercial terms.');
      if(new Date(input.effectiveFrom).getTime()<Date.now()-60000)throw new HttpException('Commission terms cannot be backdated.',400);
      return db.transaction(async q=>{
       const [terms]=await q('INSERT INTO nb.commission_terms(zone_id,commission_bps,effective_from,terms_ref,approved_by) VALUES($1,$2,$3,$4,$5) RETURNING id,zone_id,commission_bps,effective_from,terms_ref',[input.zone,input.commissionBps,input.effectiveFrom,input.reference,actor.id]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'commission_terms_created\',$2,$3)',[actor.id,terms.id,input.reference]);
       return terms;
      });
   }
   @Put('staff/admin/zones/:id/tax-terms') async setTaxTerms(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),zoneId=z.uuid().parse(req.params.id),input=z.object({taxBps:z.number().int().min(0).max(3000),reference:z.string().trim().min(4).max(200)}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===zoneId&&m.role==='admin'))throw new UnauthorizedException('Administrator access required for tax configuration.');
      return db.transaction(async q=>{
       await q('UPDATE nb.zones SET tax_bps=$2,tax_terms_ref=$3 WHERE id=$1',[zoneId,input.taxBps,input.reference]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'tax_terms_updated\',$2,$3)',[actor.id,zoneId,input.reference]);
       return {zone_id:zoneId,tax_bps:input.taxBps,tax_terms_ref:input.reference};
      });
   }
   @Post('staff/admin/coupons') async createCoupon(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({zone:z.uuid(),code:z.string().trim().toUpperCase().min(3).max(32).regex(/^[A-Z0-9_-]+$/),discountBps:z.number().int().min(1).max(10000),maxDiscountPaise:z.number().int().min(1),minSubtotalPaise:z.number().int().min(0),startsAt:z.string().datetime({offset:true}),endsAt:z.string().datetime({offset:true}),maxRedemptions:z.number().int().min(1).nullable()}).strict().parse(body);
      if(!memberships.some(m=>m.zone_id===input.zone&&m.role==='admin'))throw new UnauthorizedException('Administrator access required to create promotions.');
      if(new Date(input.endsAt)<=new Date(input.startsAt))throw new HttpException('Promotion end must follow its start.',400);
      return db.transaction(async q=>{
       const [coupon]=await q(`INSERT INTO nb.coupons(code,zone_id,discount_bps,max_discount_paise,min_subtotal_paise,starts_at,ends_at,max_redemptions,enabled,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,$9) RETURNING id,code,zone_id,discount_bps,max_discount_paise,min_subtotal_paise,starts_at,ends_at,max_redemptions,enabled`,[input.code,input.zone,input.discountBps,input.maxDiscountPaise,input.minSubtotalPaise,input.startsAt,input.endsAt,input.maxRedemptions,actor.id]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'coupon_created\',$2,$3)',[actor.id,coupon.id,coupon.code]);
       return coupon;
      });
   }
   @Get('staff/admin/coupons') async adminCoupons(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>m.role==='admin').map(m=>m.zone_id))];
      if(!zones.length)throw new UnauthorizedException('Administrator access required.');
      return db.transaction(q=>q('SELECT id,zone_id,code,discount_bps,max_discount_paise,min_subtotal_paise,starts_at,ends_at,max_redemptions,redemptions,enabled FROM nb.coupons WHERE zone_id=ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 200',[zones]));
   }
   @Put('staff/admin/coupons/:id/enabled') async setCouponEnabled(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),couponId=z.uuid().parse(req.params.id),enabled=z.object({enabled:z.boolean()}).strict().parse(body).enabled;
      return db.transaction(async q=>{
       const coupon=(await q('SELECT id,zone_id FROM nb.coupons WHERE id=$1',[couponId]))[0];
       if(!coupon)throw new HttpException('Promotion not found.',404);
       if(!memberships.some(m=>m.zone_id===coupon.zone_id&&m.role==='admin'))throw new UnauthorizedException('Administrator access required.');
       await q('UPDATE nb.coupons SET enabled=$2 WHERE id=$1',[couponId,enabled]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,$2,$3)',[actor.id,enabled?'coupon_enabled':'coupon_disabled',couponId]);
       return {id:couponId,enabled};
      });
   }
   @Get('staff/settlements') async staffSettlements(@Req() req:Request){
      const {memberships}=await this.staff(req),zones=[...new Set(memberships.filter(m=>['finance','admin','operations'].includes(m.role)).map(m=>m.zone_id))],sellerIds=[...new Set(memberships.filter(m=>m.role==='partner').map(m=>m.seller_id))];
      if(!zones.length&&!sellerIds.length)return [];
      return db.transaction(q=>q(`SELECT st.*,s.name AS seller FROM nb.settlements st JOIN nb.sellers s ON s.id=st.seller_id
       WHERE st.zone_id=ANY($1::uuid[]) OR st.seller_id=ANY($2::uuid[]) ORDER BY st.created_at DESC LIMIT 100`,[zones,sellerIds]));
   }
   @Post('staff/settlements') async requestSettlement(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),input=z.object({seller:z.uuid(),start:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),end:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      if(input.end<input.start)throw new HttpException('Settlement end date must follow its start.',400);
      return db.transaction(async q=>{
       const seller=(await q('SELECT id,zone_id FROM nb.sellers WHERE id=$1',[input.seller]))[0];
       if(!seller||!memberships.some(m=>m.zone_id===seller.zone_id&&['finance','admin'].includes(m.role)))throw new UnauthorizedException('Finance access required for this seller.');
       const entries=await q(`SELECT le.id,le.kind,le.amount_paise FROM nb.ledger_entries le JOIN nb.orders o ON o.id=le.order_id
        WHERE le.seller_id=$1 AND o.created_at::date BETWEEN $2::date AND $3::date
        AND NOT EXISTS(SELECT 1 FROM nb.settlement_entries se WHERE se.ledger_entry_id=le.id)
        AND NOT EXISTS(SELECT 1 FROM nb.refunds r WHERE r.order_id=o.id AND r.state NOT IN ('failed','rejected'))
        ORDER BY le.id FOR UPDATE OF le`,[input.seller,input.start,input.end]);
       const gross=entries.filter(e=>e.kind==='sale').reduce((n,e)=>n+Number(e.amount_paise),0),commission=-entries.filter(e=>e.kind==='commission').reduce((n,e)=>n+Number(e.amount_paise),0),net=gross-commission;
       if(!entries.length||net<=0)throw new HttpException('There is no eligible delivered sales balance for this period.',409);
       const [settlement]=await q(`INSERT INTO nb.settlements(seller_id,zone_id,period_start,period_end,gross_paise,commission_paise,net_paise,requested_by,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[input.seller,seller.zone_id,input.start,input.end,gross,commission,net,actor.id,input.reason]);
       for(const entry of entries)await q('INSERT INTO nb.settlement_entries(settlement_id,ledger_entry_id) VALUES($1,$2)',[settlement.id,entry.id]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'settlement_requested\',$2,$3)',[actor.id,settlement.id,input.reason]);
       return settlement;
      });
   }
   @Post('staff/settlements/:id/approve') async approveSettlement(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),settlementId=z.uuid().parse(req.params.id);
      return db.transaction(async q=>{
       const settlement=(await q('SELECT id,zone_id,state,requested_by FROM nb.settlements WHERE id=$1 FOR UPDATE',[settlementId]))[0];
       if(!settlement||settlement.state!=='requested')throw new HttpException('Settlement is not awaiting approval.',409);
       if(!memberships.some(m=>m.zone_id===settlement.zone_id&&m.role==='finance'||m.zone_id===settlement.zone_id&&m.role==='admin'))throw new UnauthorizedException('Finance access required.');
       if(settlement.requested_by===actor.id)throw new HttpException('A different finance user must approve the settlement.',403);
       await q("UPDATE nb.settlements SET state='approved',approved_by=$2,updated_at=now() WHERE id=$1",[settlementId,actor.id]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'settlement_approved\',$2)',[actor.id,settlementId]);
       return {id:settlementId,state:'approved'};
      });
   }
   @Post('staff/settlements/:id/paid') async markSettlementPaid(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),settlementId=z.uuid().parse(req.params.id),reference=z.object({reference:z.string().trim().min(4).max(200)}).strict().parse(body).reference;
      return db.transaction(async q=>{
       const settlement=(await q('SELECT id,zone_id,state,requested_by,approved_by FROM nb.settlements WHERE id=$1 FOR UPDATE',[settlementId]))[0];
       if(!settlement||settlement.state!=='approved')throw new HttpException('Only an approved settlement can be marked paid.',409);
       if(!memberships.some(m=>m.zone_id===settlement.zone_id&&(m.role==='finance'||m.role==='admin')))throw new UnauthorizedException('Finance access required.');
       if([settlement.requested_by,settlement.approved_by].includes(actor.id))throw new HttpException('A separate finance user must record the external payout.',403);
       await q("UPDATE nb.settlements SET state='paid',paid_by=$2,payout_reference=$3,updated_at=now() WHERE id=$1",[settlementId,actor.id,reference]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,\'settlement_paid\',$2,$3)',[actor.id,settlementId,reference]);
       return {id:settlementId,state:'paid',payout_reference:reference};
      });
   }
   @Post('staff/orders/:id/refunds') async requestRefund(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),orderId=z.uuid().parse(req.params.id);
      const input=z.object({amount:z.number().int().min(100),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      return db.transaction(async q=>{
       const order=(await q('SELECT id,state,total,provider_payment,zone_id FROM nb.orders WHERE id=$1 FOR UPDATE',[orderId]))[0];
       if(!order||!['paid','delivered'].includes(order.state)||!order.provider_payment)throw new HttpException('A verified paid order is required for a refund request.',409);
       if(!memberships.some(m=>m.zone_id===order.zone_id&&(m.role==='finance'||m.role==='admin')))throw new UnauthorizedException('Finance staff access required for this zone.');
       const [reserved]=await q(`SELECT coalesce(sum(amount),0)::integer AS amount FROM nb.refunds WHERE order_id=$1
        AND state NOT IN ('failed','rejected')`,[orderId]);
       if(Number(reserved.amount)+input.amount>Number(order.total))throw new HttpException('Refund requests cannot exceed the remaining captured amount.',409);
       const [refund]=await q(`INSERT INTO nb.refunds(order_id,provider_payment,amount,reason,requested_by)
        VALUES($1,$2,$3,$4,$5) RETURNING id,order_id,amount,reason,state,created_at`,[orderId,order.provider_payment,input.amount,input.reason,actor.id]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'refund_requested')",[orderId]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'refund_requested\',$2)',[actor.id,refund.id]);
       return refund;
      });
   }
   @Post('staff/refunds/:id/approve') async approveRefund(@Req() req:Request){
      const {actor,memberships}=await this.staff(req),refundId=z.uuid().parse(req.params.id);
      configuredKey();
      const plan=await db.transaction(async q=>{
       const refund=(await q(`SELECT r.*,o.zone_id,o.id AS parent_order FROM nb.refunds r JOIN nb.orders o ON o.id=r.order_id
        WHERE r.id=$1 FOR UPDATE OF r,o`,[refundId]))[0];
       if(!refund)throw new HttpException('Refund request not found.',404);
       if(!memberships.some(m=>m.zone_id===refund.zone_id&&(m.role==='finance'||m.role==='admin')))throw new UnauthorizedException('Finance staff access required for this zone.');
       if(refund.state==='requested'){
        if(refund.requested_by===actor.id)throw new HttpException('A different finance user must approve this refund.',403);
        await q("UPDATE nb.refunds SET approved_by=$2,state='submitting',updated_at=now() WHERE id=$1",[refundId,actor.id]);
        await q("INSERT INTO nb.events(order_id,event) VALUES($1,'refund_approved')",[refund.parent_order]);
        await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'refund_approved\',$2)',[actor.id,refundId]);
       }else if(refund.state==='reconciliation'&&refund.approved_by===actor.id){
        await q("UPDATE nb.refunds SET state='submitting',updated_at=now() WHERE id=$1",[refundId]);
       }else throw new HttpException('Refund is not awaiting approval or reconciliation.',409);
       return refund;
      });
      let remote;
      try{remote=await createRazorpayRefund({paymentId:plan.provider_payment,amount:Number(plan.amount),idempotencyKey:plan.idempotency_key,receipt:plan.id,orderId:plan.parent_order});}
      catch{
       await db.transaction(q=>q("UPDATE nb.refunds SET state='reconciliation',updated_at=now() WHERE id=$1 AND state='submitting'",[refundId]));
       throw new HttpException('Refund status is uncertain. Retry reconciliation with the approving finance account.',503);
      }
      if(!remote.id||remote.payment_id!==plan.provider_payment||remote.amount!==Number(plan.amount)||remote.currency!=='INR'||!['pending','processed','failed'].includes(remote.status)){
       await db.transaction(q=>q("UPDATE nb.refunds SET state='reconciliation',updated_at=now() WHERE id=$1 AND state='submitting'",[refundId]));
       throw new HttpException('Refund response does not match the approved request.',502);
      }
      await db.transaction(async q=>{
       await q('UPDATE nb.refunds SET provider_refund=$2,provider_status=$3,state=$3,updated_at=now() WHERE id=$1',[refundId,remote.id,remote.status]);
       await q('INSERT INTO nb.events(order_id,event) VALUES($1,$2)',[plan.parent_order,'refund_'+remote.status]);
      });
      return {id:refundId,state:remote.status,providerRefund:remote.id};
   }
   @Post('staff/refunds/:id/reject') async rejectRefund(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),refundId=z.uuid().parse(req.params.id);
      const reason=z.object({reason:z.string().trim().min(4).max(500)}).strict().parse(body).reason;
      return db.transaction(async q=>{
       const refund=(await q(`SELECT r.id,r.state,r.requested_by,o.id AS order_id,o.zone_id FROM nb.refunds r
        JOIN nb.orders o ON o.id=r.order_id WHERE r.id=$1 FOR UPDATE OF r,o`,[refundId]))[0];
       if(!refund)throw new HttpException('Refund request not found.',404);
       if(!memberships.some(m=>m.zone_id===refund.zone_id&&(m.role==='finance'||m.role==='admin')))throw new UnauthorizedException('Finance staff access required for this zone.');
       if(refund.state!=='requested'||refund.requested_by===actor.id)throw new HttpException('Only a different finance user can reject a pending request.',409);
       await q("UPDATE nb.refunds SET state='rejected',rejected_by=$2,reason=reason||' | Review: '||$3,updated_at=now() WHERE id=$1",[refundId,actor.id,reason]);
       await q("INSERT INTO nb.events(order_id,event) VALUES($1,'refund_rejected')",[refund.order_id]);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,\'refund_rejected\',$2)',[actor.id,refundId]);
       return {id:refundId,state:'rejected'};
      });
   }
   @Get('staff/orders/:id') async staffOrder(@Req() req:Request){
      const {broadZoneIds,sellerIds}=await this.staff(req);const orderId=z.uuid().parse(req.params.id);
      return db.transaction(async q=>{
       const order=(await q(`SELECT o.id,o.state,o.total,o.currency,o.created_at,o.zone_id,o.point_id FROM nb.orders o WHERE o.id=$1
        AND (o.zone_id=ANY($2::uuid[]) OR EXISTS(SELECT 1 FROM nb.groups g WHERE g.order_id=o.id AND g.seller_id=ANY($3::uuid[])))`,[orderId,broadZoneIds,sellerIds]))[0];
       if(!order)throw new HttpException('Order not found.',404);
       const broad=broadZoneIds.includes(order.zone_id);
       const items=await q('SELECT seller_id,name,unit_paise,qty FROM nb.items WHERE order_id=$1 AND ($2 OR seller_id=ANY($3::uuid[])) ORDER BY seller_id,name',[orderId,broad,sellerIds]);
       const groups=await q('SELECT seller_id,state FROM nb.groups WHERE order_id=$1 AND ($2 OR seller_id=ANY($3::uuid[])) ORDER BY seller_id',[orderId,broad,sellerIds]);
       if(!broad){delete order.total;delete order.currency;}
       return {...order,items,groups};
      });
   }
   @Put('staff/orders/:id/group') async groupState(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),orderId=z.uuid().parse(req.params.id);
      const input=z.object({seller:z.uuid(),state:z.enum(['queued','preparing','ready','rejected'])}).strict().parse(body);
      return db.transaction(async q=>{
       const order=(await q("SELECT id,state,zone_id FROM nb.orders WHERE id=$1 FOR UPDATE",[orderId]))[0];
       if(!order||order.state!=='paid')throw new HttpException('Paid order not found.',404);
       const scope=memberships.find(m=>m.zone_id===order.zone_id&&(m.role==='admin'||m.role==='operations'||(m.role==='partner'&&m.seller_id===input.seller)));
       if(!scope)throw new UnauthorizedException('No staff permission for this seller and zone.');
       const group=(await q('SELECT state FROM nb.groups WHERE order_id=$1 AND seller_id=$2 FOR UPDATE',[orderId,input.seller]))[0];
       if(!group)throw new HttpException('Order group not found.',404);
       const transitions:Record<string,string[]>={waiting:['queued','rejected'],queued:['preparing','rejected'],preparing:['ready','rejected']};
       if(!transitions[group.state]?.includes(input.state))throw new HttpException('This order group cannot move to that state.',409);
       await q('UPDATE nb.groups SET state=$3 WHERE order_id=$1 AND seller_id=$2',[orderId,input.seller,input.state]);
       await q('INSERT INTO nb.events(order_id,event) VALUES($1,$2)',[orderId,'seller_group_'+input.state]);
       const updateText:Record<string,string>={queued:'The seller accepted your order.',preparing:'Your order is being prepared.',ready:'A seller has finished preparing its items.',rejected:'A seller cannot fulfill its items; support will review the order.'};
       await notifyOrder(q,orderId,'seller_group_'+input.state,'Order update',updateText[input.state]);
       if(input.state==='rejected')await q(`INSERT INTO nb.requests(subject,kind,message,zone_id,order_id,due_at)
        SELECT subject,'support',$2,zone_id,id,now()+interval '48 hours' FROM nb.orders WHERE id=$1`,[orderId,'A seller rejected its order group. Review the affected items and decide whether a partial or full refund is needed.']);
       await q('INSERT INTO nb.audit(actor,action,object_id) VALUES($1,$2,$3)',[actor.id,'seller_group_'+input.state,orderId]);
       return {orderId,seller:input.seller,state:input.state};
      });
   }
 }
 @Module({controllers:[Api]}) class AppModule {}
 const app=await NestFactory.create(AppModule,{logger:['error','warn'],rawBody:true});
 app.use(helmet());
 app.use(rateLimit({windowMs:60000,limit:200,standardHeaders:'draft-7',legacyHeaders:false}));
 app.use((req:Request,res:Response,next:()=>void)=>{
   res.set('Cache-Control','no-store');res.set('X-Request-Id',randomUUID());
   if(localGuest&&!['localhost','127.0.0.1','[::1]','10.0.2.2'].includes(req.hostname)){res.sendStatus(403);return;}
   if(!['GET','OPTIONS','HEAD'].includes(req.method) && req.headers.origin && req.headers.origin!==process.env.WEB_ORIGIN && req.headers.origin!==('http://'+req.headers.host)){
     res.sendStatus(403);return;
   }
   next();
 });
 app.useGlobalFilters({catch(error:unknown,host){
    const res=host.switchToHttp().getResponse<Response>();
    const status=error instanceof z.ZodError?400:error instanceof HttpException?error.getStatus():500;
    const message=error instanceof z.ZodError?'Check the submitted fields':error instanceof HttpException?error.message:'Server error';
    if(status>=500&&!(error instanceof HttpException))console.error('NIGHTBITE API internal error',res.get('X-Request-Id'),error instanceof Error?error.stack:'unknown error');
    res.status(status).json({status,message,requestId:res.get('X-Request-Id')});
 }});
 return app;
}
