'use client';
import {useEffect,useState} from 'react';
import {client,rupees,type PaymentHandoff} from '@nightbite/client';

const api=client();
type CheckoutResult={razorpay_payment_id:string,razorpay_order_id:string,razorpay_signature:string};
export default function PaymentHandoffPage(){
 const [ticket,setTicket]=useState(''),[order,setOrder]=useState<PaymentHandoff|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{const value=new URLSearchParams(location.hash.slice(1)).get('handoff')??'';if(value)history.replaceState(null,'',location.pathname);setTicket(value);if(!value){setError('Payment link is invalid.');return;}let active=true;const load=()=>api.paymentHandoff(value).then(row=>active&&setOrder(row)).catch(e=>active&&setError(e.message));load();const timer=setInterval(load,8000);return()=>{active=false;clearInterval(timer);};},[]);
 async function pay(){
  if(!ticket)return;setBusy(true);setError('');setNotice('');
  try{
   const intent=await api.payHandoff(ticket);
   if(!(window as any).Razorpay){const script=document.createElement('script');script.src='https://checkout.razorpay.com/v1/checkout.js';script.async=true;await new Promise<void>((resolve,reject)=>{script.onload=()=>resolve();script.onerror=()=>reject(Error('Secure checkout could not load.'));document.head.appendChild(script);});}
   const checkout=new (window as any).Razorpay({key:intent.key,order_id:intent.orderId,amount:intent.amount,currency:intent.currency,name:'NIGHTBITE',description:'Campus order '+order?.orderId,handler:async(result:CheckoutResult)=>{
    try{const verified=await api.verifyHandoff(ticket,{paymentId:result.razorpay_payment_id,providerOrder:result.razorpay_order_id,signature:result.razorpay_signature});setNotice(verified.state==='paid'?'Payment confirmed. Your order is with the seller.':'Payment received and is being reviewed.');setOrder(current=>current?{...current,state:verified.state}:current);}
    catch(e){setError(e instanceof Error?e.message:'Payment is being confirmed. This page will refresh automatically.');}
   },modal:{ondismiss:()=>setNotice('Payment was not completed. Your reservation remains active until it expires.')}});
   checkout.open();
  }catch(e){setError(e instanceof Error?e.message:'Could not start checkout.');}finally{setBusy(false);}
 }
 return <main className="content narrow"><a href="/">← NIGHTBITE</a><h1>Secure payment</h1>{error&&<p role="alert" className="feedback">{error}</p>}{notice&&<p role="status" className="feedback">{notice}</p>}{order?<section className="panel"><small>Order {order.orderId}</small><h2>{order.state.replaceAll('_',' ')}</h2>{order.items.map((item,i)=><p className="line" key={i}><span>{item.name} × {item.qty}</span><b>{rupees(item.unit_paise*item.qty)}</b></p>)}<p className="line total">Amount due <b>{rupees(order.total)}</b></p>{order.state==='awaiting_payment'?<><p>This private payment link expires with the reservation. Never share it with anyone.</p><button className="primary" disabled={busy} onClick={pay}>{busy?'Opening secure checkout…':'Pay securely'}</button></>:order.state==='paid'||order.state==='delivered'?<><p>Your order is paid.</p><a href={'nightbite://orders/'+order.orderId}>Return to NIGHTBITE app</a></>:<p>This reservation is no longer payable.</p>}</section>:!error?<p role="status">Loading secure order…</p>:null}</main>;
}
