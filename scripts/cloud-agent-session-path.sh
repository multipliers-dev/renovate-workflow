#!/usr/bin/env sh
# Portable session PATH correction (team-harness marketplace primitive).
# Puts ${CLOUD_AGENT_NODE_PREFIX:-/usr/local}/bin first on PATH so Build-installed
# Node wins over Cloud base-image / exec-daemon precedence. Idempotent — safe to
# source repeatedly.
#
# Do not rewrite /usr/bin/node or Cursor exec-daemon binaries; only adjust PATH.
# On failure, return non-zero when sourced (does not exit the caller's shell).

team_harness_cloud_reorder_path() {
  _prefix=${CLOUD_AGENT_NODE_PREFIX:-/usr/local}
  _bin_dir="${_prefix}/bin"
  _out=""
  _saved_ifs=$IFS
  IFS=:
  for _p in $PATH; do
    [ "$_p" = "$_bin_dir" ] && continue
    [ -z "$_p" ] && continue
    if [ -n "$_out" ]; then
      _out="${_out}:${_p}"
    else
      _out="$_p"
    fi
  done
  IFS=$_saved_ifs
  if [ -n "$_out" ]; then
    PATH="${_bin_dir}:${_out}"
  else
    PATH="$_bin_dir"
  fi
  export PATH
  unset _prefix _bin_dir _out _saved_ifs _p
  return 0
}

team_harness_cloud_reorder_path || return $?
hash -r 2>/dev/null || true