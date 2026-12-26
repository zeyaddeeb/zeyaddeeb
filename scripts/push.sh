#!/usr/bin/env bash
set -euo pipefail

image="${1:?Usage: $0 <image> [docker build options]}"
shift
arch="$(docker version --format '{{.Server.Arch}}')"

docker buildx build --push --platform "linux/$arch" --tag "$image-$arch" "$@" .

for other in amd64 arm64; do
  if ! docker buildx imagetools inspect "$image-$other" >/dev/null 2>&1; then
    echo "$image-$other is not pushed yet; the build that pushes it publishes $image"
    exit 0
  fi
done

docker buildx imagetools create --tag "$image" "$image-amd64" "$image-arm64"
