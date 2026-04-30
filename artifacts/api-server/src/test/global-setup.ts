import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  getBaseDatabaseUrl,
  getTestDatabaseUrl,
  TEST_DATABASE_NAME,
} from "./test-db-url";

const { Client } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../../..");

async function dropAndCreateTestDatabase(): Promise<void> {
  const baseUrl = getBaseDatabaseUrl();
  // Connect to the management database (whatever the dev URL points at)
  // so we can issue CREATE/DROP DATABASE without holding an open
  // connection to the target.
  const adminClient = new Client({ connectionString: baseUrl });
  await adminClient.connect();
  try {
    // Force-disconnect any stragglers, then drop and recreate. The
    // template0 base ensures we don't inherit objects/encodings from
    // the dev DB.
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [TEST_DATABASE_NAME],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE_NAME}"`);
    await adminClient.query(
      `CREATE DATABASE "${TEST_DATABASE_NAME}" TEMPLATE template0`,
    );
  } finally {
    await adminClient.end();
  }
}

async function pushSchema(): Promise<void> {
  const testUrl = getTestDatabaseUrl();
  // drizzle-kit reads DATABASE_URL via the shared drizzle.config.ts in
  // `lib/db`. Pointing it at the test DB and forcing through any
  // (non-existent) prompts is enough to spin up an empty schema.
  execSync("pnpm --filter @workspace/db run push-force", {
    cwd: REPO_ROOT,
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "inherit",
  });
}

async function dropTestDatabase(): Promise<void> {
  const baseUrl = getBaseDatabaseUrl();
  const adminClient = new Client({ connectionString: baseUrl });
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [TEST_DATABASE_NAME],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE_NAME}"`);
  } finally {
    await adminClient.end();
  }
}

export async function setup(): Promise<void> {
  // Stash the original URL so the worker setup file can recover it even
  // if vitest runs with a stripped env.
  if (process.env.DATABASE_URL && !process.env.ORIGINAL_DATABASE_URL) {
    process.env.ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
  }
  await dropAndCreateTestDatabase();
  await pushSchema();
}

export async function teardown(): Promise<void> {
  try {
    await dropTestDatabase();
  } catch (err) {
    // Don't mask test failures — just log so CI logs still surface
    // anything weird about teardown.
    console.error("[test] failed to drop test database:", err);
  }
}
