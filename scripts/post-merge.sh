#!/bin/bash
set -e
export CI=true
pnpm install --frozen-lockfile --prefer-offline
pnpm --filter db push
# One-shot backfill for the `conversation_reads` pointer (idempotent —
# uses ON CONFLICT DO NOTHING). Required so existing chats don't show
# inflated unread counts after rolling out task #111. Safe to run on
# every merge.
pnpm --filter @workspace/api-server exec tsx ./src/scripts/backfill-conversation-reads.ts
