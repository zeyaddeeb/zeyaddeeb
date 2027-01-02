#!/usr/bin/env bash
set -uo pipefail

cd "$(dirname "$0")/.."

failed=()

update() {
  local dir="$1"
  shift
  printf '\n%s: %s\n' "$dir" "$*"
  (cd "$dir" && "$@") || failed+=("$dir")
}

for lock in $(git ls-files '*Cargo.lock' '*uv.lock' '*bun.lock'); do
  dir="$(dirname "$lock")"

  case "$lock" in
    ghosts/sealed/*) ;;
    *Cargo.lock) update "$dir" cargo update ;;
    *uv.lock) update "$dir" uv lock --upgrade ;;
    *bun.lock) update "$dir" bun update -r ;;
  esac
done

if [ "${#failed[@]}" -gt 0 ]; then
  printf '\nFailed: %s\n' "${failed[*]}" >&2
  exit 1
fi
