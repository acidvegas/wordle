#!/bin/sh
# wordle - Developed by acidvegas in Python (https://github.com/acidvegas)
# setup.sh

set -e
docker build -t wordle .
docker run --rm --user root -v wordle_data:/data wordle chown -R app:app /data # data made by older root containers
docker rm -f wordle 2>/dev/null || true
set --
if [ -n "$ARCADE_URL" ]; then
	set -- --network arcade -e ARCADE_URL -e "ARCADE_PUBLIC_URL=${ARCADE_PUBLIC_URL:-https://arcade.{domain\}}" -e ARCADE_GAME=wordle -e ARCADE_KEY
fi
if [ -n "$WORDLE_PUBLIC_URL" ]; then
	set -- "$@" -e WORDLE_PUBLIC_URL
fi
docker run -d \
	--name wordle \
	--restart unless-stopped \
	--cap-drop ALL \
	--security-opt no-new-privileges \
	--memory 256m \
	--pids-limit 128 \
	--read-only \
	--tmpfs /tmp \
	--tmpfs /home/app:uid=10107,gid=10107 \
	--log-driver json-file \
	--log-opt max-size=10m \
	--log-opt max-file=3 \
	-p "${WORDLE_BIND:-127.0.0.1}:20004:20004" \
	-e "WORDLE_PROXIES=${WORDLE_PROXIES:-1}" \
	-v wordle_data:/data \
	"$@" \
	wordle
