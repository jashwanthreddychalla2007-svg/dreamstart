import type {Database} from './db.js';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function releaseExpiredOrders(db:Database){
 return db.transaction(async q=>{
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
   await q("INSERT INTO nb.events(order_id,event) VALUES($1,'reservation_expired')",[id]);
   released++;
  }
  return released;
 });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(!process.env.DATABASE_URL)throw Error('The local API runs its own expiry loop; standalone worker mode requires DATABASE_URL');
 const {connect}=await import('./db.js');
 const db=await connect({url:process.env.DATABASE_URL});
 let running=false;
 const run=async()=>{if(running)return;running=true;try{await releaseExpiredOrders(db);}catch(error){console.error('Order expiry worker failed',error);}finally{running=false;}};
 const timer=setInterval(run,15000);timer.unref();await run();
 const stop=async()=>{clearInterval(timer);await db.close();process.exit(0);};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
