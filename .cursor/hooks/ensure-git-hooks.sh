#!/usr/bin/env sh
exec sh "$(git rev-parse --show-toplevel 2>/dev/null)/scripts/session-ensure-git-hooks.sh" "$@"