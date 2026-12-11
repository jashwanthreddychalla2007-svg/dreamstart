import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {connect,migrate,asCustomer} from '../../apps/api/dist/db.js';
import {seedLab,lab} from '../../apps/api/dist/fixtures.js';
import {locations,products} from '../../apps/api/dist/catalogue.js';

test('Migrations and fixture installation are repeatable and the proposal stays closed',async()=>{
 const db=await connect({memory:true});
 try{
   await migrate(db); await migrate(db); await seedLab(db); await seedLab(db);
   const zones=await locations(db);
   assert.equal(zones.length,2);
   const bh=zones.find(z=>z.hostel==='BH13');
   assert.equal(bh.enabled,false);assert.deepEqual(bh.points,[]);
   assert.deepEqual(await products(db,bh.id,''),[]);
   assert.equal((await products(db,lab.zone,'chilli')).length,2);
 }finally{await db.close();}
});
test('Customer role can read and modify only its own cart',async()=>{
 const db=await connect({memory:true}), a=randomUUID(),b=randomUUID();
 try{
  await migrate(db);await seedLab(db);
  await asCustomer(db,a,q=>q('INSERT INTO nb.carts(subject) VALUES($1)',[a]));
  assert.equal((await asCustomer(db,a,q=>q('SELECT subject FROM nb.carts'))).length,1);
  assert.deepEqual(await asCustomer(db,b,q=>q('SELECT subject FROM nb.carts')),[]);
  await assert.rejects(asCustomer(db,b,q=>q('INSERT INTO nb.preferences(subject) VALUES($1)',[a])));
  await assert.rejects(asCustomer(db,a,q=>q('SELECT * FROM nb.memberships')));
  const [product]=await db.transaction(q=>q("SELECT id FROM nb.variants WHERE sku='toast'"));
  await asCustomer(db,a,q=>q('INSERT INTO nb.favorites(subject,variant_id) VALUES($1,$2)',[a,product.id]));
  assert.equal((await asCustomer(db,a,q=>q('SELECT variant_id FROM nb.favorites'))).length,1);
  assert.deepEqual(await asCustomer(db,b,q=>q('SELECT variant_id FROM nb.favorites')),[]);
  await assert.rejects(asCustomer(db,b,q=>q('INSERT INTO nb.favorites(subject,variant_id) VALUES($1,$2)',[a,product.id])));
 }finally{await db.close();}
});
