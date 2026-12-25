# Self-Hosting With Docker Compose

The [Dockerfile](../apps/api/Dockerfile) packages the web app and API in one image. The [example Compose file](../deploy/compose.yml) starts PostgreSQL, runs the one-shot migration service, then starts Habits with `AUTO_MIGRATE=false`, so the server only checks the schema. A server started without that setting applies pending migrations itself before listening. You need Docker with Compose v2.

## Install

From the repository root, build the image and create a private environment file:

```bash
docker build -f apps/api/Dockerfile -t habits:local .
umask 077
touch ../habits-hosted.env
chmod 600 ../habits-hosted.env
```

Populate `../habits-hosted.env` with the following settings. Run the generators in a private shell and save the values directly to your environment file or secret store. Keep this file out of source control.

| Variable | Value |
| --- | --- |
| `POSTGRES_PASSWORD` | PostgreSQL superuser password. Generate with `openssl rand -hex 32` |
| `DB_PASSWORD` | Separate password for the `habits` database user. Generate with `openssl rand -hex 32` |
| `AUTH_PUBLIC_URL` | The address people open: your HTTPS URL without a path, or `http://localhost:3000` on the host. Sign-in works at this address only |
| `AUTH_ENCRYPTION_KEY` | Generate with `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '=\n'` |
| `AUTH_SETUP_TOKEN` | Generate with `openssl rand -hex 32` and save for first setup |
| `AUTH_OPAQUE_SETUP` | Capture stdout once from `docker run --rm --log-driver=none habits:local opaque-setup` |
| `AUTH_OPAQUE_SETUP_PREVIOUS` | Optional. The previous OPAQUE setup during a rotation. Unset by default |
| `AUTH_TRUSTED_PROXIES` | Optional. Proxy IP addresses or CIDRs for trusted forwarding |
| `AUTH_LOCKOUT_THRESHOLD` | Optional. Consecutive unproven password attempts before lockout. Defaults to `5` |
| `AUTH_LOCKOUT_MINUTES` | Optional. First lockout duration in minutes, doubling thereafter. Defaults to `15` |
| `AUTH_LOCKOUT_MAX_MINUTES` | Optional. Maximum lockout duration in minutes. Defaults to `60` |
| `AUTH_IP_FAILURE_LIMIT` | Optional. Failed sign-ins per client IP per 15 minutes. Defaults to `30` |
| `TASKIES_LINKS_ENABLED` | Optional. Enable only when pairing Taskies. Defaults to `false` |
| `CORS_ALLOWED_ORIGINS` | Optional. Exact origins for browser integrations, for example `https://tasks.example.org` |

The example uses the `habits` database and application role, a persistent `postgres_data` volume and a loopback listener on port `3000`. It uses `DB_SSL=false` for PostgreSQL on the private Compose network. Keep TLS enabled when connecting to an external database.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait
curl --retry 10 --retry-delay 1 --retry-connrefused -fsS http://localhost:3000/health/ready
```

For remote use, terminate HTTPS at a reverse proxy and forward the full site to `127.0.0.1:3000`. The server closes a connection that takes over 10 seconds to send its request headers, serves up to 1,024 connections at once and answers `408` with `REQUEST_TIMEOUT` when a request takes longer than 30 seconds. On `SIGTERM` it stops accepting connections, gives open requests 8 seconds to finish, drops the rest and exits. Docker kills a container after 10 seconds. Set the proxy's idle timeout for upstream connections below 10 seconds if it reuses them. Clear untrusted client forwarding headers at the public edge and set `AUTH_TRUSTED_PROXIES` to the proxy addresses seen by Habits. The same-origin web app needs no CORS setting.

At the public proxy, set a finite timeout for reading responses from Habits and a response write timeout for clients that stop reading. Allow more than 30 seconds for the upstream response so Habits can return its own request timeout. Limit concurrent connections per client IP at the proxy so one address cannot consume all server connections. Base the limit on the client address verified at the edge and account for clients that share an IP. In nginx, use `proxy_read_timeout`, `send_timeout` and `limit_conn` with a per-address zone.

## First Administrator

1. Open the address in `AUTH_PUBLIC_URL`. The browser needs a secure context for RSAuth OPAQUE. Localhost meets this requirement.
2. On **Set Up Habits**, enter your username, display name, **Setup Token** and a password of at least 12 characters. Select **Create Administrator**.
3. Create a habit, record a completion, sign out and sign in again. The hosted account stores records in PostgreSQL. The browser keeps its session token in memory, so refreshing or closing the page requires signing in again. Returning to an open tab loads changes from other devices. A lost connection keeps the session, and **Try Again** reloads the saved habits.

With the default registration policy, first setup ends when an administrator exists. Keep `AUTH_SETUP_TOKEN` configured, and keep the encryption key and OPAQUE setup stable.

To rotate the OPAQUE setup, move the current value to `AUTH_OPAQUE_SETUP_PREVIOUS` and put the newly generated value in `AUTH_OPAQUE_SETUP` in the same private environment file. Recreate `app` with `docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait app`. Follow the [RSAuth rotation guide](https://github.com/atb00ker/rsauth/blob/main/docs/integration.md#rotate-the-setup) to check when you can remove the previous setup, then recreate `app` again.

## End-to-End Encryption

Each person can turn on encryption for their account in **Settings**. You cannot read an encrypted account's habits or restore them for someone who lost every way to unlock. An administrator password reset ends unlocking with the old password, so the person then needs their recovery key, passphrase or security key. Security keys work on the domain where they were added, so changing the domain ends them. See [what the server still sees](./adr/006-end-to-end-encryption.md#what-the-server-sees).

## Upgrade

1. Read the target version's release notes and make a backup. For pre-1.0 builds, check migration compatibility before applying the new version to an existing database.
2. Tag the running image for rollback with `docker image tag habits:local habits:rollback`, then build the target checkout with `docker build -f apps/api/Dockerfile -t habits:local .`. Keep the matching backup with the rollback image.
3. Stop `app` with Compose, then repeat the install command to apply migrations and restart Habits. Preserve the environment file and database volume.
4. Check `/health/ready`, then sign in and verify that an existing habit and its completion history are present. If a schema change prevents rollback to the old image, restore the matching backup into a fresh database.

## Account Storage

A hosted account can store up to 50,000 habits and completion records combined. Deleted records still count because their tombstones keep offline devices from restoring removed data. At the limit, people can read, update and delete existing records. New records are refused. Replacing a completion’s readable identifier during encryption can reuse the space released by the old identifier.

## Backup and Restore

Back up the whole Habits database, including the `auth` schema. Store the dump and a separate encrypted copy of the deployment secrets off the host. Keep the image version or source revision with the backup so you can restore to a matching schema.

Backups taken before someone turns on end-to-end encryption still contain readable copies of their habits. Protect those backups for as long as you keep them.

```bash
umask 077
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T postgres \
  pg_dump -U postgres -d habits -Fc > habits.dump
```

A database restore can bring back signed-out sessions, spent tokens, old passwords, and accounts or privileges that were removed. Keep the reverse proxy route closed to users until the access checks below pass. Restore into a fresh volume, such as on a recovery host, using the matching image and Compose file. Recover the backup's `AUTH_ENCRYPTION_KEY` and `AUTH_OPAQUE_SETUP` from the secret store. If the restored records still require `AUTH_OPAQUE_SETUP_PREVIOUS`, recover it too and set it in the private environment file. Start PostgreSQL alone so it creates the database and role before the restore.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait postgres
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T postgres \
  pg_restore -U postgres -d habits --exit-on-error --single-transaction < habits.dump
```

With Habits still stopped, run the following against the restored database. It revokes all sessions and any personal access tokens, and clears unfinished password exchanges and enrollment tokens. Issue fresh enrollments for any restored accounts that still need them.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T postgres \
  psql -X -U postgres -d habits -v ON_ERROR_STOP=1 --single-transaction -f - <<'SQL'
DELETE FROM auth.sessions;
DELETE FROM auth.access_tokens;
DELETE FROM auth.opaque_states;
DELETE FROM auth.opaque_enrollments;
SQL
```

After the transaction succeeds, start Habits with the install command and restrict access to trusted operators and verified account owners for recovery.

1. Compare restored accounts by ID and username against a known-good account list from before the outage. Reapply role changes, restore the correct disabled and approval status, and disable accounts that were removed or whose access cannot be verified. Keep at least one verified administrator. Deleting an account also deletes its Habits data.
2. Compare restored credentials against known-good password change and reset records. Use the RSAuth administrator enrollment flow (`POST /api/admin/users/{id}/enroll`) to reset passwords that changed after the backup or whose status cannot be verified. Give fresh enrollment tokens privately to verified owners. Confirm an encrypted account has another working way to unlock before resetting its password. See [End-to-End Encryption](#end-to-end-encryption).
3. Check `/health/ready`, confirm a test session token present in the dump receives `401` from `GET /api/auth/me` if you have one, and sign in with a reconciled account to verify restored completion history. Reopen the reverse proxy route only after verifying account access.

See the [environment reference](./env.md) for configuration and the [API guide](./openapi.md) for endpoints.
