import {connect,migrate} from './db.js';
const db=await connect({url:process.env.DATABASE_URL});
try{await migrate(db);}finally{await db.close();}
