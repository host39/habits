# What a Habits Server Stores

Every hosted account encrypts its habit and check-in records before sending them. The standalone
profile keeps its data on the device. It does not create an account or send sync requests.

| Storage | Readable fields | Sealed fields |
| --- | --- | --- |
| `habits` | Owner, opaque record id, revision, update time, key id, ciphertext size and deletions | Name, group, archived state, schedule, goal, reminders and links |
| `completions` | Owner, opaque record id, revision, update time, key id, ciphertext size and deletions | Parent habit, local day and recorded time |
| RSAuth | Username, verified email address, session metadata, key ids, slots and vault revisions | Display names, server key copies and other sensitive values that RSAuth seals |

RSAuth stores hashes of email codes, link tokens and single-use second-factor recovery codes.
It seals authenticator secrets with `AUTH_MFA_KEY`. The mail service receives the recipient
address and the message, including its code and link.

The default **The server can open my data** lets RSAuth hold a sealed copy of the account key. A
server that has its deployment key can open the account. A database dump by itself does not contain
the deployment key. Keep `AUTH_ENCRYPTION_KEY` separately from the database backup.

**Enable End-to-End Encryption** removes the server copy and replaces the account and sharing keys.
It protects future writes. It cannot revoke plaintext or keys the server already saw. Authorized
server tools skip these accounts. An open device can still run the same habit rules locally.

Milestones uses a Habits sign-in session to list habit names and read a linked habit's summary.
The response contains the live completion count, last completion, and next occurrence for the
requested date. Both requests require an account that permits server access. The server calculates
the summary from sealed records using the same engine as the device.

The server runs one account job at a time with a five-second deadline. It opens records in batches
of 128 and limits the encoded input to 32 MiB. On a disposable local PostgreSQL database, a release
build summarized one habit with 49,999 sealed completions in 668 ms. Server resident memory rose by
about 1.4 MiB during that request, measured at 25 ms intervals.

Browsers keep sealed record caches. While signed in, RSAuth keeps the device key in IndexedDB
under a nonexportable WebCrypto key and names the account in its device memory. This memory holds
no key and catches incompatible responses from a server for an account seen in device-only mode.
Signing out or ending the session clears the kept key. See the [design](adr/006-end-to-end-encryption.md)
and [RSAuth's storage reference](https://github.com/atb00ker/rsauth/blob/81fbf25/docs/server-data.md).
