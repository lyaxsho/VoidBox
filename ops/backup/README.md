# Daily backup

Once a day (21:30 UTC) the server makes an encrypted copy of the database and sends it to a private GitHub
repository. The server has only the public key, which can close a copy but not open it.

- **Kept:** the last 14 days, and one copy a week for 8 weeks before that.
- **Alarm:** every morning a job in the private repository looks for a fresh copy. It fails when the newest one is
  missing, old or suddenly much smaller, and GitHub mails you.
- **Not in the copy:** the files themselves. They are in Telegram; the copy holds what is needed to find them.

## Set it up

On your computer, in `backend` (after `npm ci` and `npm run build`):

```
node dist/scripts/backupKey.js --out <folder outside this repository>
```

It asks for a passphrase. Keep `backup-private.pem` in two safe places, and the passphrase apart from it. **Without both,
no copy can ever be opened.** They never go to the server, into a repository or into a chat.

1. Make an empty **private** repository with a README. Add [`watch.yml`](watch.yml) to it as `.github/workflows/watch.yml`.
2. On the server: `sudo bash ops/backup/install.sh git@github.com:<you>/<repository>.git backup-public.pem backend/.env`
3. Add the line it prints as a deploy key of the private repository, with write access.
4. First copy: `sudo systemctl start voidbox-backup.service`, then `sudo systemctl enable --now voidbox-backup.timer`.
5. In the private repository: Actions, "Is there a fresh backup?", Run workflow with "Fail on purpose". The mail must
   arrive. If not: GitHub, Settings, Notifications, Actions, and switch on email for failed workflows.

## Look into a copy (once a month)

Download the newest `voidbox-....vbk` from the branch `copies` of the private repository. In `backend`:

```
node dist/scripts/restore.js --key <backup-private.pem> --file <voidbox-....vbk>
```

It says how many documents are in each collection and writes nothing. This is also the proof that you still have the
right key and passphrase.

## Restore

1. Make a new, **empty** database, for example a new cluster in Atlas, and let your own address in. Leave the old one alone.
2. Run the command above with `--into` at the end. It asks for the passphrase and the address of the new database, and
   shows neither. A wrong key, a damaged file or a database that is not empty stops it before anything is written.
3. Put the new address into `MONGODB_URL` in the server's `.env`, and start the API again.
4. If it stopped halfway (the connection broke): empty the new database and start over.

What changed after the copy was made is lost: at most about a day.

`JWT_SECRET` and the other settings in `.env` are **not** in the copy. Keep them in your password manager.

## When copies get large

| Size of one copy | What happens |
| --- | --- |
| up to 40 MB | nothing |
| over 40 MB | it still arrives, and the alarm mails you every day |
| over 95 MB | it is not sent (GitHub takes no file over 100 MB); the older copies stay, and the alarm mails you |

Then the copies need another place, such as object storage.

Dropped copies are in no history, but GitHub removes them from its disks when it likes. If the repository ever passes
3 GB, the alarm says so: make a new private repository, and run `install.sh` again with its address.
