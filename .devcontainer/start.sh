#!/bin/bash
# Codespaces gives every port an address of its own, and the site has to know it.
if [ -n "$CODESPACE_NAME" ]; then export SITE_URL="https://$CODESPACE_NAME-4321.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"; fi
echo
cat data/try-it.txt
echo "Panel: ${SITE_URL:-http://localhost:4321}/admin"
echo
npm run dev -- --host 0.0.0.0
