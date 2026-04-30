#!/bin/bash
set -e
export CI=true
pnpm install --frozen-lockfile --prefer-offline
# Use push-force so drizzle-kit applies data-loss schema changes
# (e.g. dropping the deprecated `messages.is_read` column) without
# prompting. Stdin is closed in post-merge, so non-interactive only.
pnpm --filter @workspace/db run push-force
