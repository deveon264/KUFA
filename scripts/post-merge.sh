#!/bin/bash
set -e
export CI=true
pnpm install --frozen-lockfile --prefer-offline
pnpm --filter db push
