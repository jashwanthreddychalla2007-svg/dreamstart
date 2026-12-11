import 'reflect-metadata';
import { Body, Controller, Get, HttpException, Module, Post, Put, Query, Req, Res, UnauthorizedException, RawBodyRequest } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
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
  await q(`INSERT INTO nb.payment_events(provider_payment,provider_event_id,order_id,amount,currency,disposition)
   VALUES($1,$2,$3,$4,$5,'captured') ON CONFLICT DO NOTHING`,[input.paymentId,input.eventId,order.id,input.amount,input.currency]);
  await q("INSERT INTO nb.events(order_id,event) VALUES($1,'payment_captured'),($1,'order_paid')",[order.id]);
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
  return {state,duplicate:false};
 });
}

export async function application(db:Database, localGuest:boolean,guestCheckout=localGuest||process.env.GUEST_CHECKOUT_ENABLED==='true'){
 async function subject(req:Request,res:Response){
   if(req.headers.authorization) return (await identity(req.headers.authorization)).id;
   if(!guestCheckout)return (await identity(undefined)).id;
   const guest=guestIdentity(req.headers.cookie);
   res.cookie('nb_guest',guest.token,{httpOnly:true,sameSite:'strict',secure:!localGuest,maxAge:7*86400000,path:'/'});
   return guest.id;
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
   @Post('checkout') async checkout(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() body:unknown){
      const id=await subject(req,res);
      const input=z.object({key:z.uuid(),zone:z.uuid(),point:z.uuid(),lines:linesSchema,expected:z.number().int().positive()}).strict().parse(body);
      return db.transaction(async q=>{
        const existing=await q('SELECT id,state,total,currency,created_at FROM nb.orders WHERE subject=$1 AND key=$2',[id,input.key]);
        if(existing[0]) { res.status(200); return existing[0]; }
        const zone=(await q('SELECT id,delivery_paise,min_paise,enabled,opens,closes,tz FROM nb.zones WHERE id=$1',[input.zone]))[0];
        if(!zone?.enabled) throw new HttpException('This service area is closed.',409);
        if(!isOpenNow(new Date(),zone.opens,zone.closes,zone.tz)) throw new HttpException('Ordering is outside this location’s service hours.',409);
        if(!(await q('SELECT id FROM nb.points WHERE id=$1 AND zone_id=$2 AND approved',[input.point,input.zone]))[0]) throw new HttpException('Choose an approved handover point.',400);
        const ids=input.lines.map(line=>line.id);
        const found=await q('SELECT v.id,v.seller_id,v.name,v.price_paise,v.published,s.zone_id,s.source FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=ANY($1::uuid[]) AND s.zone_id=$2 AND s.enabled AND v.published',[ids,input.zone]);
        if(found.length!==ids.length) throw new HttpException('One or more products are unavailable.',409);
        if(new Set(found.filter(row=>row.source==='canteen').map(row=>row.seller_id)).size>1) throw new HttpException('Choose items from one canteen per order.',409);
        if(new Set(found.map(row=>row.seller_id)).size>2) throw new HttpException('An order can include products from up to two pickup points.',409);
        const subtotal=found.reduce((sum,row)=>sum+Number(row.price_paise)*(input.lines.find(line=>line.id===row.id)?.qty??0),0);
        if(subtotal<Number(zone.min_paise)) throw new HttpException('Your basket is below this location’s minimum order.',409);
        const total=subtotal+Number(zone.delivery_paise);
        if(total!==input.expected) throw new HttpException('Prices changed. Review your cart again.',409);
        const [order]=await q(`INSERT INTO nb.orders(subject,key,fingerprint,zone_id,point_id,subtotal,fee,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes') RETURNING id,state,total,currency,created_at`,
          [id,input.key,JSON.stringify(input.lines),input.zone,input.point,subtotal,zone.delivery_paise]);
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
        const order=(await q('SELECT id,state,total,currency,created_at,provider_order FROM nb.orders WHERE id=$1 AND subject=$2',[orderId,id]))[0];
        if(!order) throw new HttpException('Order not found.',404);
        const events=await q('SELECT event,created_at FROM nb.events WHERE order_id=$1 ORDER BY created_at',[orderId]);
        const items=await q('SELECT name,unit_paise,qty FROM nb.items WHERE order_id=$1 ORDER BY name',[orderId]);
        const groups=await q('SELECT seller_id,state FROM nb.groups WHERE order_id=$1 ORDER BY seller_id',[orderId]);
        const refunds=await q('SELECT id,amount,state,created_at,updated_at FROM nb.refunds WHERE order_id=$1 ORDER BY created_at',[orderId]);
        return {...order,events,items,groups,refunds};
      });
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
      if(!actor.mfa)throw new UnauthorizedException('Staff MFA required');
      const memberships=await db.transaction(q=>q('SELECT role,zone_id,seller_id FROM nb.memberships WHERE subject=$1',[actor.id]));
      const broadRoles=['admin','operations'];
      return {actor,memberships,zoneIds:[...new Set(memberships.map(x=>x.zone_id))],
       broadZoneIds:[...new Set(memberships.filter(x=>broadRoles.includes(x.role)).map(x=>x.zone_id))],
       financeZoneIds:[...new Set(memberships.filter(x=>x.role==='finance'||x.role==='admin').map(x=>x.zone_id))],
       sellerIds:[...new Set(memberships.filter(x=>x.role==='partner').map(x=>x.seller_id))]};
   }
   @Get('staff/scopes') async scopes(@Req() req:Request){return (await this.staff(req)).memberships;}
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
       const variant=(await q('SELECT v.id,v.published,s.zone_id FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id WHERE v.id=$1 FOR UPDATE OF v',[variantId]))[0];
       if(!variant)throw new HttpException('Product not found.',404);
       if(!memberships.some(m=>m.zone_id===variant.zone_id&&['operations','admin'].includes(m.role)))throw new UnauthorizedException('Operations access required for this zone.');
       await q('UPDATE nb.variants SET published=$2 WHERE id=$1',[variantId,input.published]);
       await q('INSERT INTO nb.audit(actor,action,object_id,details) VALUES($1,$2,$3,$4)',[actor.id,input.published?'variant_published':'variant_blocked',variantId,input.reason]);
       return {id:variantId,published:input.published};
      });
   }
   @Post('staff/orders/:id/refunds') async requestRefund(@Req() req:Request,@Body() body:unknown){
      const {actor,memberships}=await this.staff(req),orderId=z.uuid().parse(req.params.id);
      const input=z.object({amount:z.number().int().min(100),reason:z.string().trim().min(4).max(500)}).strict().parse(body);
      return db.transaction(async q=>{
       const order=(await q('SELECT id,state,total,provider_payment,zone_id FROM nb.orders WHERE id=$1 FOR UPDATE',[orderId]))[0];
       if(!order||order.state!=='paid'||!order.provider_payment)throw new HttpException('A verified paid order is required for a refund request.',409);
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
       const order=(await q("SELECT id,state,zone_id FROM nb.orders WHERE id=$1",[orderId]))[0];
       if(!order||order.state!=='paid')throw new HttpException('Paid order not found.',404);
       const scope=memberships.find(m=>m.zone_id===order.zone_id&&(m.role==='admin'||m.role==='operations'||(m.role==='partner'&&m.seller_id===input.seller)));
       if(!scope)throw new UnauthorizedException('No staff permission for this seller and zone.');
       const group=(await q('SELECT state FROM nb.groups WHERE order_id=$1 AND seller_id=$2 FOR UPDATE',[orderId,input.seller]))[0];
       if(!group)throw new HttpException('Order group not found.',404);
       const transitions:Record<string,string[]>={waiting:['queued','rejected'],queued:['preparing','rejected'],preparing:['ready','rejected']};
       if(!transitions[group.state]?.includes(input.state))throw new HttpException('This order group cannot move to that state.',409);
       await q('UPDATE nb.groups SET state=$3 WHERE order_id=$1 AND seller_id=$2',[orderId,input.seller,input.state]);
       await q('INSERT INTO nb.events(order_id,event) VALUES($1,$2)',[orderId,'seller_group_'+input.state]);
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
    res.status(status).json({status,message,requestId:res.get('X-Request-Id')});
 }});
 return app;
}
