#!/usr/bin/env bash
set -euo pipefail

REPOSITORY_URL="https://github.com/dhanmarsjacka33-cmd/lapak-kue-assyifa-new.git"

if ! command -v git >/dev/null 2>&1; then
  echo "Git belum terpasang." >&2
  exit 1
fi

if [ ! -d .git ]; then
  git init -b main
fi

git add -A
if ! git diff --cached --quiet; then
  git commit -m "chore: initialize Lapak Kue Assyifa New foundation"
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  git remote add origin "$REPOSITORY_URL"
fi

git push -u origin main
