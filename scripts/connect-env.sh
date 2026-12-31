#!/usr/bin/env bash
# Agent shells read the `castaway` vault through 1Password Connect, with no prompt. Bryan's shells use the 1Password app.
# Sourced by mise ([env] in mise.toml). Connect and its tokens: bry-guy/infra selfhost/platform/connect/README.md.
# Infra's admin commands set INFRA_OP_VAULT to a vault Connect does not serve, and need Bryan's 1Password app even here:
# mise's `op` shim sources this file too.
case "${INFRA_OP_VAULT:-homelab}" in homelab | infra-developer) admin="" ;; *) admin=1 ;; esac
if [ -n "${CLAUDECODE:-}${PI_SESSION_ID:-}" ] && [ -z "$admin" ]; then
  if [ "$(uname -s)" = Darwin ]; then
    connect_token="$(security find-generic-password -s connect-token -a "$USER" -w 2>/dev/null)" || connect_token=""
    connect_host=https://connect.bry-guy.net
  else
    connect_token="$(cat "$HOME/.config/connect/token" 2>/dev/null)" || connect_token=""
    connect_host=http://connect.connect.svc:8080
  fi
  [ -z "$connect_token" ] || export OP_CONNECT_HOST="$connect_host" OP_CONNECT_TOKEN="$connect_token"
  unset connect_token connect_host
fi
unset admin
