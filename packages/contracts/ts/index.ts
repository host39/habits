// Zod schemas for the API contracts. The Rust structs in `packages/contracts/src/` are the source
// of truth: `make contracts` regenerates the types in `ts/generated/`, and each schema below must
// satisfy its generated type, so drift fails `pnpm type-check`.

import type { AcceptedChange } from "@contracts/generated/AcceptedChange";
import type { Cadence } from "@contracts/generated/Cadence";
import type { Completion } from "@contracts/generated/Completion";
import type { ErrorResponse } from "@contracts/generated/ErrorResponse";
import type { Group } from "@contracts/generated/Group";
import type { Habit } from "@contracts/generated/Habit";
import type { HabitSummary } from "@contracts/generated/HabitSummary";
import type { HealthResponse } from "@contracts/generated/HealthResponse";
import type { Link } from "@contracts/generated/Link";
import type { LinkApp } from "@contracts/generated/LinkApp";
import type { PushChange } from "@contracts/generated/PushChange";
import type { ReadyResponse } from "@contracts/generated/ReadyResponse";
import type { RecordData } from "@contracts/generated/RecordData";
import type { RecordKind } from "@contracts/generated/RecordKind";
import type { RecordVersion } from "@contracts/generated/RecordVersion";
import type { RejectedChange } from "@contracts/generated/RejectedChange";
import type { RootResponse } from "@contracts/generated/RootResponse";
import type { Schedule } from "@contracts/generated/Schedule";
import type { SealedRecord } from "@contracts/generated/SealedRecord";
import type { SyncRecord } from "@contracts/generated/SyncRecord";
import type { SyncRequest } from "@contracts/generated/SyncRequest";
import type { SyncResponse } from "@contracts/generated/SyncResponse";
import type { TaskiesCapability } from "@contracts/generated/TaskiesCapability";
import { z } from "zod";

export type { DetailsResponse } from "@contracts/generated/DetailsResponse";
export type { ErrorResponse } from "@contracts/generated/ErrorResponse";
export type { HealthResponse } from "@contracts/generated/HealthResponse";
export type { ListResponse } from "@contracts/generated/ListResponse";
export type { ReadyResponse } from "@contracts/generated/ReadyResponse";
export type { RootResponse } from "@contracts/generated/RootResponse";
export type {
  AcceptedChange,
  Cadence,
  Completion,
  Group,
  Habit,
  HabitSummary,
  Link,
  LinkApp,
  PushChange,
  RecordData,
  RecordKind,
  RecordVersion,
  RejectedChange,
  Schedule,
  SealedRecord,
  SyncRecord,
  SyncRequest,
  SyncResponse,
  TaskiesCapability,
};

export const REQUEST_ID_HEADER = "X-Request-Id";

export const taskiesCapabilitySchema = z.strictObject({
  app: z.literal("habits"),
  enabled: z.boolean(),
}) satisfies z.ZodType<TaskiesCapability>;

export const rootResponseSchema = z.object({
  status: z.string(),
}) satisfies z.ZodType<RootResponse>;

export const healthResponseSchema = z.object({
  status: z.string(),
}) satisfies z.ZodType<HealthResponse>;

export const readyResponseSchema = z.object({
  status: z.string(),
  database: z.string(),
}) satisfies z.ZodType<ReadyResponse>;

export const errorResponseSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  field: z.string().optional(),
  details: z.record(z.string(), z.json()).optional(),
  requestId: z.string().optional(),
}) satisfies z.ZodType<ErrorResponse>;

/** `{ items, total }` list envelope around `item`. */
export function listResponseSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
  });
}

/** `{ data }` details envelope around `data`. Pass `schema.nullable()` when absence is valid. */
export function detailsResponseSchema<T extends z.ZodType>(data: T) {
  return z.object({ data });
}

const recordId = z.string().regex(/^(?!\.{1,2}$)[a-zA-Z0-9._~-]{1,200}$/);
const day = z.iso.date().refine((value) => value >= "1900-01-01" && value <= "2100-12-31");
const sequence = z.int().nonnegative();
const timestamp = z.int().min(0).max(253_402_300_799_999);

export const groupSchema = z.enum(["Health", "Mind", "Home"]) satisfies z.ZodType<Group>;
export const cadenceSchema = z.enum([
  "daily",
  "alternate",
  "days",
  "weekly",
  "custom",
]) satisfies z.ZodType<Cadence>;
export const linkAppSchema = z.enum([
  "taskies",
  "milestones",
  "habits",
]) satisfies z.ZodType<LinkApp>;

function validLinkServer(server: string): boolean {
  if (new TextEncoder().encode(server).length > 2048 || server.endsWith("/")) return false;
  if (!URL.canParse(server)) return false;
  const url = new URL(server);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return (
    (url.protocol === "https:" || (local && url.protocol === "http:")) &&
    !url.username &&
    !url.password &&
    !/[?#]/.test(server) &&
    url.href.replace(/\/$/, "") === server
  );
}

export const linkSchema = z.strictObject({
  app: linkAppSchema,
  server: z.string().refine(validLinkServer),
  id: z
    .string()
    .refine((id) => /\P{White_Space}/u.test(id) && [...id].length <= 200 && !/\p{Cc}/u.test(id)),
}) satisfies z.ZodType<Link>;

// Mirror the API's canonical RRULE subset. Day indices start on Sunday,
// while BYDAY lists selected weekdays from Monday through Sunday.
function matchesRule({ cadence, days, interval, rule }: Schedule): boolean {
  switch (cadence) {
    case "daily":
      return rule === "FREQ=DAILY";
    case "alternate":
      return rule === "FREQ=DAILY;INTERVAL=2";
    case "weekly":
      return rule === "FREQ=WEEKLY";
    case "custom":
      return (
        interval !== undefined &&
        rule === (interval === 1 ? "FREQ=DAILY" : `FREQ=DAILY;INTERVAL=${interval}`)
      );
    case "days": {
      const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
      const selected = [1, 2, 3, 4, 5, 6, 0]
        .filter((day) => days.includes(day))
        .map((day) => weekdays[day]);
      return rule === `FREQ=WEEKLY;BYDAY=${selected.join(",")}`;
    }
  }
}

export const scheduleSchema = z
  .strictObject({
    starts: day,
    cadence: cadenceSchema,
    days: z
      .array(z.int().min(0).max(6))
      .max(7)
      .refine((days) => new Set(days).size === days.length),
    target: z.int().min(1).max(7),
    perDay: z.int().min(1).max(20),
    interval: z.int().min(1).max(365).optional(),
    rule: z.string(),
  })
  .refine((schedule) => schedule.cadence !== "days" || schedule.days.length > 0)
  .refine(matchesRule, {
    path: ["rule"],
    message: "Rule must match the schedule.",
  }) satisfies z.ZodType<Schedule>;

export const habitSchema = z.strictObject({
  id: recordId,
  name: z
    .string()
    .max(120)
    .refine((name) => name.trim().length > 0 && !/\p{Cc}/u.test(name)),
  group: groupSchema,
  schedules: z
    .array(scheduleSchema)
    .min(1)
    .max(3660)
    .refine((items) =>
      items.every((item, index) => index === 0 || item.starts > items[index - 1].starts)
    ),
  archived: z.boolean(),
  reminder: z
    .string()
    .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  links: z
    .array(linkSchema)
    .max(32)
    .refine(
      (links) =>
        new Set(links.map(({ app, server, id }) => JSON.stringify([app, server, id]))).size ===
        links.length,
      "Duplicate record link"
    )
    .optional(),
}) satisfies z.ZodType<Habit>;

export const habitSummarySchema = z.strictObject({
  totalCompletions: z.int().nonnegative(),
  lastCompletion: day.nullable(),
  nextOccurrence: z.iso.date().nullable().optional(),
}) satisfies z.ZodType<HabitSummary>;

const recordedAt = z.iso.datetime({ offset: true });
export const completionSchema = z.strictObject({
  id: recordId,
  habitId: recordId,
  day,
  recordedAt: z
    .string()
    .max(35)
    .refine((value) => recordedAt.safeParse(value.toUpperCase()).success),
}) satisfies z.ZodType<Completion>;

export const recordKindSchema = z.enum(["habits", "completions"]) satisfies z.ZodType<RecordKind>;
export const sealedRecordSchema = z.strictObject({
  kid: z.string().min(1),
  sealed: z.string().min(1),
}) satisfies z.ZodType<SealedRecord>;
export const recordDataSchema = z.union([
  habitSchema,
  completionSchema,
  sealedRecordSchema,
  z.null(),
]) satisfies z.ZodType<RecordData>;

function matchesRecord({ kind, id, data }: { kind: RecordKind; id: string; data: RecordData }) {
  if (data === null || "sealed" in data) return true;
  return data.id === id && "habitId" in data === (kind === "completions");
}

export const pushChangeSchema = z
  .strictObject({
    kind: recordKindSchema,
    id: recordId,
    data: recordDataSchema,
    updatedAt: timestamp,
    base: sequence.nullish(),
  })
  .refine(matchesRecord) satisfies z.ZodType<PushChange>;

export const syncRequestSchema = z.strictObject({
  cursor: sequence.optional(),
  push: z.array(pushChangeSchema).max(500).optional(),
}) satisfies z.ZodType<SyncRequest>;

export const acceptedChangeSchema = z.strictObject({
  kind: recordKindSchema,
  id: recordId,
  seq: sequence,
}) satisfies z.ZodType<AcceptedChange>;

export const recordVersionSchema = z.strictObject({
  data: recordDataSchema,
  seq: sequence,
  updatedAt: timestamp,
}) satisfies z.ZodType<RecordVersion>;

export const rejectedChangeSchema = z
  .discriminatedUnion("reason", [
    z.strictObject({
      reason: z.literal("invalid"),
      kind: z.string(),
      id: z.string(),
      message: z.string(),
    }),
    z.strictObject({
      reason: z.literal("conflict"),
      kind: recordKindSchema,
      id: recordId,
      current: recordVersionSchema,
    }),
  ])
  .refine(
    (change) =>
      change.reason === "invalid" || matchesRecord({ ...change, data: change.current.data })
  ) satisfies z.ZodType<RejectedChange>;

export const syncRecordSchema = z
  .strictObject({
    kind: recordKindSchema,
    id: recordId,
    ...recordVersionSchema.shape,
  })
  .refine(matchesRecord) satisfies z.ZodType<SyncRecord>;

export const syncResponseSchema = z.strictObject({
  cursor: sequence,
  accepted: z.array(acceptedChangeSchema).max(500),
  rejected: z.array(rejectedChangeSchema).max(500),
  pull: z.array(syncRecordSchema).max(1000),
  more: z.boolean(),
}) satisfies z.ZodType<SyncResponse>;
