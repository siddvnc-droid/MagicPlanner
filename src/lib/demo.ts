import type { Emit } from "./events";
import type { Plan, PlanRequest } from "./plan-schema";

/**
 * Demo mode (MAGIC_PLANNER_DEMO=1): streams a scripted research session and a
 * sample plan for a fictional restaurant, with dates relative to today, so the
 * app can be tried and developed without an API key. Nothing here is real.
 */

const VENUE_TZ = "America/New_York";

/** "YYYY-MM-DDTHH:mm" for `days` days from today (in `timeZone`) at `time`. */
function localDateTime(days: number, time: string, timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const date = new Date(Date.UTC(get("year"), get("month") - 1, get("day") + days));
  return `${date.toISOString().slice(0, 10)}T${time}`;
}

function longDate(localIso: string): string {
  const [y, m, d] = localIso.slice(0, 10).split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function demoPlan(now = new Date()): Plan {
  const dinner = localDateTime(45, "19:30", VENUE_TZ, now);
  const release = localDateTime(15, "10:00", VENUE_TZ, now);
  const prep = localDateTime(14, "18:00", VENUE_TZ, now);
  const bookingUrl = "https://example.com/lumen-and-vine/reservations";

  return {
    title: `Dinner at Lumen & Vine, ${longDate(dinner)} for 4`,
    bottom_line: `Tables open ${longDate(release)} at 10:00 AM ET and prime times are gone within a minute.`,
    key_step: 3,
    summary:
      "Lumen & Vine releases one day of tables each morning, 30 days ahead. Checkout needs a card for the deposit, so have one saved.",
    category: "dining",
    difficulty: "very_competitive",
    difficulty_reason: "Prime-time tables for 4 typically sell out within 60 seconds of release.",
    key_facts: [
      { label: "Book on", value: "The restaurant's online booking page" },
      { label: "Booking window", value: "30 days ahead, rolling" },
      { label: "Release time", value: "10:00 AM Eastern" },
      { label: "Deposit", value: "$50 per person, refundable up to 48 hours before" },
      { label: "Dress code", value: "Smart casual" },
    ],
    steps: [
      {
        title: "Create your booking account and save a card",
        detail:
          "Checkout requires a card for the deposit. Saving it ahead of time saves the 30 seconds that decide who gets the table.",
        timing: "now",
        when_label: "Today",
        link_url: bookingUrl,
        link_label: "Open booking page",
        reminder: null,
      },
      {
        title: "Do a dry run the evening before",
        detail:
          "Log in, check that you're still signed in, and pick 2-3 acceptable times (7:00, 7:30, 8:45) so you can tap without thinking.",
        timing: "scheduled",
        when_label: `${longDate(prep)} · 6:00 PM ET`,
        link_url: bookingUrl,
        link_label: "Open booking page",
        reminder: {
          title: "Prep: be logged in for tomorrow's Lumen & Vine drop",
          start_local: prep,
          timezone: VENUE_TZ,
          duration_minutes: 15,
          description:
            "Log in, confirm your card is saved, and decide your backup times for tomorrow's 10:00 AM ET release.",
          location: null,
          url: bookingUrl,
          alarm_minutes_before: 0,
        },
      },
      {
        title: "Book the moment tables drop",
        detail: `Be on the page by 9:58 AM ET and refresh at 10:00:00. Select party of 4 for ${longDate(dinner)} and grab the first acceptable time.`,
        timing: "scheduled",
        when_label: `${longDate(release)} · 10:00 AM ET`,
        link_url: bookingUrl,
        link_label: "Open booking page",
        reminder: {
          title: "Book Lumen & Vine now (tables drop at 10:00 AM ET)",
          start_local: release,
          timezone: VENUE_TZ,
          duration_minutes: 15,
          description: `Tables for ${longDate(dinner)} release now. Party of 4, aim for 7:00-8:45 PM. Card saved? Go!`,
          location: null,
          url: bookingUrl,
          alarm_minutes_before: 10,
        },
      },
      {
        title: "If you miss it, join the waitlist right away",
        detail:
          "Cancellations open up most often 48 hours before (when the deposit becomes non-refundable). Turn on notifications.",
        timing: "scheduled",
        when_label: `${longDate(release)} · right after the drop`,
        link_url: bookingUrl,
        link_label: "Join the waitlist",
        reminder: null,
      },
      {
        title: "Enjoy dinner",
        detail: "Arrive 10 minutes early; the table is held for 15 minutes.",
        timing: "day_of",
        when_label: `${longDate(dinner)} · 7:30 PM`,
        link_url: null,
        link_label: null,
        reminder: null,
      },
    ],
    main_event: {
      title: "Dinner at Lumen & Vine (party of 4)",
      start_local: dinner,
      timezone: VENUE_TZ,
      duration_minutes: 120,
      description: "Reservation for 4. Smart casual. Deposit refundable until 48 hours before.",
      location: "123 Example Street, New York, NY",
      url: bookingUrl,
      alarm_minutes_before: 120,
    },
    pro_tips: [
      "Have two people try at once from different accounts, then cancel the extra booking.",
      "The bar seats 8 walk-ins from 5:00 PM; arriving at 4:45 PM almost always works.",
      "Late seatings (9:30 PM+) are the last to sell out.",
    ],
    backup_options: [
      {
        name: "Bar walk-in",
        detail: "Same menu at the bar, first come first served from 5:00 PM.",
        url: null,
      },
      {
        name: "Sister restaurant down the street",
        detail: "Same chef, books 14 days out and is much easier to get.",
        url: null,
      },
    ],
    assumptions: [
      "This is demo mode: Lumen & Vine is a fictional restaurant and these details are made up.",
      "Assumed a party of 4 about six weeks from today.",
    ],
    confidence: "high",
    sources: [{ title: "Example booking page (demo)", url: bookingUrl }],
  };
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

export async function runDemo(req: PlanRequest & { timezone: string }, emit: Emit, signal: AbortSignal) {
  const script: Array<[number, Parameters<Emit>[0]]> = [
    [300, { type: "status", message: "Reading your plan…" }],
    [700, { type: "search", id: "s1", query: "Lumen & Vine reservations how far in advance" }],
    [
      900,
      {
        type: "search_results",
        id: "s1",
        results: [
          { title: "Lumen & Vine — Reservations", url: "https://example.com/lumen-and-vine/reservations" },
          { title: "How to get a table at Lumen & Vine", url: "https://example.com/guides/lumen-and-vine" },
        ],
      },
    ],
    [600, { type: "fetch", id: "f1", url: "https://example.com/lumen-and-vine/reservations" }],
    [800, { type: "fetch_result", id: "f1", ok: true, title: "Lumen & Vine — Reservations" }],
    [600, { type: "search", id: "s2", query: "Lumen & Vine release time 10am cancellation deposit" }],
    [
      800,
      {
        type: "search_results",
        id: "s2",
        results: [{ title: "Lumen & Vine FAQ", url: "https://example.com/lumen-and-vine/faq" }],
      },
    ],
    [500, { type: "drafting" }],
    [1200, { type: "ping" }],
  ];
  for (const [delay, event] of script) {
    await wait(delay, signal);
    emit(event);
  }
  emit({
    type: "plan",
    plan: demoPlan(),
    meta: { demo: true, generatedAt: new Date().toISOString(), prompt: req.prompt, timezone: req.timezone },
  });
}
