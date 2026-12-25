#!/usr/bin/env bash
# One encrypted copy of the database, sent to a private GitHub repository. Started once a day by
# voidbox-backup.timer; install.sh puts everything in place. Ends with an error when no copy arrived.
#
# The branch "copies" is one commit, made anew each time: a copy that is dropped is in no history.
set -euo pipefail
umask 077

HOME_DIR=${BACKUP_HOME:-/var/lib/voidbox-backup}   # what install.sh made
DAYS=14 WEEKS=8
MAX_BYTES=$((95 * 1024 * 1024))                    # GitHub refuses a file over 100 MB
BRANCH=refs/heads/copies
say() { echo "backup: $*"; }
die() { say "FAILED: $*" >&2; exit 1; }

cd "$HOME_DIR"
exec 9>lock
flock -n 9 || die "another copy is still being made"

today=$(date -u +%F)
new=out/new.vbk
rm -rf out && mkdir out
trap 'rm -rf "$HOME_DIR/out"' EXIT

make_copy() {
  docker rm -f voidbox-backup-copy >/dev/null 2>&1 || true
  timeout -k 30 30m docker compose -p voidbox-backup -f compose.yml run --rm -T --name voidbox-backup-copy copy </dev/null
}
# An address of the database holds its password: no line with one reaches the log.
"${BACKUP_MAKE:-make_copy}" 2>&1 | sed -E 's/[^[:space:]]*(:\/\/|@)[^[:space:]]*/[address hidden]/g' || {
  docker rm -f voidbox-backup-copy >/dev/null 2>&1 || true
  die "no copy was made"
}
[ "$(head -c 4 "$new" 2>/dev/null)" = VBK1 ] || die "what was made is not a copy"
size=$(stat -c %s "$new")
[ "$size" -le "$MAX_BYTES" ] || die "the copy has $size bytes, too many for GitHub. The older copies stay. See README.md, \"When copies get large\""

# ── Send it ──
remote=$(cat remote)
export GIT_DIR="$HOME_DIR/repo.git" GIT_WORK_TREE="$HOME_DIR" GIT_INDEX_FILE="$HOME_DIR/out/index" GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND="ssh -F none -i $HOME_DIR/deploy_key -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$HOME_DIR/known_hosts"
export GIT_AUTHOR_NAME=backup GIT_AUTHOR_EMAIL=backup@localhost GIT_COMMITTER_NAME=backup GIT_COMMITTER_EMAIL=backup@localhost
if [ ! -d "$GIT_DIR" ]; then
  env -u GIT_WORK_TREE git init -q --bare "$GIT_DIR"
  # Encrypted bytes don't get smaller: no time and memory spent on trying.
  git config core.compression 0; git config core.bigFileThreshold 256k; git config pack.threads 1; git config gc.auto 0
  git config core.logAllRefUpdates false   # it would hold on to every dropped copy
fi
net() { local n; for n in 1 2 3; do timeout 10m git "$@" && return 0; [ "$n" = 3 ] || sleep "${BACKUP_PAUSE:-30}"; done; return 1; }

there=$(net ls-remote "$remote" "$BRANCH") || die "GitHub could not be reached"
old=${there%%[[:space:]]*}
if [ -n "$old" ]; then
  net fetch -q --depth 1 "$remote" "$BRANCH" || die "the older copies could not be read"
  git read-tree "$old"
fi
git update-index --add --cacheinfo "100644,$(git hash-object -w "$new"),voidbox-$today.vbk"

# Keep the newest $DAYS, and before them the newest one of each of $WEEKS weeks.
n=0 weeks=' ' kept=0
while read -r name; do
  n=$((n + 1))
  [ "$n" -le "$DAYS" ] && continue
  day=${name#voidbox-}; week=$(date -u -d "${day%.vbk}" +%G-%V)
  if [[ $weeks != *" $week "* && $kept -lt $WEEKS ]]; then weeks+="$week "; kept=$((kept + 1)); continue; fi
  git update-index --force-remove "$name"
done < <(git ls-files 'voidbox-*.vbk' | sort -r)

commit=$(git commit-tree -m "Copies up to $today" "$(git write-tree)")
net push -q --force-with-lease="$BRANCH:$old" "$remote" "$commit:$BRANCH" || true   # looked at next
there=$(net ls-remote "$remote" "$BRANCH") || die "GitHub could not be reached after sending"
[ "${there%%[[:space:]]*}" = "$commit" ] || die "the copy did not arrive on GitHub"

git update-ref "$BRANCH" "$commit"
rm -f "$GIT_DIR/FETCH_HEAD" "$GIT_DIR/shallow"
git -c pack.window=0 repack -adq && git prune --expire=now || say "old copies on this machine were not cleaned up"
say "done: $size bytes sent, $(git ls-files | wc -l) copies kept"
