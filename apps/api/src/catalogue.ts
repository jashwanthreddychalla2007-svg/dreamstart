import {z} from 'zod';
import type {Database} from './db.js';
export const uuid=z.uuid();
export const linesSchema=z.array(z.object({id:uuid,qty:z.number().int().min(1).max(30)}).strict()).max(40)
 .refine(lines=>new Set(lines.map(l=>l.id)).size===lines.length,'Duplicate product');
export async function locations(db:Database){
 return db.transaction(q=>q(`SELECT z.id,z.hostel,z.enabled,c.name AS campus,c.synthetic,z.delivery_paise,z.min_paise,z.tax_bps,
 coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)) FILTER(WHERE p.id IS NOT NULL),'[]') AS points
 FROM nb.zones z JOIN nb.campuses c ON c.id=z.campus_id LEFT JOIN nb.points p ON p.zone_id=z.id AND p.approved AND z.enabled
 GROUP BY z.id,c.id ORDER BY c.synthetic DESC,c.name`));
}
export async function products(db:Database,zone:string,search:string){
 return db.transaction(q=>q(`SELECT v.id,v.sku,v.name,v.category,v.unit,v.price_paise,v.description,v.disclosures,s.name AS seller,s.source,
 coalesce(sum(b.on_hand-b.held),0)::integer AS available
 FROM nb.variants v JOIN nb.sellers s ON s.id=v.seller_id JOIN nb.zones z ON z.id=s.zone_id
 LEFT JOIN nb.batches b ON b.variant_id=v.id AND NOT b.quarantined AND b.expires_at>now()
 WHERE v.published AND s.enabled AND s.verification_state='approved' AND z.enabled AND z.id=$1
 AND ($2='' OR to_tsvector('simple',v.name||' '||v.category) @@ plainto_tsquery('simple',$2)
 OR strpos(lower(v.name||' '||v.category||' '||s.name),lower($2))>0)
 GROUP BY v.id,s.id ORDER BY v.name LIMIT 100`,[uuid.parse(zone),z.string().max(100).parse(search)]));
}
