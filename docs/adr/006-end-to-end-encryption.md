# ADR-006 — Hosted account encryption and key access

## Status

Accepted.

## Decision

Every hosted record uses an RSAuth envelope. Sync accepts a sealed payload under the account's
current key or a tombstone. Account content references the owner vault and is deleted if the person
starts over. The standalone profile stays local to the device.

Habits creates the vault and its first sharing key automatically. **The server can open my data**
is the default. RSAuth seals the server's copy under the deployment key. A new device with a valid
session opens automatically. Device-only mode replaces the data and sharing keys and keeps the
recovery choices with the owner. Returning to server access adds a server slot to the current
key. Device-only mode protects future writes and cannot revoke data already seen.

Devices use RSAuth's vault standing, account memory, and kept-browser keys. A locked device sends
nothing. A device that sees an inconsistent vault refuses to sync. A device notified that the
account started over clears the old records before asking to open the account again. Rotation
reseals old records as a device syncs and can resume after an interruption.

The shared Rust engine in `packages/device` uses `habits-domain` for schedules, completion history
and statistics. The browser calls it through WASM. The hosted connector authorizes each job,
acquires the key from RSAuth only for that job, and limits its time, batch size and memory intake.
It skips accounts that withhold server access. The Copilot module opens records on the device
and never includes a Habits key or session credential in tool output.

## What the server sees

The server can observe ids, sizes, sequence numbers and update times. With a server slot, it can also
open account content. See [server data](../server-data.md) for the field inventory and
[RSAuth ADR-029](https://github.com/atb00ker/rsauth/blob/869c17a/docs/adr/029-server-vault-slot.md)
for access and key trust details.
