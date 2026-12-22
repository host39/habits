/** Each accent as its light and its dark theme value. */
export const colours = {
  Sage: ["#47735c", "#8fc3a2"],
  Lake: ["#3f6e8c", "#8ab8d8"],
  Plum: ["#7a4e7e", "#c9a3cc"],
  Clay: ["#97512f", "#e0a283"],
  Slate: ["#4b5563", "#b8c0c8"],
};
export const homeSections = {
  figures: "Day Figures",
  tracker: "Tracker",
  due: "Due Today",
  anyDay: "Any Day This Week",
  atRisk: "At Risk Tonight",
  weeks: "Completions By Week",
};
export type HomeSection = keyof typeof homeSections;
export type Alert = { on: boolean; time: string };
export type Preferences = {
  name: string;
  accent: keyof typeof colours;
  theme: "Match System" | "Light" | "Dark";
  weekStart: "Monday" | "Sunday";
  dayEnd: number;
  range: 2 | 4 | 8;
  sections: { id: HomeSection; shown: boolean }[];
  morning: Alert;
  atRisk: Alert;
  review: Alert & { day: number };
};
export const defaults: Preferences = {
  name: "",
  accent: "Sage",
  theme: "Match System",
  weekStart: "Monday",
  dayEnd: 0,
  range: 4,
  sections: (Object.keys(homeSections) as HomeSection[]).map((id) => ({ id, shown: true })),
  morning: { on: false, time: "08:00" },
  atRisk: { on: false, time: "20:00" },
  review: { on: false, time: "18:00", day: 0 },
};
export const preferenceKey = "habits.preferences";

type Values = Record<string, unknown>;
function isValues(value: unknown): value is Values {
  return !!value && typeof value === "object";
}
function isHour(hour: unknown, max: number): hour is number {
  return typeof hour === "number" && Number.isInteger(hour) && hour >= 0 && hour <= max;
}
function isColour(value: unknown): value is keyof typeof colours {
  return typeof value === "string" && Object.hasOwn(colours, value);
}
function isAlert(value: unknown): value is Alert {
  return (
    isValues(value) &&
    typeof value.on === "boolean" &&
    typeof value.time === "string" &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time)
  );
}
function isReview(value: unknown): value is Preferences["review"] {
  return isAlert(value) && "day" in value && isHour(value.day, 6);
}
function isSections(value: unknown): value is Preferences["sections"] {
  if (!Array.isArray(value) || value.length !== defaults.sections.length) return false;
  const ids = new Set<unknown>();
  for (const item of value) {
    if (!isValues(item) || typeof item.shown !== "boolean") return false;
    ids.add(item.id);
  }
  return defaults.sections.every(({ id }) => ids.has(id));
}
export function preferences(key = preferenceKey): Preferences {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!isValues(values)) return defaults;
    const result = { ...defaults };
    if (typeof values.name === "string") result.name = values.name.slice(0, 60);
    if (isColour(values.accent)) result.accent = values.accent;
    if (values.theme === "Light" || values.theme === "Dark") result.theme = values.theme;
    if (values.weekStart === "Sunday") result.weekStart = "Sunday";
    if (isHour(values.dayEnd, 5)) result.dayEnd = values.dayEnd;
    if (values.range === 2 || values.range === 8) result.range = values.range;
    if (isSections(values.sections)) result.sections = values.sections;
    if (isAlert(values.morning)) result.morning = values.morning;
    if (isAlert(values.atRisk)) result.atRisk = values.atRisk;
    if (isReview(values.review)) result.review = values.review;
    return result;
  } catch {
    return defaults;
  }
}
/** Move a section next to another one, keeping the rest in order. */
export function moveSection(sections: Preferences["sections"], from: number, to: number) {
  if (to < 0 || to >= sections.length || from === to) return sections;
  const next = [...sections];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
/** Whether an alert's time came up within the last hour. */
export function reached(time: string, now: Date) {
  const [hour, minute] = time.split(":").map(Number);
  const passed = now.getHours() * 60 + now.getMinutes() - (hour * 60 + minute);
  return passed >= 0 && passed < 60;
}
export function localDay(now: Date, end: number) {
  const day = new Date(now);
  if (day.getHours() < end) day.setDate(day.getDate() - 1);
  return day;
}
export function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join("")
      .toUpperCase() || "H"
  );
}
export function exportFile(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
