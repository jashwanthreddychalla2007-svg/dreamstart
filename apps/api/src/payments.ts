import {createHmac,timingSafeEqual} from 'node:crypto';

export type RazorpayOrder={id:string,amount:number,currency:string,status:string};
export type RazorpayPayment={id:string,order_id:string,amount:number,currency:string,status:string};
export type RazorpayRefund={id:string,payment_id:string,amount:number,currency:string,status:'pending'|'processed'|'failed',receipt:string|null};

function credentials(){
 const key=process.env.RAZORPAY_KEY_ID,secret=process.env.RAZORPAY_KEY_SECRET;
 if(!key||!secret) throw new Error('Payment provider is not configured');
 return {key,secret,authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64')};
}
function safeHexEqual(expected:string,provided:string){
 if(!/^[a-f0-9]{64}$/i.test(provided))return false;
 const left=Buffer.from(expected,'hex'),right=Buffer.from(provided,'hex');
 return left.length===right.length&&timingSafeEqual(left,right);
}
async function provider<T>(path:string,init:RequestInit):Promise<T>{
 const {authorization}=credentials();
 const response=await fetch('https://api.razorpay.com/v1'+path,{
  ...init,headers:{Authorization:authorization,'Content-Type':'application/json',...init.headers},
  cache:'no-store',signal:AbortSignal.timeout(10000)
 });
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data)throw new Error('Payment provider request failed');
 return data as T;
}
export function configuredKey(){return credentials().key;}
export function verifyWebhook(raw:Buffer,signature:string,secret:string){
 return safeHexEqual(createHmac('sha256',secret).update(raw).digest('hex'),signature);
}
export function verifyCheckout(orderId:string,paymentId:string,signature:string){
 const {secret}=credentials();
 return safeHexEqual(createHmac('sha256',secret).update(orderId+'|'+paymentId).digest('hex'),signature);
}
export function createRazorpayOrder(input:{receipt:string,amount:number,orderId:string}){
 return provider<RazorpayOrder>('/orders',{method:'POST',body:JSON.stringify({
  amount:input.amount,currency:'INR',receipt:input.receipt,
  notes:{nightbite_order_id:input.orderId}
 })});
}
export function getRazorpayPayment(paymentId:string){
 return provider<RazorpayPayment>('/payments/'+encodeURIComponent(paymentId),{method:'GET'});
}
export function createRazorpayRefund(input:{paymentId:string,amount:number,idempotencyKey:string,receipt:string,orderId:string}){
 return provider<RazorpayRefund>('/payments/'+encodeURIComponent(input.paymentId)+'/refund',{
  method:'POST',headers:{'X-Refund-Idempotency':input.idempotencyKey},
  body:JSON.stringify({amount:input.amount,receipt:input.receipt,notes:{nightbite_order_id:input.orderId}})
 });
}
