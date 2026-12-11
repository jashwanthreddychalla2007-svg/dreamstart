import type {Database} from './db.js';
export const lab={
 campus:'11111111-1111-4111-8111-111111111111', zone:'22222222-2222-4222-8222-222222222222',
 point:'33333333-3333-4333-8333-333333333333', pantry:'44444444-4444-4444-8444-444444444444',
 canteen:'55555555-5555-4555-8555-555555555555'
};
const products=[
 ['toast','Chilli cheese toast','Fresh meals','2 slices',6500,'A toasted sandwich from the test kitchen.','Bread, cheese, chilli','Wheat, milk'],
 ['popcorn','Sea salt popcorn','Snacks','35 g',3500,'A light, salty study break.','Corn, oil, salt','Check verified supplier label'],
 ['chai','Masala chai','Drinks','180 ml',2500,'Spiced tea prepared to order.','Tea, milk, spices, sugar','Milk'],
 ['brownie','Dark chocolate brownie','Bakery','1 piece',5500,'A cocoa-rich square for dessert.','Flour, cocoa, sugar, butter','Wheat, milk'],
 ['chips','Chilli potato crisps','Snacks','50 g',4000,'Crunchy crisps for the late shift.','Potatoes, oil, seasoning','Check verified supplier label'],
 ['lemon','Lime soda','Drinks','250 ml',3000,'A cold citrus drink.','Carbonated water, lime, sugar','Check verified supplier label']
] as const;
export async function seedLab(db:Database){
 await db.transaction(async q=>{
   await q('SELECT pg_advisory_xact_lock(6271844)');
   if((await q('SELECT id FROM nb.campuses WHERE id=$1',[lab.campus])).length){
     await q("UPDATE nb.zones SET tax_bps=0,tax_terms_ref='synthetic-test-only' WHERE id=$1",[lab.zone]);
     await q("UPDATE nb.points SET approval_ref='synthetic-test-only' WHERE id=$1",[lab.point]);
     await q("UPDATE nb.sellers SET verification_state='approved',approval_ref='synthetic-test-only' WHERE id=ANY($1::uuid[])",[ [lab.pantry,lab.canteen] ]);
     await q("INSERT INTO nb.commission_terms(zone_id,commission_bps,effective_from,terms_ref,approved_by) VALUES($1,0,'2020-01-01T00:00:00Z','synthetic-test-only','00000000-0000-4000-8000-000000000000') ON CONFLICT DO NOTHING",[lab.zone]);
     return;
   }
   await q("INSERT INTO nb.campuses(id,name,country,state,university,synthetic) VALUES($1,'Test campus','India','Punjab','Synthetic university',true)",[lab.campus]);
   await q("INSERT INTO nb.zones(id,campus_id,hostel,enabled,approval_ref,opens,closes,delivery_paise,tax_bps,tax_terms_ref) VALUES($1,$2,'Test hostel',true,'synthetic-test-only','00:00','00:00',1500,0,'synthetic-test-only')",[lab.zone,lab.campus]);
   await q("INSERT INTO nb.commission_terms(zone_id,commission_bps,effective_from,terms_ref,approved_by) VALUES($1,0,'2020-01-01T00:00:00Z','synthetic-test-only','00000000-0000-4000-8000-000000000000')",[lab.zone]);
   await q("INSERT INTO nb.points(id,zone_id,name,approved,approval_ref) VALUES($1,$2,'Test collection desk',true,'synthetic-test-only')",[lab.point,lab.zone]);
   for(const [id,name,source] of [[lab.pantry,'Test pantry','pantry'],[lab.canteen,'Test kitchen','canteen']]){
     await q("INSERT INTO nb.sellers(id,zone_id,name,source,enabled,verification_state,approval_ref) VALUES($1,$2,$3,$4,true,'approved','synthetic-test-only')",[id,lab.zone,name,source]);
   }
   for(const [sku,name,category,unit,price,description,ingredients,allergens] of products){
     const fresh=sku==='toast'||sku==='chai';
     const disclosures={ingredients,allergens,seller:fresh?'Test kitchen':'Test pantry',tax:'Synthetic price, no tax charged',verified_by:'synthetic fixture'};
     const [v]=await q('INSERT INTO nb.variants(seller_id,sku,name,category,unit,price_paise,description,disclosures,published) VALUES($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING id',[fresh?lab.canteen:lab.pantry,sku,name,category,unit,price,description,JSON.stringify(disclosures)]);
     await q("INSERT INTO nb.batches(variant_id,lot,expires_at,on_hand) VALUES($1,'DEV-ONLY',now()+interval '30 days',12)",[v.id]);
   }
 });
}
