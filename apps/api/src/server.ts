import {application} from './app.js';
import {connect,migrate} from './db.js';
import {seedLab} from './fixtures.js';
import {deliverOrderEmails,releaseExpiredOrders} from './worker.js';
const previewDeployment=process.env.NIGHTBITE_DEPLOYMENT==='preview';
if(process.env.NODE_ENV==='production'&&!previewDeployment) throw Error('Commercial release is pending acceptance review');
if(previewDeployment&&!process.env.DATABASE_URL) throw Error('Render preview requires an explicit PostgreSQL DATABASE_URL');
const db=await connect({url:process.env.DATABASE_URL});
if(!process.env.DATABASE_URL||previewDeployment){await migrate(db);await seedLab(db);}
const localGuest=!process.env.DATABASE_URL&&!process.env.SUPABASE_URL;
const app=await application(db,localGuest,localGuest||process.env.GUEST_CHECKOUT_ENABLED==='true');
const port=Number(process.env.PORT??4100),host=process.env.HOST??'127.0.0.1';
await app.listen(port,host);
console.log(`NIGHTBITE API listening on ${host}:${port}`);
let expiryRunning=false;
const expiryTimer=setInterval(async()=>{
 if(expiryRunning)return;expiryRunning=true;
 try{await releaseExpiredOrders(db);await deliverOrderEmails(db);}catch(error){console.error('Commerce worker failed',error);}finally{expiryRunning=false;}
},15000);
expiryTimer.unref();
let closing=false;
async function stop(){if(closing)return;closing=true;clearInterval(expiryTimer);await app.close();await db.close();}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
