export type Zone={id:string,hostel:string,campus:string,enabled:boolean,synthetic:boolean,delivery_paise:number,min_paise:number,tax_bps:number,points:{id:string,name:string}[]};
export type Product={id:string,sku:string,name:string,category:string,unit:string,price_paise:number,description:string,source:'canteen'|'pantry',seller:string,available:number,disclosures:Record<string,string>};
export type Line={id:string,qty:number};
export type Ticket={id:string,kind:string,message:string,state:string,reply:string|null,created_at:string,updated_at?:string,due_at?:string};
export type Refund={id:string,amount:number,state:string,created_at:string,updated_at:string};
export type Order={id:string,state:string,total:number,currency:string,created_at:string,provider_order:string|null,subtotal?:number,discount_paise?:number,fee?:number,tax_paise?:number,coupon_code?:string|null,delivery?:{state:string,created_at:string,assigned_at:string|null,picked_up_at:string|null,delivered_at:string|null}|null,events?:{event:string,created_at:string}[],items?:{name:string,unit_paise:number,qty:number}[],groups?:{seller_id:string,state:string}[],refunds?:Refund[]};
export type StaffScope={role:string,zone_id:string,seller_id:string|null};
export type StaffOrder={id:string,state:string,total:number|null,currency:string|null,created_at:string,zone_id:string,point_id:string,items?:{seller_id:string,name:string,unit_paise:number,qty:number}[],groups?:{seller_id:string,state:string}[]};
export type StaffRefund={id:string,order_id:string,amount:number,reason:string,state:string,provider_refund:string|null,provider_status:string|null,requested_by:string,approved_by:string|null,created_at:string,zone_id:string};
export type StaffRequest={id:string,kind:string,state:string,message:string,reply:string|null,order_id:string|null,assigned_to:string|null,created_at:string,updated_at:string,due_at:string,zone_id:string};
export type StaffInventoryBatch={id:string,variant_id:string,sku:string,name:string,seller:string,lot:string,expires_at:string,on_hand:number,held:number,quarantined:boolean,available:number,zone_id:string};
export type StaffStockProduct={id:string,sku:string,name:string,seller:string,zone_id:string,published:boolean};
export type StaffDelivery={id:string,order_id:string,zone_id:string,point_id:string,rider_subject:string|null,state:string,created_at:string,assigned_at:string|null,picked_up_at:string|null,point_name:string,total:number|null,currency:string|null,items:{name:string,qty:number}[]};
export type StaffSellerProduct={id:string,seller_id:string,sku:string,name:string,category:string,unit:string,description:string,price_paise:number,disclosures:Record<string,string>,published:boolean,seller:string,zone_id:string,verification_state:string};
export type StaffSeller={id:string,zone_id:string,name:string,source:'pantry'|'canteen',verification_state:string};
export type Settlement={id:string,seller_id:string,seller:string,zone_id:string,period_start:string,period_end:string,gross_paise:number,commission_paise:number,net_paise:number,state:string,requested_by:string,approved_by:string|null,paid_by:string|null,payout_reference:string|null,reason:string};
export type PaymentHandoff={orderId:string,state:string,total:number,currency:string,providerOrder:string|null,expiresAt:string,items:{name:string,unit_paise:number,qty:number}[]};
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
  orders:()=>send<Order[]>('/orders'),order:(id:string)=>send<Order>('/orders/'+encodeURIComponent(id)),cancelOrder:(id:string)=>send<{id:string,state:string,refundState:string|null}>('/orders/'+encodeURIComponent(id)+'/cancel','POST',{}),handoverCode:(id:string)=>send<{code:string}>('/orders/'+encodeURIComponent(id)+'/handover-code'),
  createPaymentHandoff:(id:string)=>send<{ticket:string,expires_at:string}>('/orders/'+encodeURIComponent(id)+'/payment-handoff','POST',{}),
  paymentHandoff:(ticket:string)=>send<PaymentHandoff>('/payment-handoffs/'+encodeURIComponent(ticket)),
  payHandoff:(ticket:string)=>send<{key:string,orderId:string,amount:number,currency:string}>('/payment-handoffs/'+encodeURIComponent(ticket)+'/payment','POST',{}),
  verifyHandoff:(ticket:string,input:{paymentId:string,providerOrder:string,signature:string})=>send<{state:string,orderId:string}>('/payment-handoffs/'+encodeURIComponent(ticket)+'/verify-payment','POST',input),
  checkout:(input:{key:string,zone:string,point:string,lines:Line[],expected:number,couponCode?:string})=>send<Order>('/checkout','POST',input),
  quoteCoupon:(zone:string,code:string,subtotal:number)=>send<{code:string,discount_paise:number,tax_paise:number,total_paise:number}>('/coupons/quote','POST',{zone,code,subtotal}),
  pay:(id:string)=>send<{key:string,orderId:string,amount:number,currency:string}>('/orders/'+encodeURIComponent(id)+'/payment','POST',{}),
  verifyPayment:(id:string,input:{paymentId:string,providerOrder:string,signature:string})=>send<{state:string}>('/orders/'+encodeURIComponent(id)+'/verify-payment','POST',input),
  staffScopes:()=>send<StaffScope[]>('/staff/scopes'),staffOrders:()=>send<StaffOrder[]>('/staff/orders'),
  staffOrder:(id:string)=>send<StaffOrder>('/staff/orders/'+encodeURIComponent(id)),
  updateGroup:(id:string,seller:string,state:'queued'|'preparing'|'ready'|'rejected')=>send('/staff/orders/'+encodeURIComponent(id)+'/group','PUT',{seller,state}),
  paymentReviews:()=>send<{order_id:string,state:string,total:number,currency:string,provider_payment:string|null,amount:number,disposition:string,created_at:string}[]>('/staff/payment-reviews'),
  staffRefunds:()=>send<StaffRefund[]>('/staff/refunds'),
  staffRequests:()=>send<StaffRequest[]>('/staff/requests'),respondRequest:(id:string,state:'acknowledged'|'in_progress'|'resolved',reply:string)=>send('/staff/requests/'+encodeURIComponent(id)+'/respond','POST',{state,reply}),
  staffInventory:()=>send<StaffInventoryBatch[]>('/staff/inventory'),
  staffDeliveries:()=>send<StaffDelivery[]>('/staff/deliveries'),
  staffRiders:()=>send<{subject:string,zone_id:string}[]>('/staff/riders'),
  dispatchOrder:(id:string)=>send('/staff/orders/'+encodeURIComponent(id)+'/dispatch','POST',{}),
  assignRider:(id:string,subject:string)=>send('/staff/deliveries/'+encodeURIComponent(id)+'/assign','POST',{subject}),
  updateDelivery:(id:string,state:'picked_up'|'delivered',code?:string)=>send('/staff/deliveries/'+encodeURIComponent(id)+'/state','PUT',{state,...(code?{code}:{})}),
  resetHandoverCode:(id:string)=>send('/staff/deliveries/'+encodeURIComponent(id)+'/reset-code','POST',{}),
  staffStockProducts:()=>send<StaffStockProduct[]>('/staff/inventory/variants'),
  receiveBatch:(input:{variant:string,lot:string,expiresAt:string,qty:number,reason:string})=>send('/staff/inventory/batches','POST',input),
  changeBatch:(id:string,input:{onHand:number,quarantined:boolean,reason:string})=>send('/staff/inventory/batches/'+encodeURIComponent(id),'PUT',input),
  setVariantPublished:(id:string,published:boolean,reason:string)=>send('/staff/inventory/variants/'+encodeURIComponent(id)+'/published','PUT',{published,reason}),
  sellerProducts:()=>send<StaffSellerProduct[]>('/staff/seller-products'),
  catalogueSellers:()=>send<StaffSeller[]>('/staff/catalogue-sellers'),
  createSellerProduct:(input:{seller:string,sku:string,name:string,category:string,unit:string,description:string,pricePaise:number,ingredients:string,allergens:string,tax:string})=>send<StaffSellerProduct>('/staff/seller-products','POST',input),
  editSellerProduct:(id:string,input:{sku:string,name:string,category:string,unit:string,description:string,pricePaise:number,ingredients:string,allergens:string,tax:string})=>send<StaffSellerProduct>('/staff/seller-products/'+encodeURIComponent(id),'PUT',input),
  adminOverview:()=>send<any>('/staff/admin/overview'),adminCapabilities:()=>send<{superAdmin:boolean}>('/staff/admin/capabilities'),adminSellers:()=>send<any[]>('/staff/admin/sellers'),adminLocations:()=>send<any[]>('/staff/admin/locations'),adminMemberships:()=>send<any[]>('/staff/admin/memberships'),adminCoupons:()=>send<any[]>('/staff/admin/coupons'),
  createCampus:(input:Record<string,string>)=>send('/staff/admin/campuses','POST',input),
  createZone:(input:Record<string,unknown>)=>send('/staff/admin/zones','POST',input),
  updateZoneSettings:(id:string,input:Record<string,unknown>)=>send('/staff/admin/zones/'+encodeURIComponent(id)+'/service-settings','PUT',input),
  setZoneAvailability:(id:string,enabled:boolean,approvalRef:string)=>send('/staff/admin/zones/'+encodeURIComponent(id)+'/availability','PUT',{enabled,approvalRef}),
  createPoint:(id:string,name:string)=>send('/staff/admin/zones/'+encodeURIComponent(id)+'/points','POST',{name}),
  approvePoint:(id:string,approved:boolean,reference:string)=>send('/staff/admin/points/'+encodeURIComponent(id)+'/approval','PUT',{approved,reference}),
  createSeller:(zone:string,name:string,source:'pantry'|'canteen')=>send('/staff/admin/sellers','POST',{zone,name,source}),
  reviewSeller:(id:string,state:'approved'|'suspended'|'rejected',reference:string)=>send('/staff/admin/sellers/'+encodeURIComponent(id)+'/review','PUT',{state,reference}),
  grantMembership:(subject:string,zone:string,role:string,seller?:string)=>send('/staff/admin/memberships','POST',{subject,zone,role,...(seller?{seller}:{})}),
  revokeMembership:(subject:string,zone:string,role:string,seller?:string)=>send('/staff/admin/memberships','DELETE',{subject,zone,role,seller:seller??null}),
  addCommissionTerms:(zone:string,commissionBps:number,effectiveFrom:string,reference:string)=>send('/staff/admin/commission-terms','POST',{zone,commissionBps,effectiveFrom,reference}),
  setTaxTerms:(zone:string,taxBps:number,reference:string)=>send('/staff/admin/zones/'+encodeURIComponent(zone)+'/tax-terms','PUT',{taxBps,reference}),
  createCoupon:(input:Record<string,unknown>)=>send('/staff/admin/coupons','POST',input),enableCoupon:(id:string,enabled:boolean)=>send('/staff/admin/coupons/'+encodeURIComponent(id)+'/enabled','PUT',{enabled}),
  settlements:()=>send<Settlement[]>('/staff/settlements'),requestSettlement:(seller:string,start:string,end:string,reason:string)=>send<Settlement>('/staff/settlements','POST',{seller,start,end,reason}),
  approveSettlement:(id:string)=>send('/staff/settlements/'+encodeURIComponent(id)+'/approve','POST',{}),markSettlementPaid:(id:string,reference:string)=>send('/staff/settlements/'+encodeURIComponent(id)+'/paid','POST',{reference}),
  fulfillDeletion:(id:string)=>send('/staff/requests/'+encodeURIComponent(id)+'/fulfill-deletion','DELETE'),
  privacyExport:()=>send<any>('/privacy/export'),notifications:()=>send<{id:string,order_id:string|null,kind:string,title:string,body:string,read_at:string|null,created_at:string}[]>('/notifications'),readNotification:(id:string)=>send('/notifications/'+encodeURIComponent(id)+'/read','PUT',{}),
  requestRefund:(orderId:string,amount:number,reason:string)=>send('/staff/orders/'+encodeURIComponent(orderId)+'/refunds','POST',{amount,reason}),
  approveRefund:(id:string)=>send('/staff/refunds/'+encodeURIComponent(id)+'/approve','POST',{}),
  rejectRefund:(id:string,reason:string)=>send('/staff/refunds/'+encodeURIComponent(id)+'/reject','POST',{reason})
 };
}
