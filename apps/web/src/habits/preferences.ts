export const colours = {
  Sage: "#47735c",
  Ocean: "#346890",
  Plum: "#785484",
  Amber: "#905d11",
  Rose: "#a24564",
  Slate: "#526779",
};
export type Preferences = {
  name: string;
  accent: keyof typeof colours;
  theme: "Light" | "Dark" | "Match System";
  density: "Comfortable" | "Compact";
  weekStart: "Monday" | "Sunday";
  dayEnd: number;
  morning: boolean;
  atRisk: boolean;
  review: boolean;
  showActivity: boolean;
  showStats: boolean;
  weeks: 26 | 53;
};
export const defaults: Preferences = {
  name: "",
  accent: "Sage",
  theme: "Match System",
  density: "Comfortable",
  weekStart: "Monday",
  dayEnd: 0,
  morning: false,
  atRisk: false,
  review: false,
  showActivity: true,
  showStats: true,
  weeks: 26,
};
export const preferenceKey = "habits.preferences";
function isDayEnd(hour: unknown): hour is number {
  return typeof hour === "number" && Number.isInteger(hour) && hour >= 0 && hour <= 5;
}
function isColour(value: unknown): value is keyof typeof colours {
  return typeof value === "string" && Object.hasOwn(colours, value);
}
export function preferences(key = preferenceKey): Preferences {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || typeof saved !== "object") return defaults;
    const values = saved as Record<string, unknown>;
    const result = { ...defaults };
    if (typeof values.name === "string") result.name = values.name.slice(0, 60);
    if (isColour(values.accent)) result.accent = values.accent;
    if (values.theme === "Light" || values.theme === "Dark") result.theme = values.theme;
    if (values.density === "Compact") result.density = "Compact";
    if (values.weekStart === "Sunday") result.weekStart = "Sunday";
    if (isDayEnd(values.dayEnd)) result.dayEnd = values.dayEnd;
    for (const key of ["morning", "atRisk", "review", "showStats", "showActivity"] as const) {
      if (typeof values[key] === "boolean") result[key] = values[key];
    }
    if (values.weeks === 53) result.weeks = 53;
    return result;
  } catch {
    return defaults;
  }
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
