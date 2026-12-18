#!/usr/bin/env bash
# Desde la raíz de un checkout limpio, en un host Docker local de pruebas.
set -euo pipefail
[[ ${1:-} == --isolated-test && ${NODE_ENV:-} != production ]] || {
  echo "Uso en entorno de pruebas: bash scripts/test-rc5-isolated.sh --isolated-test" >&2
  exit 2
}
[[ -z ${DOCKER_HOST:-} && $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]] ||
  { echo "Se requiere un daemon Docker local por socket Unix." >&2; exit 2; }
[[ -f nest-cli.json && -z $(git status --porcelain) ]] ||
  { echo "Ejecutar en la raíz de un checkout limpio." >&2; exit 2; }
rev=$(git rev-parse HEAD)
echo "RC5: $rev"
ctx=$(mktemp -d /tmp/nextz-rc5.XXXXXXXXXXXX)
image="nextz-rc5-tests:${ctx##*.}"
cid=""
built=false
cleanup() {
  if [[ -s "$ctx/runner.cid" ]]; then docker stop "$(cat "$ctx/runner.cid")" >/dev/null 2>&1 || true; fi
  if [[ -n "$cid" ]]; then docker stop "$cid" >/dev/null || true; fi
  if [[ "$built" == true ]]; then docker image rm "$image" >/dev/null || true; fi
  if [[ "$ctx" == /tmp/nextz-rc5.???????????? ]]; then rm -rf -- "$ctx"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
if docker image inspect "$image" >/dev/null 2>&1; then exit 2; fi

# Fase con Internet. Solo manifiestos, código y fixtures rastreados del commit.
docker pull postgres:17
git archive "$rev" package.json package-lock.json tsconfig.json tsconfig.build.json nest-cli.json \
  'src/*.ts' 'test/*.ts' test/jest-e2e.json 'src/common/files/fixtures/*.xlsx' | tar -x -C "$ctx"
docker build -t "$image" -f - "$ctx" <<'DOCKER'
FROM node:22-bookworm-slim
WORKDIR /work
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
DOCKER
built=true

# Fase sin salida de red. El cliente y PostgreSQL comparten exclusivamente loopback.
random_pw() { docker run --rm --network none "$image" node -p "require('node:crypto').randomBytes(32).toString('hex')"; }
POSTGRES_PASSWORD=$(random_pw)
NEXTZ_TEST_MIGRATOR_PASSWORD=$(random_pw)
NEXTZ_TEST_APP_PASSWORD=$(random_pw)
export POSTGRES_PASSWORD NEXTZ_TEST_MIGRATOR_PASSWORD NEXTZ_TEST_APP_PASSWORD
cid=$(docker run --rm -d --network none --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_PASSWORD \
  -e NEXTZ_TEST_MIGRATOR_PASSWORD -e NEXTZ_TEST_APP_PASSWORD \
  postgres:17 -c listen_addresses=127.0.0.1 -c port=55473)
for i in {1..90}; do
  docker exec "$cid" pg_isready -h 127.0.0.1 -p 55473 -U postgres >/dev/null && break
  sleep 1
done
docker exec "$cid" pg_isready -h 127.0.0.1 -p 55473 -U postgres
docker exec -i "$cid" psql -p 55473 -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
\getenv mp NEXTZ_TEST_MIGRATOR_PASSWORD
\getenv ap NEXTZ_TEST_APP_PASSWORD
CREATE ROLE nextz_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'mp';
CREATE ROLE nextz_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'ap';
CREATE DATABASE nextz_session_test OWNER nextz_migrator;
CREATE DATABASE nextz_payment_test OWNER nextz_migrator;
SQL
docker run --rm -i --cidfile "$ctx/runner.cid" --network "container:$cid" \
  -e NEXTZ_TEST_APP_PASSWORD -e NEXTZ_TEST_MIGRATOR_PASSWORD \
  -e NODE_ENV=test -e DB_HOST=127.0.0.1 -e DB_DATABASE=nextz_payment_test \
  -e NEXTZ_SESSION_PORT=55473 -e NEXTZ_PAYMENT_TEST_PORT=55473 \
  "$image" bash -se <<'NODE_CONTAINER'
npm run build
node node_modules/typescript/bin/tsc --noEmit --incremental false -p tsconfig.json
node <<'JS'
const { DataSource } = require('typeorm');
async function prepare(database, baseline) {
  const db = new DataSource({
    type: 'postgres', host: '127.0.0.1', port: 55473, database,
    username: 'nextz_migrator', password: process.env.NEXTZ_TEST_MIGRATOR_PASSWORD,
    synchronize: false, migrationsRun: false,
    migrations: ['dist/db/migrations/' + (baseline ? '179738365179*' : '*') + '.js'],
  });
  await db.initialize();
  try {
    if (db.migrations.length !== (baseline ? 8 : 9)) throw Error('Migraciones inesperadas');
    await db.runMigrations();
    await db.query('GRANT USAGE ON SCHEMA public TO nextz_app');
    await db.query('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."user" TO nextz_app');
    await db.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nextz_app');
  } finally {
    await db.destroy();
  }
}
prepare('nextz_session_test', true)
  .then(() => prepare('nextz_payment_test', false))
  .catch(() => { console.error('Falló la preparación de bases aisladas'); process.exitCode = 1; });
JS
NEXTZ_PAYMENT_TEST=false npm test -- --runInBand --testPathIgnorePatterns=payment.integration.spec.ts --json --outputFile=/tmp/unit.json
NEXTZ_PAYMENT_TEST=true npm test -- --runInBand --runTestsByPath src/payment/payment.integration.spec.ts --json --outputFile=/tmp/payment.json
NEXTZ_SESSION_TEST=true npm run test:e2e -- --runInBand --json --outputFile=/tmp/e2e.json
node <<'JS'
for (const [suite, count] of Object.entries({ unit: 132, payment: 155, e2e: 26 })) {
  const result = require('/tmp/' + suite + '.json');
  if (!result.success || result.numPassedTests !== count || result.numTotalTests !== count) {
    throw Error('Resultado incompleto o conteo inesperado en ' + suite);
  }
}
console.log('RC5: 313/313');
JS
NODE_CONTAINER
