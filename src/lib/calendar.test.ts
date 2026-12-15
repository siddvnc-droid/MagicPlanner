import { describe, expect, it } from "vitest";
import {
  buildIcs,
  googleCalendarUrl,
  resolveEvent,
  safeHttpUrl,
  zonedTimeToUtc,
  type CalendarEvent,
} from "./calendar";

const reminder: CalendarEvent = {
  title: "Book Carbone, reservations open",
  start_local: "2027-01-15T10:00",
  timezone: "America/New_York",
  duration_minutes: 15,
  description: "Tables for Feb 14 release now; book on Resy.",
  location: null,
  url: "https://resy.com/cities/new-york-ny/venues/carbone",
  alarm_minutes_before: 10,
};

describe("zonedTimeToUtc", () => {
  it("converts winter (standard) time", () => {
    expect(zonedTimeToUtc("2027-01-15T10:00", "America/New_York")?.toISOString()).toBe(
      "2027-01-15T15:00:00.000Z",
    );
  });

  it("converts summer (daylight) time", () => {
    expect(zonedTimeToUtc("2027-07-01T10:00", "America/New_York")?.toISOString()).toBe(
      "2027-07-01T14:00:00.000Z",
    );
  });

  it("handles the day of a DST change", () => {
    // US clocks spring forward on 2027-03-14 at 2:00 AM.
    expect(zonedTimeToUtc("2027-03-14T09:00", "America/Los_Angeles")?.toISOString()).toBe(
      "2027-03-14T16:00:00.000Z",
    );
    expect(zonedTimeToUtc("2027-03-14T01:30", "America/Los_Angeles")?.toISOString()).toBe(
      "2027-03-14T09:30:00.000Z",
    );
  });

  it("handles non-US zones and half-hour offsets", () => {
    expect(zonedTimeToUtc("2027-01-15T10:00", "Asia/Tokyo")?.toISOString()).toBe(
      "2027-01-15T01:00:00.000Z",
    );
    expect(zonedTimeToUtc("2027-01-15T10:00", "Asia/Kolkata")?.toISOString()).toBe(
      "2027-01-15T04:30:00.000Z",
    );
  });

  it("handles midnight releases", () => {
    expect(zonedTimeToUtc("2027-01-15T00:00", "Europe/London")?.toISOString()).toBe(
      "2027-01-15T00:00:00.000Z",
    );
  });

  it("rejects bad input", () => {
    expect(zonedTimeToUtc("2027-02-30T10:00", "America/New_York")).toBeNull();
    expect(zonedTimeToUtc("tomorrow at 10", "America/New_York")).toBeNull();
    expect(zonedTimeToUtc("2027-01-15T10:00", "Mars/Olympus_Mons")).toBeNull();
  });
});

describe("googleCalendarUrl", () => {
  it("builds a template link with UTC dates and the venue timezone", () => {
    const url = new URL(googleCalendarUrl(resolveEvent(reminder)!));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe(reminder.title);
    expect(url.searchParams.get("dates")).toBe("20270115T150000Z/20270115T151500Z");
    expect(url.searchParams.get("ctz")).toBe("America/New_York");
    expect(url.searchParams.get("details")).toContain(reminder.url);
  });
});

describe("buildIcs", () => {
  const ics = buildIcs([resolveEvent(reminder)!], new Date("2026-12-15T12:00:00Z"));

  it("produces a valid calendar with CRLF line endings", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.split("\r\n").every((line) => !line.includes("\n"))).toBe(true);
  });

  it("includes times, alarm and escaped text", () => {
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("DTSTART:20270115T150000Z");
    expect(unfolded).toContain("DTEND:20270115T151500Z");
    expect(unfolded).toContain("SUMMARY:Book Carbone\\, reservations open");
    expect(unfolded).toContain("TRIGGER:-PT10M");
    expect(unfolded).toContain("URL:https://resy.com/cities/new-york-ny/venues/carbone");
  });

  it("folds long lines to 75 octets", () => {
    const long = buildIcs([
      resolveEvent({ ...reminder, description: "Café ✨ ".repeat(60) })!,
    ]);
    const encoder = new TextEncoder();
    for (const line of long.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("uses a stable UID per reminder", () => {
    const again = buildIcs([resolveEvent(reminder)!], new Date("2026-12-16T12:00:00Z"));
    const uid = (s: string) => /UID:(.+)/.exec(s)?.[1];
    expect(uid(again)).toBe(uid(ics));
  });
});

describe("safeHttpUrl", () => {
  it("keeps http(s) links and drops everything else", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,hi")).toBeNull();
    expect(safeHttpUrl("not a url")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});
