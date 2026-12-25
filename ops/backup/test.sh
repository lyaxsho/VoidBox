#!/usr/bin/env bash
# The daily run and the alarm, against a throwaway repository and a made-up clock. Linux, git, flock, python3.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd) t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
mkdir -p "$t/home" "$t/bin"; cp "$here/run.sh" "$t/home/"
export BACKUP_HOME="$t/home" BACKUP_PAUSE=0 PATH="$t/bin:$PATH" DAY SIZE=3000 MAKE=ok
git init -q --bare "$t/remote.git"; echo "$t/remote.git" > "$t/home/remote"
real=$(command -v -p date)
cat > "$t/bin/date" <<X
#!/bin/bash
[ "\$*" = '-u +%F' ] && { echo "\$DAY"; exit; }
[ "\$*" = '-u -d yesterday +%F' ] && exec $real -u -d "\$DAY -1 day" +%F
exec $real "\$@"
X
cat > "$t/bin/make" <<'X'
#!/bin/bash
echo "trying mongodb+srv://me:hunter2@host/db and me:hunter2@host"
[ "$MAKE" = fail ] && exit 1
[ "$MAKE" = junk ] && { echo '<html>' > out/new.vbk; exit; }
[ "$MAKE" = slow ] && sleep 3
{ printf VBK1; head -c "$SIZE" /dev/urandom; } > out/new.vbk
X
chmod +x "$t"/bin/*; export BACKUP_MAKE="$t/bin/make"
run() { "$t/home/run.sh" > "$t/log" 2>&1; }
names() { git -C "$t/remote.git" ls-tree --name-only copies; }
fails() { if run; then echo "NOT OK: it should fail: $1"; cat "$t/log"; exit 1; fi; grep -q "$1" "$t/log" || { echo "NOT OK: no word of: $1"; cat "$t/log"; exit 1; }; echo "ok: $1"; }
is() { [ "$1" = "$2" ] || { echo "NOT OK: $3: $1, not $2"; exit 1; }; echo "ok: $3"; }

for i in $(seq 0 99); do DAY=$($real -u -d "2026-01-01 +$i day" +%F); run || { cat "$t/log"; exit 1; }; done
is "$(names | wc -l)" 22 "after 100 days 22 copies are kept"
is "$(names | tail -14 | head -1)" voidbox-2026-03-28.vbk "the last 14 days are whole"
is "$(names | head -1)" voidbox-2026-02-08.vbk "the oldest is 8 weeks older"
is "$(git -C "$t/remote.git" rev-list --count copies)" 1 "dropped copies are in no history"
is "$(git -C "$t/home/repo.git" count-objects -v | awk '/^(count|in-pack)/{n+=$2} END{print n}')" 24 "nor on the server"
is "$(git -C "$t/remote.git" show "copies:voidbox-$DAY.vbk" | head -c 4)" VBK1 "the copy is whole there"
! grep -q hunter2 "$t/log" && grep -q 'address hidden' "$t/log" && echo "ok: no password in the log"
run; is "$(names | wc -l)" 22 "a second run on one day replaces that copy"
rm -rf "$t/home/repo.git"; run; is "$(names | wc -l)" 22 "a new server keeps the older copies"

before=$(git -C "$t/remote.git" rev-parse copies)
MAKE=fail fails "no copy was made"
! grep -q hunter2 "$t/log"
MAKE=junk fails "not a copy"
SIZE=$((96 * 1024 * 1024)) fails "too many for GitHub"
MAKE=slow run & sleep 1; cp "$t/log" /dev/null; if BACKUP_HOME="$t/home" "$t/home/run.sh" > "$t/log2" 2>&1; then echo "NOT OK: two at once"; exit 1; fi; grep -q "still being made" "$t/log2" && echo "ok: never two at once"; wait
before=$(git -C "$t/remote.git" rev-parse copies)
printf '#!/bin/sh\nexit 1\n' > "$t/remote.git/hooks/pre-receive"; chmod +x "$t/remote.git/hooks/pre-receive"
DAY=2026-05-01 fails "did not arrive"
is "$(git -C "$t/remote.git" rev-parse copies)" "$before" "a refused copy leaves the older ones"
rm "$t/remote.git/hooks/pre-receive"; echo "$t/nowhere.git" > "$t/home/remote"; fails "could not be reached"

# ── The alarm, with a stand-in for GitHub ──
python3 - "$here/watch.yml" > "$t/watch.sh" <<'X'
import sys, textwrap
print(textwrap.dedent(open(sys.argv[1]).read().split('        run: |\n')[1]))
X
cat > "$t/bin/gh" <<'X'
#!/bin/bash
[ -n "$TREE" ] || exit 1
case "$2" in */trees/*) printf "$TREE";; *) echo "${KB:-60000}";; esac
X
chmod +x "$t/bin/gh"; export REPO=a/b ALARM=false TREE KB DAY=2026-04-11
alarm() { local want=$1 word=$2 got=0; bash "$t/watch.sh" > "$t/log" 2>&1 || got=1; if [ "$got" != "$want" ] || ! grep -q "$word" "$t/log"; then echo "NOT OK: alarm: $word"; cat "$t/log"; exit 1; fi; echo "ok: alarm $want: $word"; }
TREE='2026-04-09 3000\n2026-04-10 3100\n' alarm 0 "Newest backup: 2026-04-10"
TREE='2026-04-10 3000\n' alarm 0 "Newest backup"
TREE='2026-04-08 3000\n2026-04-09 3100\n' alarm 1 "No new backup since 2026-04-09"
TREE='2026-04-09 3000\n2026-04-10 1000\n' alarm 1 "less than half"
TREE='2026-04-09 45000000\n2026-04-10 45000000\n' alarm 1 "arrived, but has"
TREE='2026-04-10 3000\n' KB=4000000 alarm 1 "repository has grown"
TREE='' alarm 1 "no backups"
TREE='2026-04-10 3000\n' ALARM=true alarm 1 "Test alarm"
echo ALL OK
