import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The page is a single HTML file, so these tests run its date and plan code straight out of it. */
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const logic = html.slice(
  html.indexOf("/* ---------- calendar helpers"),
  html.indexOf("/* ---------- state ----------"),
);
const page = new Function(
  `${logic}; return { googleCalendarUrl, resolveEvent, cleanPlan, checkReleaseDay, buildPrompt, planToText, whenText };`,
)();

const LA = "America/Los_Angeles";
const NY = "America/New_York";
const NOW = new Date("2026-12-26T17:00:00Z");

const release = {
  title: "Book Lumen & Vine on Tock",
  start_local: "2027-02-18T10:00",
  timezone: NY,
  duration_minutes: 15,
  description: "Party of 4.",
  url: "https://example.com/book",
  exact_time: true,
};
const dinner = {
  title: "Dinner at Lumen & Vine",
  start_local: "2027-03-20T19:30",
  timezone: NY,
  duration_minutes: 120,
  description: "Smart casual.",
  location: "123 Example Street, New York, NY",
  exact_time: false,
};

/** A plan as Claude might return it: dinner on Mar 20, released 30 days ahead, on Feb 18. */
function rawPlan(changes: Record<string, unknown> = {}, reminder: Record<string, unknown> = {}) {
  return {
    title: "Dinner",
    bottom_line: "Tables open Feb 18.",
    confidence: "high",
    key_step: 2,
    days_ahead: 30,
    timing_source: { name: "Lumen & Vine on Tock", url: "https://example.com/tock", official: true, rule: "Opens 30 days ahead at 10:00 AM." },
    steps: [
      { title: "Create an account", timing: "now", when_label: "Today", reminder: null },
      { title: "Book it", timing: "scheduled", when_label: "Mon, Feb 1", reminder: { ...release, ...reminder } },
    ],
    main_event: dinner,
    ...changes,
  };
}
const newPlan = (...args: Parameters<typeof rawPlan>) =>
  page.checkReleaseDay(page.cleanPlan(rawPlan(...args), "dinner"), NOW);

function link(event: unknown, options: unknown) {
  const cleaned = page.cleanPlan(rawPlan({ main_event: event }), "x").main_event;
  return new URL(page.googleCalendarUrl(page.resolveEvent(cleaned), options)).searchParams;
}

describe("Google Calendar links", () => {
  it("starts a to-the-minute reminder 10 minutes early and names the exact time in the user's timezone", () => {
    const params = link(release, { tz: LA });
    expect(params.get("dates")).toBe("20270218T145000Z/20270218T151500Z"); // 9:50 to 10:15 AM in New York
    expect(params.get("text")).toBe("7:00 AM: Book Lumen & Vine on Tock");
    expect(params.get("ctz")).toBe(LA);
    expect(params.get("details")).toContain("10:00 AM EST (Thu, Feb 18, 7:00 AM PST for you)");
    expect(params.get("details")).toContain("Link: https://example.com/book");
  });

  it("leaves other reminders at their own time", () => {
    const params = link({ ...release, exact_time: false }, { tz: NY });
    expect(params.get("dates")).toBe("20270218T150000Z/20270218T151500Z");
    expect(params.get("text")).toBe("Book Lumen & Vine on Tock");
  });

  it("marks the big day as not booked, in the venue's timezone", () => {
    const params = link(dinner, { tz: LA, bigDay: true, unbooked: true });
    expect(params.get("text")).toBe("Dinner at Lumen & Vine (not booked yet)");
    expect(params.get("dates")).toBe("20270320T233000Z/20270321T013000Z");
    expect(params.get("ctz")).toBe(NY);
    expect(params.get("details")).toMatch(/^Not booked yet\./);
  });

  it("never starts the big day early, and drops the label when nothing needs booking", () => {
    const params = link({ ...dinner, exact_time: true }, { tz: LA, bigDay: true, unbooked: false });
    expect(params.get("text")).toBe("Dinner at Lumen & Vine");
    expect(params.get("dates")).toMatch(/^20270320T233000Z/);
  });
});

describe("checking the release date", () => {
  const day = (plan: { steps: { reminder: { start_local: string } }[] }) => plan.steps[1].reminder.start_local;

  it("says nothing when the date matches the rule", () => {
    const plan = newPlan();
    expect(plan.date_note).toBe("");
    expect(plan.confidence).toBe("high");
    expect(day(plan)).toBe("2027-02-18T10:00");
  });

  it("moves a late reminder to the earlier day and says so", () => {
    const plan = newPlan({}, { start_local: "2027-02-20T10:00" });
    expect(day(plan)).toBe("2027-02-18T10:00");
    expect(plan.date_note).toContain("30 days before Sat, Mar 20 is Thu, Feb 18, but the plan said Sat, Feb 20");
    expect(plan.confidence).toBe("medium");
  });

  it("keeps a reminder that is too early, but says so", () => {
    const plan = newPlan({}, { start_local: "2027-02-17T10:00" });
    expect(day(plan)).toBe("2027-02-17T10:00");
    expect(plan.date_note).toContain("but the plan said Wed, Feb 17");
  });

  it("stays out of the way when booking is already open or there is no day-count rule", () => {
    expect(newPlan({ days_ahead: 120 }).date_note).toBe("");
    expect(newPlan({ days_ahead: null }).date_note).toBe("");
    expect(newPlan({ main_event: null }).date_note).toBe("");
  });

  it("keeps the note when a saved plan is opened again", () => {
    const saved = JSON.parse(JSON.stringify(newPlan({}, { start_local: "2027-02-20T10:00" })));
    expect(page.cleanPlan(saved, "x")).toEqual(saved);
  });
});

describe("reading Claude's answer", () => {
  it("keeps the timing source, and only links to https pages", () => {
    expect(newPlan().timing_source).toEqual({
      name: "Lumen & Vine on Tock", url: "https://example.com/tock", official: true, rule: "Opens 30 days ahead at 10:00 AM",
    });
    const plan = newPlan({ timing_source: { name: "A blog", url: "javascript:alert(1)", official: "yes", rule: "" } });
    expect(plan.timing_source).toEqual({ name: "A blog", url: null, official: false, rule: "" });
    expect(newPlan({ timing_source: null }).timing_source).toBeNull();
  });

  it("opens plans saved before these fields existed", () => {
    const older: Record<string, unknown> = rawPlan({}, { exact_time: undefined, alarm_minutes_before: 10 });
    delete older.timing_source;
    delete older.days_ahead;
    const plan = page.cleanPlan(older, "x");
    expect(plan.timing_source).toBeUndefined();
    expect(plan.steps[1].reminder.exact_time).toBe(true);
    expect(plan.main_event.exact_time).toBe(false);
  });

  it("shows a timed step's date from its reminder, not from Claude's label", () => {
    const [first, second] = newPlan().steps;
    expect(page.whenText(first)).toBe("Today");
    expect(page.whenText(second)).toBe("Thu, Feb 18, 10:00 AM EST");
  });

  it("carries caveats into the copied text", () => {
    const text = page.planToText(newPlan({ timing_conflict: "The restaurant's site says 7 days." }, { start_local: "2027-02-20T10:00" }));
    expect(text).toContain("Source: Lumen & Vine on Tock https://example.com/tock");
    expect(text).toContain("Sources disagree. The restaurant's site says 7 days.");
    expect(text).toContain("The dates didn't add up");
  });
});

describe("the prompt", () => {
  it("never uses one of the page's own example requests as its sample", () => {
    const prompt = page.buildPrompt("REQUEST", NY, NOW, true);
    const examples = [...html.matchAll(/class="example">([^<]+)</g)].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(0);
    for (const name of ["Carbone", "Half Dome", "Nakazawa", "Troms", "Valentine"]) {
      expect(examples.join(" ")).toContain(name);
      expect(prompt).not.toContain(name);
    }
    expect(prompt).not.toMatch(/30 days/);
  });
});
