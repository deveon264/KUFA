#!/bin/bash
set -e
export CI=true
pnpm install --frozen-lockfile --prefer-offline
# Use push-force so drizzle-kit applies data-loss schema changes
# (e.g. dropping the deprecated `messages.is_read` column) without
# prompting. The wrapped script also feeds carriage returns into
# drizzle-kit so rename-detection prompts ("Is column X created or
# renamed from Y?") get auto-answered with "create new" instead of
# hanging in CI/post-merge where stdin is non-interactive.
pnpm --filter @workspace/db run push-force
