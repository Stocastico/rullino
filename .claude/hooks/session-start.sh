#!/bin/bash
# Prepares a Claude Code cloud session: workspace dependencies, a Vulkan driver for Dawn (@rullino/node's tests) and the
# Chromium that the pinned Playwright looks for. Only the dependencies are essential; the rest warns and goes on.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "$CLAUDE_PROJECT_DIR"
corepack enable >/dev/null 2>&1 || true
pnpm install --prefer-offline

if ! ls /usr/share/vulkan/icd.d/lvp_icd*.json >/dev/null 2>&1; then
  { apt-get update -qq && apt-get install -y -qq mesa-vulkan-drivers; } >/dev/null 2>&1 \
    || echo "warning: no Vulkan driver; the Dawn tests of packages/node will fail (docs/dev/traps.md)"
fi

# Playwright 1.56 wants chromium-1194; newer cloud images ship a later build with another layout.
browsers=/opt/pw-browsers
want=$browsers/chromium_headless_shell-1194
have=$(ls -d "$browsers"/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | sort -V | tail -1 || true)
if [ -n "$have" ] && [ ! -e "$want/chrome-linux/headless_shell" ]; then
  mkdir -p "$want/chrome-linux" && touch "$want/INSTALLATION_COMPLETE" && ln -s "$have" "$want/chrome-linux/headless_shell" \
    || echo "warning: could not link Chromium for Playwright (docs/dev/traps.md)"
fi
