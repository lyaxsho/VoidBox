#!/bin/sh
# No host ports, production credentials, external integrations or persistent data.
set -eu
cd "$(dirname "$0")/../.."
name=vb-check-$$
image=voidbox-backend:check-$$
cleanup() {
  docker rm -fv "$name-a" "$name-b" "$name-db" >/dev/null 2>&1 || true
  docker volume rm "$name" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker build -t "$image" .
docker network create --internal "$name" >/dev/null
docker volume create "$name" >/dev/null
docker run -d --network "$name" --network-alias db --name "$name-db" mongo:8.0 >/dev/null
export JWT_SECRET=$(openssl rand -hex 32)
export ADMIN_SECRET=$(openssl rand -hex 32)
for worker in a b; do
  docker run -d --network "$name" --network-alias "$worker" --name "$name-$worker" \
    -v "$name:/data" -e MONGODB_URL=mongodb://db:27017/voidbox_test -e JWT_SECRET -e ADMIN_SECRET \
    -e MULTI_WORKER=1 -e NODE_ENV=development -e VOIDBOX_LOCAL_DEV=1 -e LISTEN_HOST=0.0.0.0 \
    -e VOIDBOX_LOCAL_UPLOAD_DIR=/data/files -e UPLOAD_TEMP_DIR=/data/temp "$image" >/dev/null
  docker exec "$name-$worker" node -e '
    (async () => {
      for (let i=0;i<60;i++) {
        if (await fetch("http://127.0.0.1:4000/api/health").then(r=>r.ok).catch(()=>false)) return
        await new Promise(resolve=>setTimeout(resolve,500))
      }
      process.exit(1)
    })()' || { docker logs "$name-$worker"; exit 1; }
done
if [ "${1:-}" = load ]; then
  docker run --rm --network "$name" -e JWT_SECRET -e ADMIN_SECRET "$image" node test/integration/load.mjs ||
    { for worker in a b; do docker logs --tail 15 "$name-$worker"; done; exit 1; }
  for worker in a b; do echo "worker $worker peak memory: $(docker exec "$name-$worker" grep VmHWM /proc/1/status)"; done
  exit 0
fi
docker run --rm --network "$name" -e JWT_SECRET -e ADMIN_SECRET "$image" node test/integration/replicas.mjs ||
  { for worker in a b; do docker logs --tail 15 "$name-$worker"; done; exit 1; }
docker run --rm --network "$name" -v "$name:/data" -e JWT_SECRET -e ADMIN_SECRET \
  -e MULTI_WORKER=1 -e NODE_ENV=development -e VOIDBOX_LOCAL_DEV=1 \
  -e VOIDBOX_LOCAL_UPLOAD_DIR=/data/files -e UPLOAD_TEMP_DIR=/data/temp \
  "$image" node test/integration/crash-recovery.mjs
