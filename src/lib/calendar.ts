/**
 * Calendar helpers: turn a plan's reminder (a wall-clock time in a named IANA
 * timezone) into an exact instant, a Google Calendar "add event" link, and an
 * .ics file that Apple Calendar, Outlook and Google all import.
 *
 * The model reports times the way venues publish them ("10:00 AM in New York"),
 * and all conversion to UTC happens here, in code, so the user's calendar shows
 * the right moment wherever they live.
 */

export interface CalendarEvent {
  title: string;
  /** Local wall-clock start in `timezone`, "YYYY-MM-DDTHH:mm" (24h). */
  start_local: string;
  /** IANA timezone, e.g. "America/New_York". */
  timezone: string;
  duration_minutes: number;
  description: string;
  location: string | null;
  url: string | null;
  alarm_minutes_before: number | null;
}

const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Milliseconds that `timeZone` is ahead of UTC at the given instant. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  const instantSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return wallAsUtc - instantSeconds;
}

/**
 * Convert a wall-clock time in an IANA timezone to the exact instant.
 * Returns null if the input is malformed or the timezone is unknown.
 * Times inside a spring-forward gap resolve to the hour after the gap.
 */
export function zonedTimeToUtc(localDateTime: string, timeZone: string): Date | null {
  const m = LOCAL_DATETIME.exec(localDateTime.trim());
  if (!m || !isValidTimeZone(timeZone)) return null;
  const [, y, mo, d, h, mi, s] = m;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, s ? +s : 0);
  // Reject impossible dates such as 2026-02-30 (Date.UTC would roll them over).
  const check = new Date(wall);
  if (check.getUTCMonth() !== +mo - 1 || check.getUTCDate() !== +d || +h > 23 || +mi > 59) {
    return null;
  }
  let guess = wall - zoneOffsetMs(new Date(wall), timeZone);
  const offsetAtGuess = zoneOffsetMs(new Date(guess), timeZone);
  if (wall - offsetAtGuess !== guess) guess = wall - offsetAtGuess;
  return new Date(guess);
}

export interface ResolvedEvent {
  event: CalendarEvent;
  start: Date;
  end: Date;
}

export function resolveEvent(event: CalendarEvent): ResolvedEvent | null {
  const start = zonedTimeToUtc(event.start_local, event.timezone);
  if (!start) return null;
  const minutes = Number.isFinite(event.duration_minutes) && event.duration_minutes > 0
    ? event.duration_minutes
    : 30;
  return { event, start, end: new Date(start.getTime() + minutes * 60_000) };
}

/** 2026-01-15T15:00:00.000Z -> 20260115T150000Z */
function toUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** The event description plus the action link, as shown in calendar apps. */
function fullDescription(event: CalendarEvent): string {
  const parts = [event.description.trim()];
  const url = safeHttpUrl(event.url);
  if (url && !event.description.includes(url)) parts.push(`Link: ${url}`);
  parts.push("Planned with Magic Planner");
  return parts.filter(Boolean).join("\n\n");
}

export function googleCalendarUrl(resolved: ResolvedEvent): string {
  const { event, start, end } = resolved;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${toUtcStamp(start)}/${toUtcStamp(end)}`,
    details: fullDescription(event),
    ctz: event.timezone,
  });
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Fold a content line at 75 octets (RFC 5545 §3.1) without splitting a UTF-8 character. */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (currentBytes + bytes > limit) {
      out.push(current);
      current = "";
      currentBytes = 0;
    }
    current += char;
    currentBytes += bytes;
  }
  out.push(current);
  return out.join("\r\n ");
}

/** Stable UID so re-importing the same reminder updates it instead of duplicating it. */
function stableUid(event: CalendarEvent): string {
  let hash = 0x811c9dc5;
  for (const char of `${event.title}|${event.start_local}|${event.timezone}`) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}-${event.start_local.replace(/\D/g, "")}@magic-planner`;
}

export function buildIcs(events: ResolvedEvent[], now: Date = new Date()): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Magic Planner//Plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const { event, start, end } of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${stableUid(event)}`,
      `DTSTAMP:${toUtcStamp(now)}`,
      `DTSTART:${toUtcStamp(start)}`,
      `DTEND:${toUtcStamp(end)}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
      `DESCRIPTION:${escapeIcsText(fullDescription(event))}`,
    );
    if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
    const url = safeHttpUrl(event.url);
    if (url) lines.push(`URL:${url}`);
    if (event.alarm_minutes_before != null && event.alarm_minutes_before >= 0) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `DESCRIPTION:${escapeIcsText(event.title)}`,
        `TRIGGER:-PT${Math.round(event.alarm_minutes_before)}M`,
        "END:VALARM",
      );
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * Only http(s) links ever reach an href or a calendar entry: plan content comes
 * from a model that read arbitrary web pages, so anything else is dropped.
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "Fri, Jan 30, 10:00 AM EST" in the given timezone. */
export function formatInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}
