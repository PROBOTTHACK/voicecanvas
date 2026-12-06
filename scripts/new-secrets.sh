#!/bin/sh
# Prints fresh random secrets for .env.prod (paste them in; nothing is saved).
set -eu
rand() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }
echo "POSTGRES_PASSWORD=$(rand 24)"
echo "VOICECANVAS_STORAGE_ACCESS_KEY=vc$(rand 8)"
echo "VOICECANVAS_STORAGE_SECRET_KEY=$(rand 24)"
