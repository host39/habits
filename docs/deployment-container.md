# Self-Hosting With Docker Compose

The [Dockerfile](../apps/api/Dockerfile) packages the web app and API in one image. The [example Compose file](../deploy/compose.yml) starts PostgreSQL, runs the one-shot migration service, then starts Habits with `AUTO_MIGRATE=false`, so the server only checks the schema. A server started without that setting applies pending migrations itself before listening. You need Docker with Compose v2.

The current pre-release RSAuth pin changes the baseline migration checksum and the vault format. It requires a fresh database. Keep an existing database and its matching image and secrets together. RSAuth has no supported data-preserving upgrade path between these pins. See [RSAuth upgrade notes](https://github.com/atb00ker/rsauth/blob/12f1797cb9300590af40ed2509aa66a38b1f2b4a/CHANGELOG.md#upgrade-notes).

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
| `AUTH_OPAQUE_KEY` | Capture stdout once from `docker run --rm --log-driver=none habits:local opaque-setup` |
| `AUTH_OPAQUE_KEY_PREVIOUS` | Optional. The previous OPAQUE setup during a rotation. Unset by default |
| `AUTH_END_TO_END_BY_DEFAULT` | Optional. Defaults to `false`. When enabled, server-side summaries and AI connections cannot open new accounts' habits. See [RSAuth security](https://github.com/atb00ker/rsauth/blob/main/SECURITY.md#end-to-end-encryption) |
| `AUTH_TRUSTED_PROXIES` | Optional. Proxy IP addresses or CIDRs for trusted forwarding |
| `AUTH_LOCKOUT_THRESHOLD` | Optional. Consecutive unproven password attempts before lockout. Defaults to `5` |
| `AUTH_LOCKOUT_MINUTES` | Optional. First lockout duration in minutes, doubling thereafter. Defaults to `15` |
| `AUTH_LOCKOUT_MAX_MINUTES` | Optional. Maximum lockout duration in minutes. Defaults to `60` |
| `AUTH_IP_FAILURE_LIMIT` | Optional. Failed sign-ins per client IP per 15 minutes. Defaults to `30` |
| `CORS_ALLOWED_ORIGINS` | Optional. Exact origins for browser integrations, for example `https://tasks.example.org` |

The example uses the `habits` database and application role, a persistent `postgres_data` volume and a loopback listener on port `3000`. It uses `DB_SSL=false` for PostgreSQL on the private Compose network. Keep TLS enabled when connecting to an external database. For an existing PostgreSQL 18 volume, follow [Upgrade PostgreSQL 18 to 19](#upgrade-postgresql-18-to-19) before starting the current Compose file.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait
curl --retry 10 --retry-delay 1 --retry-connrefused -fsS http://localhost:3000/health/ready
```

For remote use, terminate HTTPS at a reverse proxy and forward the full site to `127.0.0.1:3000`. The server closes a connection that takes over 10 seconds to send its request headers, serves up to 1,024 connections at once and answers `408` with `REQUEST_TIMEOUT` when a request takes longer than 30 seconds. On `SIGTERM` it stops accepting connections, gives open requests 8 seconds to finish, drops the rest and exits. Habits then gives queued auth mail up to 10 seconds to finish. The example Compose file gives the container 25 seconds in total. Set the proxy's idle timeout for upstream connections below 10 seconds if it reuses them. Clear untrusted client forwarding headers at the public edge and set `AUTH_TRUSTED_PROXIES` to the proxy addresses seen by Habits. The same-origin web app needs no CORS setting.

At the public proxy, set a finite timeout for reading responses from Habits and a response write timeout for clients that stop reading. Allow more than 30 seconds for the upstream response so Habits can return its own request timeout. Limit concurrent connections per client IP at the proxy so one address cannot consume all server connections. Base the limit on the client address verified at the edge and account for clients that share an IP. In nginx, use `proxy_read_timeout`, `send_timeout` and `limit_conn` with a per-address zone.

## First Administrator

1. Open the address in `AUTH_PUBLIC_URL`. The browser needs a secure context for RSAuth OPAQUE. Localhost meets this requirement.
2. On **Set Up Habits**, enter your username, display name, **Setup Token** and a password of at least 12 characters. Select **Create Administrator**.
3. Create a habit, record a completion, sign out and sign in again. The hosted account stores records in PostgreSQL. Each tab keeps its session token in `sessionStorage`. Reloading the tab resumes a valid session. A fresh tab asks you to sign in. On a shared computer, select **Sign Out** to clear the browser’s saved encryption key. Returning to an open tab loads changes from other devices. A lost connection keeps the session, and **Try Again** reloads the saved habits.

With the default registration policy, first setup ends when an administrator exists. Keep `AUTH_SETUP_TOKEN` configured, and keep the encryption key and OPAQUE setup stable.

To rotate the OPAQUE setup, move the current value to `AUTH_OPAQUE_KEY_PREVIOUS` and put the newly generated value in `AUTH_OPAQUE_KEY` in the same private environment file. Recreate `app` with `docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait app`. Follow the [RSAuth rotation guide](https://github.com/atb00ker/rsauth/blob/main/docs/integration.md#rotate-the-setup) to check when you can remove the previous setup, then recreate `app` again.

## Email and Password Recovery

By default, hosted accounts use passwords. A verified administrator can issue a password enrollment after confirming the owner's identity. See the [RSAuth recovery contract](https://github.com/atb00ker/rsauth/blob/81fbf25/docs/account-recovery.md) for its effects on sign-in, other sessions and access tokens.

When setup advertises `administratorPasswordEnrollment`, the administrator can call `POST /api/admin/users/{id}/enroll` with the required authorization. This removes the old password immediately. Share the returned enrollment once over a trusted private channel as `https://habits.example.org/auth/enroll#<enrollment>`, replacing the example origin with `AUTH_PUBLIC_URL` and the entire placeholder with the token. Keep it out of logs, storage and query strings. The owner opens the link, sets a new password and signs in again.

To enable email for existing accounts, add these settings to the private environment file. Replace the example origin with the exact `AUTH_PUBLIC_URL` and use your own sender and SMTP server. Store a separate `AUTH_EMAIL_SECRET` generated with `openssl rand -base64 32` alongside these values.

```dotenv
AUTH_METHODS=password,email
AUTH_PRODUCT_NAME=Habits
AUTH_EMAIL_LINK_URL=https://habits.example.org/auth/email
AUTH_PASSWORD_RECOVERY_URL=https://habits.example.org/auth/recover
AUTH_SMTP_URL=smtps://mail.example.org
AUTH_SMTP_FROM=no-reply@example.org
AUTH_SMTP_CHECK=true
```

Recreate the app with the install command. Forward the two web paths and `/auth/enroll` to Habits. Keep the `Habits-Account-Origin` response header on `GET /api/auth/setup` intact. The app uses this configured origin to check links before submitting them. Keep link fragments out of logs and analytics.

Confirm that setup reports `passwordRecovery: true`. Sign in with a test account and verify its email address in Settings before testing **Forgot password?**. A verified address also permits email sign-in. Omit `AUTH_PASSWORD_RECOVERY_URL` to offer email sign-in without password recovery. An accepted request alone does not confirm delivery.

Set `AUTH_MFA=true` to enable second factors. Generate an independent `AUTH_MFA_KEY` using the same command as for `AUTH_ENCRYPTION_KEY` and back it up separately. With `AUTH_MFA_REQUIRED_ROLES=administrator`, administrators without a factor set up an authenticator at sign-in. Enrolled accounts still complete the remaining second factor after email recovery. Standalone profiles run locally without RSAuth.

Set `AUTH_MFA_WEBAUTHN=true` to let signed-in people register security keys in Settings. Set `AUTH_WEBAUTHN_RP_ID` to the domain you intend to keep and include `AUTH_PUBLIC_URL` in `AUTH_WEBAUTHN_ORIGINS`. Include `passkey` in `AUTH_METHODS` to also allow sign-in with a registered passkey. Keep an authenticator or single-use recovery codes available when relying on a security key. To open end-to-end encrypted records after passkey sign-in, use an existing vault unlock method. See the [settings reference](env.md#hosted-account-recovery) for supported options.

## End-to-End Encryption

Every hosted account encrypts its records. By default the server can open the account with
its sealed key copy. The owner can restrict access to their devices in **Who Can Open My Data**.
A password reset keeps data accessible in the default setting. A device-only account needs one
of its existing recovery methods. A security key remains bound to the domain where it was added.
See [what the server stores](server-data.md).

## Replace the Server Encryption Key

1. Back up the database and keep its encryption keys separately. Move the current
   `AUTH_ENCRYPTION_KEY` to `AUTH_ENCRYPTION_KEY_PREVIOUS` and set a new random
   `AUTH_ENCRYPTION_KEY` in the private environment file.
2. Recreate every app instance with both keys so that new values are always written under the
   new key. In the example Compose deployment, run
   `docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait app`.
3. Run this command against that database. It reseals display names and the server's copies
   of account keys. It prints counts for values it resealed, could not read, and still need attention.

   ```bash
   docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T app server reseal
   ```

4. Remove `AUTH_ENCRYPTION_KEY_PREVIOUS` from the deployment only after the command exits
   successfully with `remaining=0` for every database that uses the key. If the command reports
   unreadable values, keep the previous key configured and verify the keys for those values before
   trying again. Recreate all app instances after removing the variable. Keep the old key in the
   secret store for as long as any backup needs it.

## Upgrade

1. Read the target version's release notes and make a backup. For pre-1.0 builds, check migration compatibility before applying the new version to an existing database.
2. Tag the running image for rollback with `docker image tag habits:local habits:rollback`, then build the target checkout with `docker build -f apps/api/Dockerfile -t habits:local .`. Keep the matching backup with the rollback image.
3. Stop `app` with Compose, then repeat the install command to apply migrations and restart Habits. Preserve the environment file and database volume.
4. Check `/health/ready`, then sign in and verify that an existing habit and its completion history are present. If a schema change prevents rollback to the old image, restore the matching backup into a fresh database.

## Account Storage

A hosted account can store up to 50,000 habits and completion records combined. Deleted records still count because their tombstones keep offline devices from restoring removed data. At the limit, people can read, update and delete existing records. New records are refused.

## Backup and Restore

Back up the whole Habits database, including the `auth` schema. Store the dump and a separate encrypted copy of the deployment secrets off the host. Keep the image version or source revision with the backup so you can restore to a matching schema.

Databases from the previous readable-account design are incompatible with this version. Back up any existing installation before intentionally recreating the database. Keep old backups as sensitive material. Restore an encrypted backup only into the corresponding schema version.

```bash
umask 077
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T postgres \
  pg_dump -U postgres -d habits -Fc > habits.dump
```

A database restore can bring back signed-out sessions, spent tokens, old passwords, and accounts or privileges that were removed. Keep the reverse proxy route closed to users until the access checks below pass. Restore into a fresh volume, such as on a recovery host, using the matching image and Compose file. Recover the backup's `AUTH_ENCRYPTION_KEY` and `AUTH_OPAQUE_KEY` from the secret store. Restore the matching email and MFA keys when those features are enabled, including any previous keys still in use. If the restored records still require `AUTH_OPAQUE_KEY_PREVIOUS`, recover it too and set it in the private environment file. Start PostgreSQL alone so it creates the database and role before the restore.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml up -d --wait postgres
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml exec -T postgres \
  pg_restore -U postgres -d habits --exit-on-error --single-transaction < habits.dump
```

With every Habits listener and job still stopped, run the following against the restored database using its matching Habits image. It revokes all sessions and any personal access tokens, and clears unfinished password exchanges, enrollment tokens, email proofs and second-factor challenges. Issue fresh enrollments for any restored accounts that still need them.

```bash
docker compose --env-file ../habits-hosted.env -f deploy/compose.yml \
  run -T --rm --no-deps migrate server end-restored-access
```

After the transaction succeeds, start Habits with the install command and restrict access to trusted operators and verified account owners for recovery.

1. Compare restored accounts by ID and username against a known-good account list from before the outage. Reapply role changes, restore the correct disabled and approval status, and disable accounts that were removed or whose access cannot be verified. Keep at least one verified administrator. Deleting an account also deletes its Habits data.
2. Compare restored credentials against known-good password change and reset records. Use the RSAuth administrator enrollment flow (`POST /api/admin/users/{id}/enroll`) to reset passwords that changed after the backup or whose status cannot be verified. Give fresh enrollment tokens privately to verified owners. Confirm an encrypted account has another working way to unlock before resetting its password. See [End-to-End Encryption](#end-to-end-encryption).
3. Reconcile verified addresses and second factors with their known-good state. A backup can restore a spent MFA recovery code. Have verified owners regenerate their codes through RSAuth before reopening access. Keep accounts disabled when ownership or factor state is uncertain.
4. Check `/health/ready`, confirm a test session token present in the dump receives `401` from `GET /api/auth/me` if you have one, and sign in with a reconciled account to verify restored completion history. Reopen the reverse proxy route only after verifying account access.

See the [environment reference](./env.md) for configuration and the [API guide](./openapi.md) for endpoints.

## Upgrade PostgreSQL 18 to 19

Use a freshly taken dump for a planned upgrade. Keep the PostgreSQL 18 Compose file and its project name, the Habits image and the deployment secrets together. Use the corresponding current Compose file with a new project name for PostgreSQL 19. This creates a fresh `postgres_data` volume while retaining the PostgreSQL 18 volume for rollback. Keep the Habits schema and deployment keys the same during the database upgrade.

1. Stop every app or process that writes to the PostgreSQL 18 database. For hosted Habits, close the reverse proxy route and stop the `app` service. With the old Compose project and file, take a full custom-format dump using the `pg_dump` command in [Backup and Restore](#backup-and-restore). Stop the old `postgres` service after the dump succeeds. This also frees port `5432` when using the local Compose file.
2. Start only `postgres` in the new project with `up -d --wait postgres`. Use `deploy/compose.yml` with the same private environment file for hosted Habits, or `docker-compose.yml` for local development. Run the `pg_restore` and `server end-restored-access` commands above against the new project. Use the selected Compose file and pass `-p` with the new project name for every command. Sign in again after the cleanup.
3. With normal client access still closed, start Habits against the PostgreSQL 19 database. Check `/health/ready` and verify that an existing account can sign in and see its habits and completion history before reopening access. If you used an older dump instead of one taken with writes stopped, follow the account and credential reconciliation steps in [Backup and Restore](#backup-and-restore).
4. To roll back before reopening writes, stop the new app and PostgreSQL 19. Start the old project with its saved Compose file, Habits image and environment. The old volume still contains the state at the time of the dump. Once clients write to PostgreSQL 19, a switch back to that volume would lose those new writes.
