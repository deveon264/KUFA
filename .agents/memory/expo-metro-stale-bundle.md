---
name: Expo Metro stale bundle errors
description: Why Metro syntax errors can be stale after mid-edit saves, and how to confirm
---

# Expo Metro stale bundle errors

A SyntaxError (e.g. "Adjacent JSX elements must be wrapped") in the
`artifacts/mobile: expo` workflow log can be **stale** — Metro bundles lazily and
the log file keeps the same filename, so an error logged during a mid-edit save
lingers even after the file is fixed.

**Why:** Metro only re-bundles on a client request, not on every file save, and the
workflow log is appended to the same path until the workflow is restarted.

**How to apply:** `tsc` (the `typecheck` workflow) is authoritative for JSX/TS
syntax — if it passes, the file is valid. To get a fresh Metro signal, restart the
expo workflow and look for a new `Bundled … modules` line with no errors in the
newest `/tmp/logs/artifactsmobile_expo_*.log`.
