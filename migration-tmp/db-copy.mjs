import { createRequire } from 'module';
const require = createRequire('/home/runner/workspace/lib/db/package.json');
const { Client } = require('pg');

const OLD = process.env.OLD_DATABASE_URL;
const NEW = process.env.DATABASE_URL;
if (!OLD || !NEW) { console.error('Missing OLD_DATABASE_URL or DATABASE_URL'); process.exit(1); }

const MODE = process.argv.includes('--run') ? 'run' : 'inspect';

function mk(conn) { return new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } }); }

const old = mk(OLD);
const neu = mk(NEW);

function norm(n) { return n.replace(/^"?public"?\./, '').replace(/"/g, ''); }

async function publicTables(c) {
  const r = await c.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`);
  return r.rows.map(x => x.table_name);
}
async function columns(c, t) {
  const r = await c.query(
    `SELECT column_name, data_type, udt_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t]);
  return r.rows;
}
async function count(c, t) {
  const r = await c.query(`SELECT count(*)::int n FROM "${t}"`);
  return r.rows[0].n;
}

async function main() {
  await old.connect();
  await neu.connect();

  const oldTables = await publicTables(old);
  const newTables = await publicTables(neu);
  const EXCLUDE = new Set(['__drizzle_migrations']);
  const tables = newTables.filter(t => oldTables.includes(t) && !EXCLUDE.has(t));
  const onlyOld = oldTables.filter(t => !newTables.includes(t) && !EXCLUDE.has(t));
  const onlyNew = newTables.filter(t => !oldTables.includes(t) && !EXCLUDE.has(t));

  // FK edges among target tables (from NEW schema)
  const fkRes = await neu.query(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
     FROM pg_constraint c WHERE c.contype='f'`);
  const edges = fkRes.rows
    .map(r => ({ child: norm(r.child), parent: norm(r.parent) }))
    .filter(e => tables.includes(e.child) && tables.includes(e.parent));
  const selfRefs = [...new Set(edges.filter(e => e.child === e.parent).map(e => e.child))];

  // topo sort: parent before child
  const deps = new Map(tables.map(t => [t, new Set()]));
  for (const e of edges) if (e.child !== e.parent) deps.get(e.child).add(e.parent);
  const order = [];
  const remaining = new Set(tables);
  while (remaining.size) {
    let progressed = false;
    for (const t of Array.from(remaining)) {
      let ready = true;
      for (const p of deps.get(t)) if (remaining.has(p)) { ready = false; break; }
      if (ready) { order.push(t); remaining.delete(t); progressed = true; }
    }
    if (!progressed) {
      console.error('WARNING cycle among:', Array.from(remaining));
      for (const t of remaining) order.push(t);
      remaining.clear();
    }
  }

  // column maps
  const newCols = {}; for (const t of tables) newCols[t] = await columns(neu, t);
  const oldColNames = {};
  for (const t of tables) oldColNames[t] = new Set((await columns(old, t)).map(c => c.column_name));

  // counts
  const oldCounts = {}; for (const t of tables) oldCounts[t] = await count(old, t);
  const newCountsBefore = {}; for (const t of tables) newCountsBefore[t] = await count(neu, t);
  const nonEmpty = tables.filter(t => newCountsBefore[t] > 0);

  console.log('=== INTROSPECTION ===');
  console.log('Target tables to copy:', tables.length);
  console.log('Only in OLD (will NOT copy):', onlyOld);
  console.log('Only in NEW (no source data):', onlyNew);
  console.log('Self-referencing FK tables:', selfRefs);
  console.log('Copy order:\n  ' + order.join('\n  '));
  console.log('\nOLD row counts:');
  for (const t of order) console.log(`  ${t}: ${oldCounts[t]}`);
  console.log('\nTarget (NEW) non-empty tables before copy:',
    nonEmpty.length ? nonEmpty.map(t => `${t}(${newCountsBefore[t]})`).join(', ') : 'NONE (empty)');

  // column drift report
  const drift = [];
  for (const t of tables) {
    const newNames = new Set(newCols[t].map(c => c.column_name));
    const missingInNew = [...oldColNames[t]].filter(c => !newNames.has(c));
    const missingInOld = [...newNames].filter(c => !oldColNames[t].has(c));
    if (missingInNew.length || missingInOld.length)
      drift.push(`  ${t}: oldOnly=[${missingInNew}] newOnly=[${missingInOld}]`);
  }
  console.log('\nColumn drift (oldOnly cols are skipped, newOnly cols get defaults):');
  console.log(drift.length ? drift.join('\n') : '  none');

  if (MODE === 'inspect') {
    console.log('\n[inspect mode] No changes made. Re-run with --run to perform the copy.');
    await old.end(); await neu.end();
    return;
  }

  // ===== RUN =====
  console.log('\n=== COPY (run mode) ===');
  await neu.query('BEGIN');
  try {
    const list = tables.map(t => `"${t}"`).join(', ');
    console.log('Truncating target tables (RESTART IDENTITY CASCADE)...');
    await neu.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);

    for (const t of order) {
      const cols = newCols[t].map(c => c.column_name).filter(cn => oldColNames[t].has(cn));
      const typeByCol = Object.fromEntries(newCols[t].map(c => [c.column_name, c]));
      const jsonCols = new Set(cols.filter(c => ['json', 'jsonb'].includes(typeByCol[c].data_type)));
      const rows = (await old.query(
        `SELECT ${cols.map(c => `"${c}"`).join(',')} FROM "${t}"`)).rows;
      if (rows.length === 0) { console.log(`  ${t}: 0`); continue; }
      const CHUNK = 200;
      let inserted = 0;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const params = []; const valuesSql = []; let p = 1;
        for (const row of slice) {
          const ph = [];
          for (const c of cols) {
            let v = row[c];
            if (v !== null && v !== undefined && jsonCols.has(c)) v = JSON.stringify(v);
            params.push(v); ph.push(`$${p++}`);
          }
          valuesSql.push(`(${ph.join(',')})`);
        }
        await neu.query(
          `INSERT INTO "${t}" (${cols.map(c => `"${c}"`).join(',')}) VALUES ${valuesSql.join(',')}`,
          params);
        inserted += slice.length;
      }
      console.log(`  ${t}: ${inserted}`);
    }

    console.log('Resetting sequences...');
    for (const t of tables) {
      for (const col of newCols[t]) {
        const r = await neu.query(`SELECT pg_get_serial_sequence($1,$2) AS seq`, [t, col.column_name]);
        const seq = r.rows[0].seq;
        if (seq) {
          await neu.query(
            `SELECT setval($1, COALESCE((SELECT MAX("${col.column_name}") FROM "${t}"),1),
               (SELECT COUNT(*)>0 FROM "${t}"))`, [seq]);
        }
      }
    }

    await neu.query('COMMIT');
    console.log('COMMIT ok');
  } catch (e) {
    await neu.query('ROLLBACK');
    console.error('ROLLBACK due to error:', e.message);
    throw e;
  }

  // verify
  console.log('\n=== VERIFY ===');
  const after = {}; for (const t of tables) after[t] = await count(neu, t);
  const mismatch = [];
  for (const t of order) {
    const ok = oldCounts[t] === after[t];
    console.log(`  ${t}: old=${oldCounts[t]} new=${after[t]} ${ok ? 'OK' : 'MISMATCH'}`);
    if (!ok) mismatch.push(t);
  }
  console.log(mismatch.length ? `\nMISMATCHES: ${mismatch.join(', ')}` : '\nAll table counts match. OK');

  await old.end(); await neu.end();
}

main().catch(e => { console.error(e); process.exit(1); });
