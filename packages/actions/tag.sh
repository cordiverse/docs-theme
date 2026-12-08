#!/usr/bin/env bash
# Tags a commit that contains the actions at the repository root: check/, twoslash/ and the
# bundle dist/docs-cli.mjs that they run. These directories exist only in the tagged commits.
#
# Usage: packages/actions/tag.sh <tag>...
#   Run from the repository root after `yarn build:action`; force-updates and pushes each tag.
set -euo pipefail

dir=packages/actions
cp -R "$dir/check" "$dir/twoslash" .
mkdir -p dist
cp "$dir/dist/docs-cli.mjs" dist/
git add -f check twoslash dist/docs-cli.mjs

git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  -c commit.gpgsign=false commit -q -m "chore: build actions for $(git rev-parse --short HEAD)"
refs=()
for tag in "$@"; do
  git -c tag.gpgsign=false tag -f "$tag"
  refs+=("refs/tags/$tag")
done
git push --force origin "${refs[@]}"
