// Runs in every vitest worker BEFORE the test files are imported. The
// `@workspace/db` module reads `DATABASE_URL` at module-load time, so we
// must point it at the isolated test database here, before any route
// handler / drizzle client is required.
import { getBaseDatabaseUrl, getTestDatabaseUrl } from "./test-db-url";

if (!process.env.ORIGINAL_DATABASE_URL && process.env.DATABASE_URL) {
  process.env.ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
}

// Touch this so a missing DATABASE_URL surfaces as a clear error rather
// than a confusing connection failure later.
getBaseDatabaseUrl();

process.env.DATABASE_URL = getTestDatabaseUrl();

// Keep JWT signing deterministic across workers regardless of how the
// dev environment is configured.
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
}
