// Compute the URL of the dedicated test database deterministically so
// `globalSetup` (which provisions/drops the DB) and `setupFiles` running
// inside each worker (which needs to connect to it) agree on the target.
//
// We piggy-back on the workspace's existing DATABASE_URL but swap the
// database name so we never touch user data. The URL is derived purely
// from environment variables already required by the dev DB layer, so
// no extra wiring is needed.
export const TEST_DATABASE_NAME = "kufa_messages_test";

export function getBaseDatabaseUrl(): string {
  const url = process.env.ORIGINAL_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL must be set to run the test suite. The test runner provisions an isolated database alongside the dev one.",
    );
  }
  return url;
}

export function getTestDatabaseUrl(): string {
  const baseUrl = getBaseDatabaseUrl();
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${TEST_DATABASE_NAME}`;
  return parsed.toString();
}
