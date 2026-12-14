#!/usr/bin/env sh
# Portable Cloud Agent start (team-harness marketplace primitive).
# Best-effort Node probe log + compare line (diagnostic only), optional exec-daemon
# WARN, then blocking ensure-hooks. Diagnostics describe THIS start process only; they do
# not describe the PATH of later, independently launched agent commands. Does **not**
# source session-path — enable PATH for start/terminals via explicit
# `. scripts/cloud-agent-session-path.sh &&` in environment.json when required.

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
REPO_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)

MARKER="team-harness-cloud-node-path"
LOG_DIR="${HOME}/.cursor"
LOG_FILE="${LOG_DIR}/${MARKER}.log"

# Set by resolve_nvmrc_expected (not via command substitution — avoids subshell).
START_EXPECTED_LABEL=""
START_PIN_NUMERIC=""
START_NVMRC_RC=0

resolve_nvmrc_expected() {
  _nvmrc="${REPO_ROOT}/.nvmrc"
  START_EXPECTED_LABEL=""
  START_PIN_NUMERIC=""
  if [ ! -f "$_nvmrc" ]; then
    START_EXPECTED_LABEL="unpinned (no .nvmrc)"
    START_NVMRC_RC=2
    return 2
  fi
  _line=$(grep -v '^[[:space:]]*#' "$_nvmrc" | grep -v '^[[:space:]]*$' | head -1 | tr -d '[:space:]')
  if [ -z "$_line" ]; then
    START_EXPECTED_LABEL="unavailable (.nvmrc empty)"
    START_NVMRC_RC=3
    return 3
  fi
  _major=$(printf '%s' "$_line" | sed 's/^v//' | cut -d. -f1)
  case "$_major" in
    '' | *[!0-9]*)
      START_EXPECTED_LABEL="unavailable (.nvmrc invalid: ${_line})"
      START_NVMRC_RC=4
      return 4
      ;;
  esac
  START_PIN_NUMERIC=$_major
  START_EXPECTED_LABEL=$_major
  START_NVMRC_RC=0
  return 0
}

node_major_from_ver() {
  _ver=$1
  case "$_ver" in
    v[0-9]*.[0-9]*.[0-9]*)
      _suffix=$(printf '%s' "$_ver" | sed 's/^v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*$//')
      [ -n "$_suffix" ] && return 1
      ;;
    v[0-9]*.[0-9]*)
      _suffix=$(printf '%s' "$_ver" | sed 's/^v[0-9][0-9]*\.[0-9][0-9]*$//')
      [ -n "$_suffix" ] && return 1
      ;;
    v[0-9]*)
      _suffix=$(printf '%s' "$_ver" | sed 's/^v[0-9][0-9]*$//')
      [ -n "$_suffix" ] && return 1
      ;;
    *)
      return 1
      ;;
  esac
  _major=$(printf '%s' "$_ver" | sed 's/^v//' | cut -d. -f1)
  case "$_major" in
    '' | *[!0-9]*)
      return 1
      ;;
  esac
  printf '%s' "$_major"
}

append_start_diagnostics() {
  set +e
  mkdir -p "$LOG_DIR"
  {
    printf '=== cloud-agent-start %s ===\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'PATH=%s\n' "$PATH"

    node_path=$(command -v node 2>/dev/null || true)
    node_ver_out=""
    actual_major=""
    actual_ready=0
    compare_actual="unavailable"

    if [ -n "$node_path" ]; then
      node_ver_out=$(node -v 2>&1)
      _node_ver_rc=$?
      printf 'node=%s\n' "$node_path"
      if [ "$_node_ver_rc" -eq 0 ]; then
        printf '%s\n' "$node_ver_out"
        if actual_major=$(node_major_from_ver "$node_ver_out"); then
          actual_ready=1
          compare_actual=$node_ver_out
        fi
      elif [ -n "$node_ver_out" ]; then
        printf '%s\n' "$node_ver_out"
      fi
    else
      printf 'node=not found\n'
    fi

    resolve_nvmrc_expected || true

    compare_binary="missing"
    if [ -n "$node_path" ]; then
      compare_binary=$node_path
    fi

    compare_tag="INDETERMINATE"
    if [ "$actual_ready" -eq 1 ]; then
      case "$START_NVMRC_RC" in
        2)
          compare_tag="UNPINNED"
          ;;
        3 | 4)
          compare_tag="INDETERMINATE"
          ;;
        0)
          if [ "$START_PIN_NUMERIC" = "$actual_major" ]; then
            compare_tag="OK"
          else
            compare_tag="MISMATCH"
          fi
          ;;
      esac
    fi

    printf 'Node: expected major=%s, actual=%s, binary=%s [%s]\n' \
      "$START_EXPECTED_LABEL" "$compare_actual" "$compare_binary" "$compare_tag"
  } >>"$LOG_FILE" 2>/dev/null
  set -e
}

append_start_diagnostics || true

node_path_probe=$(command -v node 2>/dev/null || true)
case "$node_path_probe" in
  */exec-daemon/node)
    echo "WARN: node still resolves via /exec-daemon in the cloud-agent-start process." >&2
    echo "WARN: this describes the start process only; do not rewrite that binary; see ${LOG_FILE}." >&2
    ;;
esac

# Block Cloud Agent work until agent-hooks bridge is live (fail closed, not silent skip).
ENSURE_HOOKS_MODE=wait ENSURE_HOOKS_WAIT_SECS="${ENSURE_HOOKS_START_WAIT_SECS:-120}" \
  sh "$SCRIPT_DIR/ensure-hooks.sh"