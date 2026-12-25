# ADR-006: End-to-End Encryption

## Status

Accepted

## Context

A hosted account stores habit names, schedules and check-ins that anyone with the database can read. Some people want a server that keeps their habits without being able to read them. The server also calculates summaries, accepts edits over REST and answers the Taskies and Milestones links, which all need to read the records.

RSAuth holds the account's key vault and the shared record format ([RSAuth ADR-023](https://github.com/atb00ker/rsauth/blob/main/docs/adr/023-shared-record-encryption.md)). Habits writes no cryptography of its own.

## Decision

Encryption is a switch for the whole account, off by default. During encrypted sync, devices send new and changed records as `{kid, sealed}` and open them locally. Stored records converge to that format after a transition completes and sync repairs any leftovers.

### One Set of Rules

`packages/domain` calculates schedules, streaks, statistics and the next due day. The server uses the crate directly and the web app runs the same crate as WebAssembly (`packages/wasm`). An encrypted account therefore shows the same numbers as a plain one. `packages/vault` compiles RSAuth's vault to a module of its own, which the browser only loads for accounts that use encryption.

### What the Server Sees

| Visible | Hidden |
| --- | --- |
| Record ids, whether a record is a habit or a completion, its version and time of change, its padded size | Names, groups, schedules, goals, reminders, archived state, links, which habit a completion belongs to, its day and time |
| How many records an account has, and which key sealed them | The key, the passphrase and the recovery key |

- At sync admission, the server refuses plaintext from an encrypted account and sealed records from a plain one (`ENCRYPTION_REQUIRED`, `ENCRYPTION_OFF`). It checks the submitted key ids against the current RSAuth vault before opening the transaction that writes the records. The dedicated decrypt exchange admits plaintext during disable.
- Reading and writing over REST and the Taskies link answer `ENCRYPTION_REQUIRED`.
- The plain id of a scheduled completion is a hash of the habit, the day and the slot, so anyone could test which day it stands for. Encrypted accounts use an HMAC of it under a key derived from the vault key. It is still the same on every device, so two devices that check off the same slot make one event. The server deletes the plain id without leaving a tombstone.
- The time of change is visible. Checking off a habit on the day itself reveals that something changed that day.

### Unlocking

- A recovery key is required. The app shows it once, and creates the vault only after the person says that it is saved. It can be replaced but not removed.
- The sign-in password unlocks by default, so signing in is enough on a new device. It can be turned off. A passphrase and security keys are optional.
- The browser keeps the key in memory. A reload asks for sign-in again, as before.
- A locked device sends nothing. Only a device that successfully turns encryption off resumes sync immediately. Other devices ask before resuming readable sync, even when the server presents a signed end.

### Changing the Key Without Losing Records

Each step leaves the account readable, so a closed tab or a lost connection never loses a record:

1. **Turn on**: create the vault, then seal every record. Until all are sealed, a device that unlocks finds the plaintext ones and seals them.
2. **Replace the key**: the vault keeps the old key sealed under the new one, then records are sealed again.
3. **Turn off**: write every record back in plaintext through `POST /api/v1/sync/decrypt`, then delete the vault. If one record does not open, encryption stays on. The client checks that the server can accept the disable request before signing it. A failed or interrupted disable never grants consent to resume readable sync.

Vault transitions and record writes run in separate transactions. A write admitted just before a transition can commit just after it, leaving a readable record after enable or a sealed record after disable. An interrupted transition can also leave records in the previous format. On a successful sync, an unlocked device seals readable records and reseals records it can open with a retired key. After a verified end, a device that can open a leftover sealed record repairs it back to plaintext once readable sync is allowed.

Transition acknowledgments describe the vault change. The client also checks the observed vault and retains the consent requirement for readable sync on other devices. These checks do not certify that record storage has finished converging.

### Records on the Device

Encrypted accounts keep their sealed records in IndexedDB and download only changes. Plaintext is never written there. If the server was restored from a backup, the device notices that its newest record is missing and downloads everything again. Turning encryption off deletes these records from each device on its next sync.

### Security Review

Reviewed on 2026-12-22 against a server that lies and a lost device with a replaced key:

- A device sends nothing when the server hides the vault, serves an older one or refuses the session. It remembers after signing out that the account was encrypted.
- A device that changed the vault, replaced the key or turned encryption off refuses the vault from before, also when the server says that the change was made and keeps the old one.
- Fixed: a server that accepted the new vault and then denied it could keep the device sending plaintext, while the person believed that encryption was on. The device now stops and asks.
- Accepted: a device takes a plaintext record, or one sealed with a replaced key, as something that an interrupted change left behind, and seals it again. Whoever controls the server can therefore add records, but not read any. Refusing them would strand the habits of a person whose interrupted change no other device finished, and whoever controls the server also delivers the web app.
- Accepted: a browser that never saw the account believes the server about whether it is encrypted.

## Consequences

### Positive

- Once an encrypted account's records are sealed, a database dump or backup of those records contains sealed content. A backup taken before sealing finishes can retain readable records after live storage is repaired.
- The calendar and statistics are the same for both kinds of accounts.

### Negative

- Losing every way to unlock loses the data.
- Taskies and Milestones cannot use an encrypted account.
- A server that wants to attack its users can still serve a changed web app. Encryption protects stored data, not a person who loads the app from a hostile server.
- Building the web app needs Rust with the wasm32 target and the wasm-bindgen CLI (`make tools`).

### Neutral

- The desktop and mobile apps store habits on the device only and have no accounts, so encryption does not apply to them yet. An app that gains accounts keeps its key in the platform's secret store, as RSAuth ADR-023 describes.
- Databases made before this change must be recreated.

## Alternatives Considered

| Alternative | Why rejected |
| --- | --- |
| Encrypt single habits | Links, summaries and counts would leak around them, and every rule would need two paths |
| Keep the rules in TypeScript and Rust | Two implementations drift, and encrypted accounts would show other numbers |
| Random ids for scheduled completions | Two devices that check off the same slot would record it twice |
| Always encrypt | Taskies and Milestones links would never work |

## References

- [ADR-005: Authentication With rsauth](./005-authentication-with-rsauth.md)
- [RSAuth integration guide](https://github.com/atb00ker/rsauth/blob/main/docs/integration.md)
- [#57](https://github.com/host39/habits/issues/57)
