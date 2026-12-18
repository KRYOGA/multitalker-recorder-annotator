#!/usr/bin/env bash
set -euo pipefail
tip=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/$GITHUB_REF_NAME" --jq .object.sha)
if [[ "$tip" != "$GITHUB_SHA" ]]; then
  echo "Refusing to deploy a superseded commit." >&2
  exit 1
fi
