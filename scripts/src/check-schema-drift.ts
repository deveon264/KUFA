import { execSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

const DRIFT_DATABASE_NAME = "kufa_schema_drift_check";

function getBaseDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL must be set so the drift checker can compare the live schema against a freshly-pushed copy of `lib/db/src/schema`.",
    );
  }
  return url;
}

function getDriftDatabaseUrl(): string {
  const parsed = new URL(getBaseDatabaseUrl());
  parsed.pathname = `/${DRIFT_DATABASE_NAME}`;
  return parsed.toString();
}

async function dropAndCreateDriftDatabase(): Promise<void> {
  const adminClient = new Client({ connectionString: getBaseDatabaseUrl() });
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [DRIFT_DATABASE_NAME],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${DRIFT_DATABASE_NAME}"`);
    await adminClient.query(
      `CREATE DATABASE "${DRIFT_DATABASE_NAME}" TEMPLATE template0`,
    );
  } finally {
    await adminClient.end();
  }
}

async function dropDriftDatabase(): Promise<void> {
  const adminClient = new Client({ connectionString: getBaseDatabaseUrl() });
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [DRIFT_DATABASE_NAME],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${DRIFT_DATABASE_NAME}"`);
  } finally {
    await adminClient.end();
  }
}

function pushSchemaToDriftDatabase(): void {
  // Mirror what `artifacts/api-server`'s test setup does: run drizzle-kit
  // push-force against the throwaway DB so the schema matches whatever is
  // currently committed in `lib/db/src/schema`.
  execSync("pnpm --filter @workspace/db run push-force", {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: getDriftDatabaseUrl() },
    stdio: "inherit",
  });
}

function dumpSchema(databaseUrl: string): string {
  const result = spawnSync(
    "pg_dump",
    [
      "--schema-only",
      "--no-owner",
      "--no-comments",
      "--no-privileges",
      "--no-publications",
      "--no-subscriptions",
      databaseUrl,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new Error(
      `pg_dump failed (exit ${result.status}): ${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

// pg_dump prepends a few non-deterministic lines (server version, a random
// `\restrict <session-token>` directive, and `--`-style separator comments).
// Strip them so two structurally identical schemas compare equal.
//
// We also canonicalise the column order inside `CREATE TABLE` blocks: the
// drift we care about is "this column exists in the schema but not in the
// DB" (or vice versa), not the historical order in which columns were
// appended via successive `drizzle-kit push` runs. Sorting the column
// lines inside the parens removes that source of false positives while
// still surfacing genuine added/removed/retyped columns.
function normaliseDump(dump: string): string {
  const lines = dump.split("\n");
  const filtered: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/u, "");
    if (line.startsWith("\\restrict ")) continue;
    if (line.startsWith("\\unrestrict ")) continue;
    if (line.startsWith("-- Dumped from database version")) continue;
    if (line.startsWith("-- Dumped by pg_dump version")) continue;
    if (line.startsWith("-- Name:") && line.includes("Owner:")) {
      // Strip the "; Owner: -" tail — it's stable today but harmless to drop.
      filtered.push(line.replace(/;\s*Owner:.*$/u, ""));
      continue;
    }
    filtered.push(line);
  }
  // Collapse runs of blank lines so cosmetic whitespace differences don't
  // produce a noisy diff.
  const collapsed: string[] = [];
  let blankRun = 0;
  for (const line of filtered) {
    if (line === "") {
      blankRun += 1;
      if (blankRun > 1) continue;
    } else {
      blankRun = 0;
    }
    collapsed.push(line);
  }
  return canonicaliseCreateTables(collapsed.join("\n"));
}

// Sort the column lines inside every `CREATE TABLE (...)` block so column
// order doesn't affect the diff. Each column line in pg_dump is indented
// with four spaces and ends with a comma (except the final one); we treat
// the whole bracketed body as a set of comma-terminated entries.
function canonicaliseCreateTables(dump: string): string {
  const re = /(CREATE TABLE [^(]+\()([\s\S]*?)(\n\);)/gu;
  return dump.replace(re, (_match, head, body: string, tail) => {
    // Split on top-level commas. Column definitions in pg_dump never
    // contain unbalanced parens, so a simple split-on-comma works after
    // we trim per-line leading whitespace.
    const entries = body
      .split(/,\n/u)
      .map((entry) => entry.replace(/^\n+|\s+$/gu, ""))
      .filter((entry) => entry.length > 0);
    entries.sort((a, b) => a.localeCompare(b));
    const rebuilt = entries.map((entry) => `    ${entry.trimStart()}`).join(",\n");
    return `${head}\n${rebuilt}${tail}`;
  });
}

function unifiedDiff(expected: string, actual: string): string {
  // Tiny LCS-based unified diff. Avoids pulling in a runtime dep and keeps
  // the script self-contained for CI.
  const a = expected.split("\n");
  const b = actual.split("\n");
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`- ${a[i]}`);
      i += 1;
    } else {
      out.push(`+ ${b[j]}`);
      j += 1;
    }
  }
  while (i < m) {
    out.push(`- ${a[i]}`);
    i += 1;
  }
  while (j < n) {
    out.push(`+ ${b[j]}`);
    j += 1;
  }
  // Trim long matching prefixes/suffixes for readability.
  const onlyChanges = out.filter((line) => !line.startsWith("  "));
  if (onlyChanges.length === 0) return "";
  return out.join("\n");
}

async function main(): Promise<void> {
  const baseUrl = getBaseDatabaseUrl();
  const driftUrl = getDriftDatabaseUrl();

  console.log(
    `[schema-drift] Comparing live database against a freshly-pushed copy of lib/db/src/schema...`,
  );

  await dropAndCreateDriftDatabase();
  try {
    pushSchemaToDriftDatabase();

    const expected = normaliseDump(dumpSchema(driftUrl));
    const actual = normaliseDump(dumpSchema(baseUrl));

    if (expected === actual) {
      console.log(
        "[schema-drift] OK — live database matches drizzle schema.",
      );
      return;
    }

    const diff = unifiedDiff(expected, actual);
    console.error(
      "\n[schema-drift] FAIL — the live database diverges from `lib/db/src/schema`.",
    );
    console.error(
      "[schema-drift] Run `pnpm --filter @workspace/db run push` (or `push-force` for destructive changes) to bring the dev DB back in sync, then re-run this check.",
    );
    console.error(
      "[schema-drift] Lines prefixed with `-` are present in the schema but missing from the live DB; lines with `+` are extra in the live DB.\n",
    );
    console.error(diff);
    process.exitCode = 1;
  } finally {
    try {
      await dropDriftDatabase();
    } catch (err) {
      console.error("[schema-drift] failed to drop drift DB:", err);
    }
  }
}

main().catch((err) => {
  console.error("[schema-drift] unexpected error:", err);
  process.exit(1);
});
