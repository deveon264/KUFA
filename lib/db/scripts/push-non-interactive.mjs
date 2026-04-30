#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { constants } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(PACKAGE_ROOT, "drizzle.config.ts");

const require = createRequire(import.meta.url);
const drizzleKitMain = require.resolve("drizzle-kit");
const drizzleKitBin = path.join(path.dirname(drizzleKitMain), "bin.cjs");

const child = spawn(
  process.execPath,
  [drizzleKitBin, "push", "--force", "--config", CONFIG_PATH],
  { stdio: ["pipe", "inherit", "inherit"], cwd: PACKAGE_ROOT },
);

// drizzle-kit closes its stdin as soon as it's done (e.g. when there are
// no schema changes and no rename prompts to answer). Our interval below
// can race that close and write into a half-closed pipe, which Node
// surfaces as both a write callback `err` AND an `'error'` event on the
// underlying socket. The callback path is handled — but without an
// `error` listener here, the socket event becomes an unhandled exception
// and tears the process down with a non-zero exit. Swallow the expected
// pipe-closed errors; surface anything else.
if (child.stdin) {
  child.stdin.on("error", (err) => {
    if (err && (err.code === "EPIPE" || err.code === "ECONNRESET")) {
      return;
    }
    throw err;
  });
}

// drizzle-kit's rename resolver renders an interactive list (via hanji)
// with the "create new" alternative pre-highlighted at index 0. Hanji
// listens for keypress events from `readline.emitKeypressEvents` and
// submits the selection when it sees `key.name === "return"`. Node only
// reports `name: "return"` for the `\r` byte; piping `\n` instead emits
// `name: "enter"`, which hanji ignores — so we deliberately feed `\r`
// here. Continuously feeding it answers every prompt with "create new",
// matching the historical behaviour the team intended for non-interactive
// runs (post-merge, CI, test setup).
const interval = setInterval(() => {
  if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) {
    clearInterval(interval);
    return;
  }
  child.stdin.write("\r", (err) => {
    if (err) clearInterval(interval);
  });
}, 25);

const cleanup = () => {
  clearInterval(interval);
  if (child.stdin && !child.stdin.destroyed) {
    try {
      child.stdin.end();
    } catch {
      /* already closed */
    }
  }
};

child.on("error", (err) => {
  cleanup();
  console.error("[push-force] failed to spawn drizzle-kit:", err);
  process.exit(1);
});

child.on("close", (code, signal) => {
  cleanup();
  if (signal) {
    // Mirror the shell convention so the caller can detect a signaled
    // exit. `os.constants.signals` maps each name to its number.
    const signalNumber = constants.signals[signal] ?? 1;
    process.exit(128 + signalNumber);
    return;
  }
  process.exit(code ?? 0);
});

// Forward terminal signals to the child and then exit, instead of
// re-raising the signal at our own pid (which our own handler would
// re-catch, leaving the wrapper alive).
const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};
process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));
