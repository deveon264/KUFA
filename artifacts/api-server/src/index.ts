import app from "./app";
import { seedCategories } from "./seed-categories";
import { startNotificationScheduler } from "./notification-scheduler";
import { setupRealtime } from "./lib/realtime";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await seedCategories();

  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
    startNotificationScheduler();
  });

  setupRealtime(server);
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
