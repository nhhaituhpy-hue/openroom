#!/bin/sh
# Bypass the image's automatic public-IP lookup. Only use local configuration.
set -eu
umask 077
fail() { echo 'Invalid bundled TURN settings; see docs/turn.md' >&2; exit 1; }
ipv4() {
  case "$1" in ''|*[!0-9.]*|.*|*.|*..*|0.*|127.*) fail ;; esac
  IFS=. read -r a b c d <<EOF
$1
EOF
  for octet in "$a" "$b" "$c" "$d"; do
    case "$octet" in ''|0?*|????*|*.*) fail ;; esac
    [ "$octet" -le 255 ] || fail
  done
  [ "$a" -lt 224 ] || fail
}
case "${TURN_SHARED_SECRET:-}" in ''|*[!a-fA-F0-9]*) fail ;; esac
[ "${#TURN_SHARED_SECRET}" -eq 64 ] && [ -z "${TURN_URLS:-}" ] || fail
public=${ANNOUNCED_IP:-}
local_ip=${TURN_LISTEN_IP:-$public}
ipv4 "$public"
ipv4 "$local_ip"
for port in "$RTC_MIN_PORT" "$RTC_MAX_PORT"; do
  case "$port" in ''|*[!0-9]*|0*|??????*) fail ;; esac
  [ "$port" -le 65535 ] || fail
done
[ "$RTC_MIN_PORT" -le "$RTC_MAX_PORT" ] || fail
[ "$RTC_MAX_PORT" -lt 3478 ] || [ "$RTC_MIN_PORT" -gt 3478 ] || fail
[ "$RTC_MAX_PORT" -lt 50000 ] || [ "$RTC_MIN_PORT" -gt 50255 ] || fail

# The shared key never appears in argv, logs or persistent storage. coturn
# reads its config more than once, so use a private file on the tmpfs.
conf=$(mktemp /tmp/turn.XXXXXXXX)
cat >"$conf" <<EOF
listening-ip=$local_ip
relay-ip=$local_ip
external-ip=$public/$local_ip
listening-port=3478
min-port=50000
max-port=50255
realm=openroom
fingerprint
use-auth-secret
static-auth-secret=$TURN_SHARED_SECRET
no-stun
no-tls
no-tcp-relay
no-multicast-peers
denied-peer-ip=0.0.0.0-255.255.255.255
denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
allowed-peer-ip=$public
user-quota=8
total-quota=256
pidfile=/tmp/turn.pid
log-file=/dev/null
simple-log
no-stdout-log
EOF
unset TURN_SHARED_SECRET
exec turnserver -c "$conf"
