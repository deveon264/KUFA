import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { dumpSchema, normaliseDump, unifiedDiff } from "./lib/schema-dump";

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
