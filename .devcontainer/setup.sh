#!/bin/bash
# Prepares a site with sample content for trying Pressa in a browser.
set -e
npm ci
PASSWORD="$(node -p "require('node:crypto').randomBytes(9).toString('base64url')")"
npm run pressa install -- --driver sqlite --title 'Pressa' --login admin --email admin@example.com --password "$PASSWORD"
printf 'Login: admin\nPassword: %s\n' "$PASSWORD" > data/try-it.txt
