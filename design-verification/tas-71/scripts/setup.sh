#!/bin/bash
# Rebuild the TAS-71 verification stack. Usage: setup.sh
set -x
W=/workspace/wl; cd $W
TOKEN=$(cat $TASK_ENGINE_SECRET_FILE_GITHUB_TOKEN)
[ -d repo ] || { git -c credential.helper= clone --depth 1 --branch feat/tas-70-simplified-ui https://x-access-token:$TOKEN@github.com/cryptoapiintegration-dotcom/WorklenzCustom.git repo && (cd repo && git remote set-url origin https://github.com/cryptoapiintegration-dotcom/WorklenzCustom.git); }
mkdir -p tools && cd tools && [ -f package.json ] || npm init -y >/dev/null
npm i playwright-core embedded-postgres --no-audit --no-fund
(cd node_modules/@embedded-postgres/linux-x64 && node scripts/hydrate-symlinks.js)
cd $W/repo/worklenz-backend && npm ci --no-audit --no-fund --ignore-scripts
cd $W/repo/worklenz-frontend && npm ci --no-audit --no-fund --ignore-scripts
echo SETUP_PHASE1_DONE
B=$W/tools/node_modules/@embedded-postgres/linux-x64/native/bin; export LD_LIBRARY_PATH=$B/../lib
echo pw > $W/pwfile
$B/initdb -D $W/pgdata -U postgres --pwfile=$W/pwfile --auth=password
$B/pg_ctl -D $W/pgdata -o "-p 5432 -k $W" -l $W/pg.log start; sleep 3
node $W/scripts/initdb.js
cd $W/repo/worklenz-backend; cp .env.template .env
sed -i 's/^DB_PASSWORD=.*/DB_PASSWORD=pw/; s/^DB_HOST=.*/DB_HOST=127.0.0.1/; s#^SOCKET_IO_CORS=.*#SOCKET_IO_CORS=http://localhost:5173#; s#^SERVER_CORS=.*#SERVER_CORS=http://localhost:5173#; /^MIGRATION_DB_/d; s/^WORKLENZ_TELEMETRY_ENABLED=.*/WORKLENZ_TELEMETRY_ENABLED=false/' .env
npm run migrate:up 2>&1 | tail -3
NODE_OPTIONS=--max-old-space-size=3000 npx tsc --build tsconfig.json; echo TSC $?
npm run copy
sed -i 's/max: 100,/max: 1000000,/' build/routes/apis/slack-api-router.js
cp $W/repo/worklenz-frontend/.env.example $W/repo/worklenz-frontend/.env
echo SETUP_DONE
