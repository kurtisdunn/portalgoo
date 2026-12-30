# Backups

A Portalgoo install is three things. Back up all three, and keep the key apart from the rest.

| What | Where | Why it matters |
|---|---|---|
| The secret key | `PORTALGOO_SECRET_KEY` in your `.env` | Without it, stored secrets can't be decrypted. Keep a copy in a password manager, not only next to the backup |
| The config folder | `./config` (`/config` in the container) | Your settings, dashboard layout in YAML, imported themes, uploaded fonts and assets |
| The database | `./data/portalgoo.db` for SQLite, or your Postgres or MySQL database | Users, stored secrets (encrypted), agent tokens, layout changes made in the editor, history |

The config folder is plain text and is a good fit for git, apart from anything you'd rather not commit.

## SQLite

Copy the database while Portalgoo runs with SQLite's online backup, which gives a consistent file even mid-write:

```bash
docker compose exec portalgoo node -e "
const db = require('better-sqlite3')('/data/portalgoo.db');
db.backup('/data/portalgoo-backup.db').then(() => console.log('done'))"
tar czf portalgoo-$(date +%F).tar.gz config data/portalgoo-backup.db .env
rm data/portalgoo-backup.db
```

Or stop the container for a moment and copy the folder: `docker compose stop portalgoo && tar czf portalgoo-$(date +%F).tar.gz config data .env && docker compose start portalgoo`. Copying `portalgoo.db` while it runs, without the backup call, can give a broken copy: the database uses a write-ahead log (`portalgoo.db-wal`).

## Postgres

```bash
docker compose exec -T db pg_dump -U portalgoo -Fc portalgoo > portalgoo-$(date +%F).dump
tar czf portalgoo-config-$(date +%F).tar.gz config .env
```

The minute-by-minute samples live in an unlogged table, so after a database crash Postgres empties it and up to two days of minute detail are gone; the 15-minute and hourly history is kept. A `pg_dump` includes it either way. To keep dumps small you can leave it out with `--exclude-table-data=samples_raw`.

## MySQL

```bash
mysqldump --single-transaction -h db.example.home -u portalgoo -p portalgoo > portalgoo-$(date +%F).sql
```

## Restoring

1. Install Portalgoo as in [Install](install.md), with the same `PORTALGOO_SECRET_KEY`.
2. Put the config folder back.
3. Restore the database before the first start: copy `portalgoo-backup.db` to `data/portalgoo.db` (SQLite), `pg_restore -U portalgoo -d portalgoo --clean portalgoo.dump` (Postgres) or `mysql portalgoo < portalgoo.sql` (MySQL).
4. `docker compose up -d`. Portalgoo migrates an older database to the current version at start.

If the key is lost, everything restores except stored secrets: set them again in Settings > Keys and passwords. Everyone's sessions end either way when the key changes.

## What you can skip

History can be rebuilt by waiting; users, tokens and secrets can't. If space is tight, back up the config folder and the key often and the database less often.
