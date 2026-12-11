import {connect,migrate} from './db.js';
import {seedLab} from './fixtures.js';
if(process.env.DATABASE_URL || process.env.NODE_ENV==='production') throw Error('Fixtures require the isolated local database');
const db=await connect();
try { await migrate(db); await seedLab(db); console.log('Local test catalogue ready'); }
finally { await db.close(); }
