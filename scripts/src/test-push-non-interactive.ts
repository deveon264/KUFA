import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { dumpSchema, normaliseDump, unifiedDiff } from "./lib/schema-dump";

const { Client } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");

// Throwaway DBs — kept distinct from the schema-drift checker so the two
// can in principle run side by side without stepping on each other.
const TEST_DB_NAME = "kufa_push_noninteractive_test";
const REFERENCE_DB_NAME = "kufa_push_noninteractive_reference";

// drizzle-kit usually finishes a push in well under 10s on this repo.
// 60s gives generous headroom for slow CI machines while still failing
// loudly if the prompt path ever hangs indefinitely (the original bug).
const PUSH_TIMEOUT_MS = 60_000;

// Column we deliberately rename in the live DB to provoke drizzle-kit's
// rename-resolver prompt. Picked because `users.profile_photo` is a
// nullable text column with no foreign-key references, so renaming it
// won't cascade into the rest of the schema.
const RENAME_TABLE = "users";
const RENAME_FROM_COLUMN = "profile_photo";
const RENAME_TO_COLUMN = "profile_photo_rename_probe";

function getBaseDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL must be set so the push-non-interactive regression test can spin up a throwaway database.",
    );
  }
  return url;
}

function dbUrlFor(name: string): string {
  const parsed = new URL(getBaseDatabaseUrl());
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

async function recreateDatabase(name: string): Promise<void> {
  const adminClient = new Client({ connectionString: getBaseDatabaseUrl() });
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${name}"`);
    await adminClient.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  } finally {
    await adminClient.end();
  }
}

async function dropDatabase(name: string): Promise<void> {
  const adminClient = new Client({ connectionString: getBaseDatabaseUrl() });
  await adminClient.connect();
  try {
    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [name],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${name}"`);
  } finally {
    await adminClient.end();
  }
}

interface PushResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
}

function runPushForce(
  databaseUrl: string,
  timeoutMs: number,
): Promise<PushResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const child = spawn(
      "pnpm",
      ["--filter", "@workspace/db", "run", "push-force"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, DATABASE_URL: databaseUrl },
        // Capture stdout/stderr so we can attach them to failure messages.
        // stdin is closed — the wrapper itself feeds drizzle-kit's stdin.
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      process.stdout.write(text);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      process.stderr.write(text);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      // SIGKILL because the whole point of this test is to catch a wedged
      // wrapper that's swallowing or ignoring graceful termination.
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        code: null,
        signal: null,
        timedOut,
        durationMs: Date.now() - start,
        stdout,
        stderr: `${stderr}\n[runPushForce] spawn error: ${err.message}`,
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        code,
        signal,
        timedOut,
        durationMs: Date.now() - start,
        stdout,
        stderr,
      });
    });
  });
}

async function renameProbeColumn(databaseUrl: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      `ALTER TABLE "${RENAME_TABLE}" RENAME COLUMN "${RENAME_FROM_COLUMN}" TO "${RENAME_TO_COLUMN}"`,
    );
  } finally {
    await client.end();
  }
}

async function readUsersColumns(databaseUrl: string): Promise<string[]> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
      [RENAME_TABLE],
    );
    return result.rows.map((row) => row.column_name).sort();
  } finally {
    await client.end();
  }
}

function failureSummary(result: PushResult): string {
  return [
    `  exit code: ${result.code}`,
    `  signal:    ${result.signal ?? "(none)"}`,
    `  timed out: ${result.timedOut}`,
    `  duration:  ${result.durationMs}ms`,
    "",
    "  --- captured stdout ---",
    result.stdout.trim() || "(empty)",
    "  --- captured stderr ---",
    result.stderr.trim() || "(empty)",
  ].join("\n");
}

async function main(): Promise<void> {
  const baseUrl = getBaseDatabaseUrl();
  const testUrl = dbUrlFor(TEST_DB_NAME);
  const referenceUrl = dbUrlFor(REFERENCE_DB_NAME);
  void baseUrl; // ensure we throw early if DATABASE_URL is missing

  console.log(
    "[push-non-interactive] Verifying the push-force wrapper auto-resolves drizzle-kit's rename prompt without hanging...",
  );

  let failed = false;

  try {
    // 1. Build a clean reference DB by pushing the current schema.
    //    This is the shape we expect the test DB to converge back to.
    console.log(
      `[push-non-interactive] Step 1/4: building reference DB "${REFERENCE_DB_NAME}" from lib/db/src/schema`,
    );
    await recreateDatabase(REFERENCE_DB_NAME);
    const referencePush = await runPushForce(referenceUrl, PUSH_TIMEOUT_MS);
    if (referencePush.timedOut || referencePush.code !== 0) {
      throw new Error(
        `Reference push (against an empty DB) did not succeed cleanly:\n${failureSummary(referencePush)}`,
      );
    }

    // 2. Build the test DB the same way, then mutate it so drizzle-kit
    //    will see a rename-shaped diff on the next push.
    console.log(
      `[push-non-interactive] Step 2/4: building test DB "${TEST_DB_NAME}" and renaming "${RENAME_TABLE}.${RENAME_FROM_COLUMN}" → "${RENAME_TO_COLUMN}"`,
    );
    await recreateDatabase(TEST_DB_NAME);
    const initialPush = await runPushForce(testUrl, PUSH_TIMEOUT_MS);
    if (initialPush.timedOut || initialPush.code !== 0) {
      throw new Error(
        `Initial push against the throwaway test DB did not succeed cleanly:\n${failureSummary(initialPush)}`,
      );
    }
    await renameProbeColumn(testUrl);
    const columnsAfterRename = await readUsersColumns(testUrl);
    if (
      columnsAfterRename.includes(RENAME_FROM_COLUMN) ||
      !columnsAfterRename.includes(RENAME_TO_COLUMN)
    ) {
      throw new Error(
        `Pre-condition failed: expected "${RENAME_TABLE}" to contain "${RENAME_TO_COLUMN}" and not "${RENAME_FROM_COLUMN}". Got: ${JSON.stringify(columnsAfterRename)}`,
      );
    }

    // 3. The actual regression check. If the wrapper ever stops feeding
    //    `\r` keypresses (e.g. drizzle-kit upgrades, hanji renames its
    //    "return" key, Node changes how it labels keypress events), this
    //    push will block on the rename prompt and time out.
    console.log(
      `[push-non-interactive] Step 3/4: re-running push-force against the renamed DB (hard timeout ${PUSH_TIMEOUT_MS}ms)`,
    );
    const renamePush = await runPushForce(testUrl, PUSH_TIMEOUT_MS);
    if (renamePush.timedOut) {
      throw new Error(
        [
          "push-force WEDGED on drizzle-kit's rename prompt — the non-interactive wrapper failed to auto-answer it.",
          "This is the exact regression the wrapper exists to prevent. Inspect lib/db/scripts/push-non-interactive.mjs:",
          "  - drizzle-kit may have changed how it renders the rename resolver",
          "  - hanji may no longer treat key.name === \"return\" as 'submit'",
          "  - Node may have changed how it labels keypress events for `\\r`",
          failureSummary(renamePush),
        ].join("\n"),
      );
    }
    if (renamePush.code !== 0) {
      throw new Error(
        `push-force exited non-zero on the rename-prompt path:\n${failureSummary(renamePush)}`,
      );
    }
    console.log(
      `[push-non-interactive]   push-force completed in ${renamePush.durationMs}ms (well under the ${PUSH_TIMEOUT_MS}ms hard timeout).`,
    );

    // 4. Confirm the wrapper actually answered "create new" rather than
    //    silently skipping the change. The renamed-away column must be
    //    gone, the schema column must be back, and the full schema dump
    //    must be byte-equal to the reference DB after normalisation.
    console.log(
      "[push-non-interactive] Step 4/4: confirming the schema converged back to lib/db/src/schema",
    );
    const finalColumns = await readUsersColumns(testUrl);
    if (
      !finalColumns.includes(RENAME_FROM_COLUMN) ||
      finalColumns.includes(RENAME_TO_COLUMN)
    ) {
      throw new Error(
        `push-force exited 0 but the rename was not resolved as drop+create. Expected "${RENAME_FROM_COLUMN}" present and "${RENAME_TO_COLUMN}" absent. Got columns: ${JSON.stringify(finalColumns)}`,
      );
    }
    const expected = normaliseDump(dumpSchema(referenceUrl));
    const actual = normaliseDump(dumpSchema(testUrl));
    if (expected !== actual) {
      const diff = unifiedDiff(expected, actual);
      throw new Error(
        `push-force exited 0 but the resulting schema does not match a clean push of lib/db/src/schema:\n${diff}`,
      );
    }
    console.log(
      "[push-non-interactive] OK — wrapper answered the rename prompt and the schema matches lib/db/src/schema.",
    );
  } catch (err) {
    failed = true;
    console.error(
      "\n[push-non-interactive] FAIL —",
      err instanceof Error ? err.message : err,
    );
  } finally {
    // Always tear the throwaway DBs down, even on failure, so re-running
    // the test starts from a clean slate.
    for (const name of [TEST_DB_NAME, REFERENCE_DB_NAME]) {
      try {
        await dropDatabase(name);
      } catch (err) {
        console.error(
          `[push-non-interactive] failed to drop "${name}":`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  if (failed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[push-non-interactive] unexpected error:", err);
  process.exit(1);
});
