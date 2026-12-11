export type Zone={id:string,hostel:string,campus:string,enabled:boolean,synthetic:boolean,delivery_paise:number,min_paise:number,points:{id:string,name:string}[]};
export type Product={id:string,sku:string,name:string,category:string,unit:string,price_paise:number,description:string,source:'canteen'|'pantry',seller:string,available:number,disclosures:Record<string,string>};
export type Line={id:string,qty:number};
export type Ticket={id:string,kind:string,message:string,state:string,reply:string|null,created_at:string,updated_at?:string,due_at?:string};
export type Refund={id:string,amount:number,state:string,created_at:string,updated_at:string};
export type Order={id:string,state:string,total:number,currency:string,created_at:string,provider_order:string|null,events?:{event:string,created_at:string}[],items?:{name:string,unit_paise:number,qty:number}[],groups?:{seller_id:string,state:string}[],refunds?:Refund[]};
export type StaffScope={role:string,zone_id:string,seller_id:string|null};
export type StaffOrder={id:string,state:string,total:number|null,currency:string|null,created_at:string,zone_id:string,point_id:string,items?:{seller_id:string,name:string,unit_paise:number,qty:number}[],groups?:{seller_id:string,state:string}[]};
export type StaffRefund={id:string,order_id:string,amount:number,reason:string,state:string,provider_refund:string|null,provider_status:string|null,requested_by:string,approved_by:string|null,created_at:string,zone_id:string};
export type StaffRequest={id:string,kind:string,state:string,message:string,reply:string|null,order_id:string|null,assigned_to:string|null,created_at:string,updated_at:string,due_at:string,zone_id:string};
export type StaffInventoryBatch={id:string,variant_id:string,sku:string,name:string,seller:string,lot:string,expires_at:string,on_hand:number,held:number,quarantined:boolean,available:number,zone_id:string};
export type StaffStockProduct={id:string,sku:string,name:string,seller:string,zone_id:string,published:boolean};
export type Appearance='system'|'midnight'|'modern';
export const rupees=(paise:number)=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:paise%100?2:0,minimumFractionDigits:paise%100?2:0}).format(paise/100);
export function client(base='/api/v1', bearer?:()=>Promise<string|undefined>, transport:typeof fetch=fetch){
 async function send<T>(path:string,method='GET',body?:unknown):Promise<T>{
  const token=await bearer?.();
  const response=await transport(base+path,{method,cache:'no-store',credentials:'same-origin',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw Error(data.message??'Service unavailable. Try again.');
  return data as T;
 }
 return {
  zones:()=>send<Zone[]>('/locations'),products:(zone:string,q='')=>send<Product[]>('/products?zone='+encodeURIComponent(zone)+'&q='+encodeURIComponent(q)),
  cart:()=>send<{lines:Line[]}>('/cart'),saveCart:(lines:Line[])=>send<{lines:Line[]}>('/cart','PUT',{lines}),
  mergeGuest:()=>send<{merged:boolean,lines?:Line[]}>('/cart/merge','POST',{}),
  favorites:()=>send<{id:string}[]>('/favorites'),saveFavorites:(favorites:string[])=>send<string[]>('/favorites','PUT',{favorites}),
  prefs:()=>send<{theme:Appearance,marketing:boolean,transactional:boolean}>('/preferences'),
  savePrefs:(theme:Appearance,marketing:boolean,transactional:boolean)=>send('/preferences','PUT',{theme,marketing,transactional}),
  tickets:()=>send<Ticket[]>('/requests'),ticket:(kind:string,message:string,zone?:string,orderId?:string)=>send<Ticket>('/requests','POST',{kind,message,zone,orderId}),
  orders:()=>send<Order[]>('/orders'),order:(id:string)=>send<Order>('/orders/'+encodeURIComponent(id)),
  checkout:(input:{key:string,zone:string,point:string,lines:Line[],expected:number})=>send<Order>('/checkout','POST',input),
  pay:(id:string)=>send<{key:string,orderId:string,amount:number,currency:string}>('/orders/'+encodeURIComponent(id)+'/payment','POST',{}),
  verifyPayment:(id:string,input:{paymentId:string,providerOrder:string,signature:string})=>send<{state:string}>('/orders/'+encodeURIComponent(id)+'/verify-payment','POST',input),
  staffScopes:()=>send<StaffScope[]>('/staff/scopes'),staffOrders:()=>send<StaffOrder[]>('/staff/orders'),
  staffOrder:(id:string)=>send<StaffOrder>('/staff/orders/'+encodeURIComponent(id)),
  updateGroup:(id:string,seller:string,state:'queued'|'preparing'|'ready'|'rejected')=>send('/staff/orders/'+encodeURIComponent(id)+'/group','PUT',{seller,state}),
  paymentReviews:()=>send<{order_id:string,state:string,total:number,currency:string,provider_payment:string|null,amount:number,disposition:string,created_at:string}[]>('/staff/payment-reviews'),
  staffRefunds:()=>send<StaffRefund[]>('/staff/refunds'),
  staffRequests:()=>send<StaffRequest[]>('/staff/requests'),respondRequest:(id:string,state:'acknowledged'|'in_progress'|'resolved',reply:string)=>send('/staff/requests/'+encodeURIComponent(id)+'/respond','POST',{state,reply}),
  staffInventory:()=>send<StaffInventoryBatch[]>('/staff/inventory'),
  staffStockProducts:()=>send<StaffStockProduct[]>('/staff/inventory/variants'),
  receiveBatch:(input:{variant:string,lot:string,expiresAt:string,qty:number,reason:string})=>send('/staff/inventory/batches','POST',input),
  changeBatch:(id:string,input:{onHand:number,quarantined:boolean,reason:string})=>send('/staff/inventory/batches/'+encodeURIComponent(id),'PUT',input),
  setVariantPublished:(id:string,published:boolean,reason:string)=>send('/staff/inventory/variants/'+encodeURIComponent(id)+'/published','PUT',{published,reason}),
  requestRefund:(orderId:string,amount:number,reason:string)=>send('/staff/orders/'+encodeURIComponent(orderId)+'/refunds','POST',{amount,reason}),
  approveRefund:(id:string)=>send('/staff/refunds/'+encodeURIComponent(id)+'/approve','POST',{}),
  rejectRefund:(id:string,reason:string)=>send('/staff/refunds/'+encodeURIComponent(id)+'/reject','POST',{reason})
 };
}
