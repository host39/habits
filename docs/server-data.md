# Data on the Server

What a Habits server stores, field by field, and what end-to-end encryption covers ([ADR-006](./adr/006-end-to-end-encryption.md)). This page follows the schema and the code as of December 2026. Accounts, sessions and keys are in [RSAuth's page](https://github.com/atb00ker/rsauth/blob/main/docs/server-data.md).

The apps without an account keep everything on the device and send nothing. For accounts, encryption is a switch for the whole account and off by default. `AUTH_VAULT` offers it.

## Fields

Everything is in two PostgreSQL tables. There are no files, and no assistant.

| Table | Fields in `data` | Encryption off | Encryption on |
| --- | --- | --- | --- |
| `habits` | Name, group (health, mind, home), schedules with start, rhythm, days and target, reminder time, archived, links to Taskies and Milestones | Readable | Encrypted |
| `completions` | Habit, day, time of recording | Readable | Encrypted |

## Fields That Are Never Encrypted

| Field | Why the server needs it | What it tells |
| --- | --- | --- |
| `owner_id` and the table | Finds the rows of an account | How many habits and completions there are |
| `id` | Tells rows apart | Nothing in an encrypted account. Ids of scheduled completions are made with the account's key |
| `seq`, `updated_at` | Sync sends what changed | When somebody checks off a habit, when the device is online |
| `habit_id` of a completion | Deletes completions with their habit | Only without encryption. It is empty for a sealed row |
| Id of the key, size | Refuses content under a replaced key | Size in steps of 256 bytes |
| Deleted rows | Other devices have to learn of it | That something was deleted, and when |

Without encryption, the id of a scheduled completion is a hash of the habit and the day, so whoever knows the habit's id can test days. The server refuses such ids in an encrypted account and removes the earlier ones when encryption is turned on.

## Where End-to-End Encryption Does Not Apply

| Case | What happens |
| --- | --- |
| Links with Taskies and Milestones | Refused for an encrypted account, because the other server reads habits here |
| The REST routes for habits, and access tokens | Refused with `ENCRYPTION_REQUIRED` |
| Changing the shared templates in sync | Refused for the same reason |
| Reminders | The device shows them. The server never sends one |
| Sign-in and administration | The server does these before anybody unlocks |

## Leftovers and Copies

- Turning encryption on replaces the readable rows. Database dumps, write-ahead logs and unused space in PostgreSQL from before can still hold them until they expire.
- An encrypted account's server cannot tell which completions belong to a deleted habit. The device deletes them.
- The request log has the method, path, status and duration of each request, never a body or query.

## Differences From the Design

Found while writing this page and not changed.

1. ADR-006 says that a backup shows none of the content. That is not true for a backup from before encryption was turned on, and no page tells people so.
