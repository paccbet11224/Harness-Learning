#!/usr/bin/env bash
# One-command runtime setup for ACL27-Harness-Learning:
#   nvm -> Node from .nvmrc -> workspace deps -> pi CLI -> register meta plugin.
# Usage: bash scripts/setup.sh [--no-register] [--with-strategies]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NODE_VERSION="$(tr -d '[:space:]' < .nvmrc 2>/dev/null || echo 22)"
NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
export NVM_DIR

if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  echo "[setup] installing nvm into $NVM_DIR"
  tmp="$(mktemp -d)"
  curl -fsSL --connect-timeout 15 --max-time 120 -o "$tmp/nvm.tar.gz" \
    https://github.com/nvm-sh/nvm/archive/refs/tags/v0.40.3.tar.gz
  mkdir -p "$NVM_DIR"
  tar -xzf "$tmp/nvm.tar.gz" --strip-components=1 -C "$NVM_DIR"
  rm -rf "$tmp"
fi

# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"
nvm install "$NODE_VERSION" >/dev/null
nvm use "$NODE_VERSION" >/dev/null
echo "[setup] node $(node -v), npm $(npm -v)"

if [ -f package-lock.json ]; then
  npm ci --ignore-scripts
else
  npm install --ignore-scripts
fi

if ! command -v pi >/dev/null 2>&1; then
  echo "[setup] installing pi CLI (@earendil-works/pi-coding-agent@1.10.0)"
  npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.10.0
fi

NO_REGISTER=0
WITH_STRATEGIES=0
for arg in "$@"; do
  case "$arg" in
    --no-register) NO_REGISTER=1 ;;
    --with-strategies) WITH_STRATEGIES=1 ;;
  esac
done

if [ "$NO_REGISTER" -eq 0 ]; then
  pi install "$ROOT/packages/meta-plugin"
  if [ "$WITH_STRATEGIES" -eq 1 ]; then
    pi install "$ROOT/packages/strategy-ppo"
    pi install "$ROOT/packages/strategy-grpo"
  else
    echo "[setup] meta plugin installed. Install a strategy plugin separately:"
    echo "  pi install $ROOT/packages/strategy-ppo"
    echo "  pi install $ROOT/packages/strategy-grpo"
  fi
fi

echo "[setup] ready."
echo "  CLI: npm run harness -- status"
echo "  TUI: npm run tui -- --workspace ."
