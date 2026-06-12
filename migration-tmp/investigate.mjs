import { createRequire } from 'module';
const require = createRequire('/home/runner/workspace/lib/db/package.json');
const { Client } = require('pg');
const mk = c => new Client({ connectionString: c, ssl: { rejectUnauthorized: false } });

const o = mk(process.env.OLD_DATABASE_URL);
await o.connect();

console.log('=== All databases on this server (name | size) ===');
try {
  const dbs = await o.query(
    `SELECT datname, pg_size_pretty(pg_database_size(datname)) AS size, pg_database_size(datname) AS bytes
     FROM pg_database WHERE datistemplate=false ORDER BY pg_database_size(datname) DESC`);
  for (const r of dbs.rows) console.log(`  ${r.datname}: ${r.size}`);
} catch (e) { console.log('  (cannot list/size all dbs:', e.message, ')'); }

console.log('\n=== Schemas in current database ===');
const sch = await o.query(
  `SELECT schema_name FROM information_schema.schemata
   WHERE schema_name NOT IN ('pg_catalog','information_schema','pg_toast') ORDER BY schema_name`);
console.log('  ' + sch.rows.map(r => r.schema_name).join(', '));

console.log('\n=== Top tables by size (all user schemas) ===');
const tbls = await o.query(
  `SELECT schemaname, relname, n_live_tup,
     pg_size_pretty(pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname))) AS total
   FROM pg_stat_user_tables
   ORDER BY pg_total_relation_size(quote_ident(schemaname)||'.'||quote_ident(relname)) DESC
   LIMIT 40`);
if (tbls.rows.length === 0) console.log('  (no user tables with stats)');
for (const r of tbls.rows) console.log(`  ${r.schemaname}.${r.relname}: rows~${r.n_live_tup}, ${r.total}`);

console.log('\n=== Current connection role/db ===');
const who = (await o.query(`SELECT current_user AS usr, current_database() AS db`)).rows[0];
console.log(`  user=${who.usr} db=${who.db}`);

await o.end();
