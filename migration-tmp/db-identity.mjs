import { createRequire } from 'module';
const require = createRequire('/home/runner/workspace/lib/db/package.json');
const { Client } = require('pg');
const mk = c => new Client({ connectionString: c, ssl: { rejectUnauthorized: false } });

const q = `SELECT current_database() AS db,
  (SELECT system_identifier::text FROM pg_control_system()) AS sid,
  inet_server_addr()::text AS addr, version() AS ver`;

const o = mk(process.env.OLD_DATABASE_URL);
const n = mk(process.env.DATABASE_URL);
await o.connect(); await n.connect();
const oi = (await o.query(q)).rows[0];
const ni = (await n.query(q)).rows[0];
console.log('OLD  db:', oi.db, '| system_id:', oi.sid, '| host:', oi.addr);
console.log('NEW  db:', ni.db, '| system_id:', ni.sid, '| host:', ni.addr);
console.log('SAME DATABASE INSTANCE (system_id):', oi.sid === ni.sid);
console.log('SAME HOST:', oi.addr === ni.addr);
console.log('SAME DB NAME:', oi.db === ni.db);
await o.end(); await n.end();
