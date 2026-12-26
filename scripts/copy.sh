#!/usr/bin/env bash
set -euo pipefail

source="${1:?Usage: $0 <source image> <target image>}"
target="${2:?Usage: $0 <source image> <target image>}"

if ! docker buildx imagetools inspect "$source" >/dev/null 2>&1; then
  echo "$source is not published yet; the build that publishes it copies it"
  exit 0
fi

docker buildx imagetools create --tag "$target" "$source"
