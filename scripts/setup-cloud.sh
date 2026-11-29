#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

export ELECTRON_SKIP_BINARY_DOWNLOAD=1
npm ci
npm run build
npm test
