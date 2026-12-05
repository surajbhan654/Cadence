#!/bin/sh
# Prints the first free TCP port on this machine, starting at $1 (default 3000).
# Usage: PORT=$(./scripts/find-free-port.sh 8001)
set -e
port="${1:-3000}"
max_tries=50
i=0
while [ "$i" -lt "$max_tries" ]; do
  # Try, in order, whichever port-check tool is available - one of these
  # exists on virtually every dev machine / CI image.
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$port" >/dev/null 2>&1 && busy=1 || busy=0
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.settimeout(0.2)
sys.exit(0 if s.connect_ex(('127.0.0.1', $port)) == 0 else 1)
" >/dev/null 2>&1 && busy=1 || busy=0
  else
    # No port-check tool available - assume free rather than blocking forever.
    busy=0
  fi

  if [ "$busy" -eq 0 ]; then
    echo "$port"
    exit 0
  fi
  port=$((port + 1))
  i=$((i + 1))
done

echo "Could not find a free port starting at $1 after $max_tries tries" >&2
exit 1
