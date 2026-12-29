#!/bin/sh
# Exercise the real API and Caddy on an isolated Docker network. No host ports or user env files.
set -eu
cd "$(dirname "$0")"
name="vb-proxy-check-$$"
cleanup() {
  docker rm -fv "$name-caddy" "$name-api" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
docker build -q -t voidbox-backend:proxy-check ../../backend >/dev/null
docker network create "$name" >/dev/null
trap cleanup EXIT
docker run -d --name "$name-db" --network "$name" --network-alias db mongo:8.0 >/dev/null
docker run -d --name "$name-caddy" --network "$name" --network-alias gateway \
  -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -e VOIDBOX_API_SITE=:8080 caddy:2 >/dev/null
peer=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name-caddy")
test -n "$peer"
export JWT_SECRET="$(openssl rand -hex 48)"
docker run -d --name "$name-api" --network "$name" --network-alias api \
  -e TRUSTED_PROXY_IPS="$peer" -e MONGODB_URL=mongodb://db:27017/check -e JWT_SECRET \
  voidbox-backend:proxy-check >/dev/null
probe() {
  docker run --rm --network "$name" voidbox-backend:proxy-check node --input-type=module -e "$1"
}
probe '
  import assert from "node:assert/strict";
  for (let n = 0; n < 30; n++) {
    const res = await fetch("http://gateway:8080/api/health").catch(() => null);
    if (res?.ok) break;
    if (n === 29) throw Error("API did not become healthy via Caddy");
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  const direct = await fetch("http://api:4000/api/health");
  assert.equal(direct.status, 403);
  const res = await fetch("http://gateway:8080/api/limits");
  assert.equal(res.status, 200);
'
# Force a proxy error with dummy values, then check the structured error record.
docker stop -t 1 "$name-api" >/dev/null
probe '
  const r = await fetch("http://gateway:8080/api/s/syntheticPrivateLink?grant=syntheticGrant", {
    headers: { cookie: "session=syntheticCookie", "x-link-grant": "syntheticHeader" }
  });
  if (r.status !== 502) throw Error("Expected an upstream error");
'
logs=$(docker logs "$name-caddy" 2>&1)
echo "$logs" | grep -q 'http.log.error'
if echo "$logs" | grep -Eq 'synthetic(PrivateLink|Grant|Header|Cookie)'; then
  echo "A sensitive marker reached the Caddy log" >&2
  exit 1
fi
echo "Caddy routing, direct-peer rejection and error log checks passed"
