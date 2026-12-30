import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** The page is a single HTML file, so these tests run its date and plan code straight out of it. */
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const logic = html.slice(
  html.indexOf("/* ---------- calendar helpers"),
  html.indexOf("/* ---------- state ----------"),
);
const page = new Function(
  `${logic}; return { calendarEvent, calendarEvents, resolveEvent, cleanPlan, cleanEntry, checkReleaseDay, checkChange, sortAdded, buildPrompt, planToText, whenText, keyMoment, nextUp, howSoon, venueTime, monthDays, shiftMonth, typedMoment, namesDay, typedDay, bookingLink, ANY_DAY, startDay, soFar, rescue, rating, openingLocal, dayState, dayFacts, choices, canChoose, asksDates, withPicks, settleDates, carryPicks, pickNotes };`,
)();

const LA = "America/Los_Angeles";
const NY = "America/New_York";
const NOW = new Date("2026-12-26T17:00:00Z");

beforeAll(() => vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));   // day labels depend on how far off the day is
afterAll(() => vi.useRealTimers());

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
  return new URL(page.calendarEvent(page.resolveEvent(cleaned), options).href).searchParams;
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

describe("how hard something is to get", () => {
  const rate = (demand: unknown, changes: Record<string, unknown> = {}) => page.rating(newPlan({ demand, ...changes }));

  /* What was found out about real activities in December 2026, and the rating each should get. The Wave's odds are from 2017. */
  it.each([
    ["Carbone for 4 on Valentine's Day, snapped up on release", { lasts: "minutes" }, "Very competitive"],
    ["a sunrise slot at Haleakala, often gone within 15 minutes", { lasts: "minutes" }, "Very competitive"],
    ["the Anne Frank House on a summer morning, gone in minutes", { lasts: "minutes" }, "Very competitive"],
    ["Half Dome's preseason lottery, 22% win", { lasts: "lottery", odds: 22 }, "Very competitive"],
    ["The Wave's lottery, about 4.5% win", { lasts: "lottery", odds: 4.5 }, "Very competitive"],
    ["the Statue of Liberty crown for a date that's gone", { lasts: "sold_out" }, "Very competitive"],
    ["Angels Landing's lottery, 30 to 43% win by unofficial counts", { lasts: "lottery", odds: 43 }, "Competitive"],
    ["the Anne Frank House on an off-season evening, gone in a few days", { lasts: "days" }, "Competitive"],
    ["Alcatraz on a summer weekend, on sale 90 days ahead and gone a month ahead", { lasts: "weeks" }, "Moderate"],
    ["Gramercy Tavern on a weekend, open 28 days ahead and full 2 weeks ahead", { lasts: "weeks" }, "Moderate"],
    ["a northern lights tour in February", { lasts: "weeks" }, "Moderate"],
    ["Cote on a weeknight, famous but often free the same week", { lasts: "rarely_sells_out" }, "Easy to get"],
  ])("rates %s", (_, demand, label) => {
    expect(rate(demand).label).toBe(label);
  });

  it("says what the rating rests on", () => {
    expect(rate({ lasts: "minutes" })).toEqual({ level: 4, label: "Very competitive", fact: "Usually gone right away" });
    expect(rate({ lasts: "lottery", odds: 22.4 }).fact).toBe("Lottery, about 22% win");
    expect(rate({ lasts: "lottery", odds: 0.4 }).fact).toBe("Lottery, under 1% win");
  });

  it("doesn't guess without evidence", () => {
    expect(rate({ lasts: "unknown" })).toEqual({ level: 0, label: "Not clear", fact: "No recent reports of how fast it goes" });
    expect(rate({ lasts: "it's famous" }).level).toBe(0);
    expect(rate({ lasts: "lottery", odds: null })).toEqual({ level: 0, label: "Lottery", fact: "The odds aren't published" });
    expect(rate({ lasts: "lottery", odds: 400 }).level).toBe(0);
    expect(rate(null)).toBeNull();
  });

  it("goes by the evidence, not by a label", () => {
    expect(rate({ lasts: "weeks" }, { difficulty: "very_competitive" }).label).toBe("Moderate");
    expect(rate(undefined, { difficulty: "competitive" })).toBeNull();
  });
});

describe("plans with nothing to book", () => {
  const sunset = { ...dinner, title: "Sunset at the pier", start_local: "2027-01-02T16:00", timezone: LA };
  const outing = (changes: Record<string, unknown> = {}) => newPlan({
    title: "Sunset at the pier", bottom_line: "No booking needed. Get there by 4:00 PM.", needs_booking: false, best_time: "An hour before sunset",
    recommendations: [{ pick: "West end", why: "It faces the sunset.", location: "West end, 1 Example Pier", url: "https://example.com/pier" }, { pick: "" }],
    map_search: "piers near Los Angeles", optional_booking: { what: "Reserve a parking space", why: "Worth it on weekends. $5.", url: "https://example.com/park", label: "Open parking" },
    pro_tips: ["Bring a layer."], key_facts: [{ label: "Cost", value: "Free" }],
    steps: [], key_step: null, timing_source: null, days_ahead: null, demand: null, main_event: sunset, ...changes,
  });
  const lead = (changes: Record<string, unknown> = {}) => page.keyMoment(outing(changes), NOW.getTime());

  it("have recommendations in place of steps and a rating", () => {
    const plan = outing({ steps: rawPlan().steps, demand: { lasts: "minutes" } });
    expect(plan.recommendations).toEqual([{ pick: "West end", why: "It faces the sunset.", location: "West end, 1 Example Pier", url: "https://example.com/pier" }]);
    expect(plan.steps).toEqual([]);
    expect(page.rating(plan)).toBeNull();
  });

  it("offer booking only as an option, and only when there is one", () => {
    expect(outing().optional_booking).toEqual({ what: "Reserve a parking space", why: "Worth it on weekends. $5.", url: "https://example.com/park", label: "Open parking" });
    expect(outing({ optional_booking: null }).optional_booking).toBeNull();
    expect(outing({ optional_booking: { what: "", url: "https://example.com/park" } }).optional_booking).toBeNull();
    expect(outing({ optional_booking: { what: "Reserve", url: "javascript:alert(1)" } }).optional_booking.url).toBeNull();
  });

  it("aren't turned into bookings when Claude forgets to say which kind they are", () => {
    expect(outing({ needs_booking: undefined })).toMatchObject({ needs_booking: false, steps: [] });
    expect(outing({ needs_booking: undefined, recommendations: undefined, steps: rawPlan().steps }).needs_booking).toBe(true); // plans saved before this was asked
  });

  it("lead with the best time to go", () => {
    expect(lead()).toEqual({ kind: "time", at: new Date("2027-01-03T00:00:00Z"), zone: LA, there: true });
    expect(lead({ main_event: null })).toMatchObject({ kind: "word", word: "An hour before sunset" });
    expect(lead({ main_event: null, best_time: null })).toMatchObject({ kind: "word", word: "Any time" });
  });

  it("go in the calendar under their own name", () => {
    expect(page.calendarEvents(outing(), LA).map((e: { title: string }) => e.title)).toEqual(["Sunset at the pier"]);
  });

  it("copy as recommendations and tips", () => {
    const text = page.planToText(outing());
    expect(page.planToText(outing({ map_search: null }))).toContain("\nRecommendations:\n• West end");
    expect(text).toContain("\nWhere to go:\n• West end: It faces the sunset. (West end, 1 Example Pier) https://example.com/pier\n");
    expect(text).toContain("Option to book: Reserve a parking space. Worth it on weekends. $5. https://example.com/park");
    expect(text).toContain("Tips:\n• Bring a layer.");
    expect(text).not.toContain("Steps:");
  });

  it("keep their steps if they were saved before recommendations were asked for", () => {
    const plan = outing({ recommendations: undefined, steps: rawPlan().steps });
    expect(plan.steps).toHaveLength(2);
    expect(page.rating(plan)).toBeNull();
  });

  it("are told apart from plans that need booking, which keep their steps", () => {
    const plan = outing({ needs_booking: true, steps: rawPlan().steps });
    expect([plan.steps.length, plan.recommendations, plan.optional_booking, plan.map_search]).toEqual([2, [], null, ""]);
  });

  it("come back the same after being saved", () => {
    const saved = JSON.parse(JSON.stringify(outing()));
    expect(page.cleanPlan(saved, "x")).toEqual(saved);
  });
});

describe("changing a plan", () => {
  const noChange = { date: "", people: 0, note: "" };
  const forFour = (changes: Record<string, unknown> = {}) => newPlan({ party_size: 4, ...changes });
  const onDay = (day: string, changes: Record<string, unknown> = {}) =>
    forFour({ main_event: { ...dinner, start_local: `${day}T19:30` }, days_ahead: null, ...changes });
  const note = (plan: unknown, change: object) => page.checkChange(plan, { ...noChange, ...change }, forFour()).date_note;

  it("tells Claude what changed, what changed before, and gives it the open plan", () => {
    const plan = { ...forFour(), date_note: "PAGE NOTE" };
    const change = { date: "2027-03-27", people: 6, note: "start an hour later" };
    const edit = { plan, madeAt: NOW.getTime(), earlier: ["Fri, Mar 19, 2027"], change };
    const prompt = page.buildPrompt("Dinner on March 20 for 4", NY, NOW, true, edit);
    expect(prompt).toContain("What I want to make happen: Dinner on March 20 for 4\nSince then I changed it to: Fri, Mar 19, 2027\n");
    expect(prompt).toContain("You made the plan below for this on December 26, 2026.");
    expect(prompt).toContain("- Sat, Mar 27, 2027\n- 6 people\n- “start an hour later”\n");
    expect(prompt).toContain('"rule":"Opens 30 days ahead at 10:00 AM"');
    expect(prompt).not.toContain("PAGE NOTE");
    expect(prompt).toMatch(/\n\nRight now it is Saturday, December 26, 2026 at 12:00\sPM in my timezone/);
  });

  it("adds nothing about changes to a new plan's request", () => {
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("What I want to make happen: REQUEST\n\nRight now it is");
  });

  it("says nothing when the change was made and the rest stayed put", () => {
    expect(note(onDay("2027-03-27"), { date: "2027-03-27" })).toBe("");
    expect(note(forFour({ party_size: 6 }), { people: 6 })).toBe("");
  });

  it("says so when the plan isn't for the date or number asked for", () => {
    expect(note(onDay("2027-03-28"), { date: "2027-03-27" })).toBe("You asked for Sat, Mar 27, 2027, but this plan is for Sun, Mar 28, 2027.");
    expect(note(forFour({ main_event: null }), { date: "2027-03-27" })).toBe("You asked for Sat, Mar 27, 2027, but this plan has no set date.");
    expect(note(forFour(), { people: 6 })).toBe("You asked for 6 people, but this plan is for 4.");
  });

  it("notices a date that moved when only the number of people was changed, unless a note could have moved it", () => {
    const moved = () => onDay("2027-03-27", { party_size: 6 });
    expect(note(moved(), { people: 6 })).toBe("You asked for Sat, Mar 20, 2027, but this plan is for Sat, Mar 27, 2027.");
    expect(note(moved(), { people: 6, note: "a week later" })).toBe("");
  });

  it("keeps the number of people for next time if Claude leaves it out", () => {
    const plan = page.checkChange(forFour({ party_size: null }), { ...noChange, people: 6 }, forFour());
    expect([plan.party_size, plan.date_note]).toEqual([6, ""]);
  });

  it("keeps the date check's note too", () => {
    const plan = newPlan({ party_size: 4 }, { start_local: "2027-02-20T10:00" });
    expect(page.checkChange(plan, { ...noChange, people: 6 }, forFour()).date_note).toMatch(/^The dates didn't add up: .* You asked for 6 people/);
  });
});

describe("choosing dates", () => {
  const opens = { rule: "days_ahead", ahead: 15, on: null, time: "09:00", timezone: NY };
  const choice = {
    activity: "Dinner at Lumen & Vine", time: "19:30", timezone: NY, duration_minutes: 120, location: "123 Example Street, New York, NY",
    fixed: [], from: null, until: null, closed: ["Sunday"], opens, free_cancel: true, cancel_hours: 24,
  };
  const show = (start_local: string, note: string | null = null, url: string | null = null) => ({ start_local, note, url });
  const shows = [show("2027-01-30T19:30"), show("2027-01-30T14:00", "Matinee"), show("2027-01-29T19:30", null, "https://example.com/friday"), show("2026-12-20T19:30")];

  /** A plan as Claude might return it when no day was named: tables open 15 days ahead and go right away. */
  const undated = (dates: Record<string, unknown> = {}, picks: string[] = [], changes: Record<string, unknown> = {}) => page.cleanPlan({
    ...rawPlan(), bottom_line: "Tables open 15 days ahead at 9:00 AM ET.", needs_booking: true, category: "dining", demand: { lasts: "minutes" }, party_size: 2,
    steps: [
      { title: "Create an account", timing: "now", when_label: "Today" },
      { title: "Book Lumen & Vine on Tock", detail: "Be on the page early.", timing: "scheduled", when_label: "15 days ahead", link_url: "https://example.com/book" },
    ],
    dates: { ...choice, ...dates }, picks, ...changes,
  }, "dinner");
  type Step = { title: string; note?: string; advice?: string; others?: string; timing: string; link_url: string | null; reminder: { start_local: string; description: string } | null };
  const chances = (plan: unknown, at = NOW.getTime()): Step[] => page.withPicks(plan, at).steps.filter((s: Step) => s.note);
  const brief = (plan: unknown) => chances(plan).map((s) => [s.title, s.note, s.reminder?.start_local ?? s.timing]);

  it("finds when booking opens for a day under each kind of rule", () => {
    const opening = (rule: string, ahead: number | null, on: string | null, day: string) =>
      page.openingLocal(undated({ opens: { ...opens, rule, ahead, on } }).dates.opens, day);
    expect(opening("days_ahead", 15, null, "2027-01-29")).toBe("2027-01-14T09:00");
    expect(opening("months_ahead", 1, null, "2027-03-31")).toBe("2027-02-28T09:00");
    expect(opening("monthly", 1, "15", "2027-03-20")).toBe("2027-02-15T09:00");
    expect(opening("monthly", 1, "31", "2027-03-20")).toBe("2027-02-28T09:00");
    expect(opening("weekly", 6, "Tuesday", "2027-03-18")).toBe("2027-02-02T09:00");
    expect(opening("weekly", 1, "Sunday", "2027-02-10")).toBe("2027-02-07T09:00");
    expect(opening("once", null, "2027-03-01", "2027-06-12")).toBe("2027-03-01T09:00");
    expect(opening("open_now", null, null, "2027-01-29")).toBe("");
  });

  it("follows days released in runs of their own, such as the 15th to the 14th", () => {
    const blocks = [{ from: "2027-05-15", until: "2027-06-14", opens: "2027-01-15" }, { from: "2027-06-15", until: "2027-07-14", opens: "2027-02-15" }];
    const plan = (picks: string[] = [], more: Record<string, unknown> = {}) => undated({ from: "2027-06-01", until: "2027-06-30", closed: [], opens: { ...opens, rule: "blocks", ahead: null, blocks } }, picks, more);
    expect(brief(plan(["2027-06-08", "2027-06-19"])).map(([title, , at]) => [title, at])).toEqual([["Book for Tue, Jun 8", "2027-01-15T09:00"], ["Book for Sat, Jun 19", "2027-02-15T09:00"]]);
    expect(page.withPicks(plan([], { flexible: true }), NOW.getTime()).steps[1]).toMatchObject({ title: "Book for Tue, Jun 1 to Mon, Jun 14", reminder: { start_local: "2027-01-15T09:00" } });
    expect(page.dayState(plan(), "2027-08-02T19:30", NOW.getTime()).state).toBe("unknown");
    const rule = (list: unknown) => undated({ opens: { ...opens, rule: "blocks", blocks: list } }).dates.opens.rule;
    expect([rule(blocks), rule([]), rule(null), rule([{ from: "2027-06-14", until: "2027-05-15", opens: "2027-01-15" }]), rule([{ from: "2027-05-15", until: "2027-06-14" }])]).toEqual(["blocks", "unknown", "unknown", "unknown", "unknown"]);
  });

  it("says by when to apply to a lottery, and never sends anyone to one that has closed", () => {
    const blocks = [{ from: "2027-03-01", until: "2027-03-31", opens: "2026-11-01", closes: "2026-11-30" }, { from: "2027-04-01", until: "2027-04-30", opens: "2026-12-01", closes: "2026-12-31" }, { from: "2027-05-01", until: "2027-05-31", opens: "2027-01-01", closes: "2027-01-31" }];
    const plan = (picks: string[], more: Record<string, unknown> = {}) => undated({ from: null, until: null, closed: [], opens: { ...opens, rule: "blocks", ahead: null, blocks } }, picks, { demand: { lasts: "lottery", odds: 5 }, ...more });
    const steps = (made: unknown, at: string) => page.withPicks(made, Date.parse(at)).steps.map((s: Record<string, unknown>) => [s.title, s.timing, s.advice]).filter(([title]: string[]) => /for|way in|Tock/.test(title));
    const picked = plan(["2027-03-10", "2027-04-08", "2027-05-05"]), before = "2026-12-28T15:00:00Z", lastHour = "2027-01-01T04:30:00Z", after = "2027-01-01T05:30:00Z";
    const closed = (day: string, on: string) => [`Look for another way in for ${day}`, "now", `Applications closed ${on}.`], may = ["Apply for Wed, May 5", "scheduled", "Apply by Sun, Jan 31, when it closes."];
    for (const at of [before, lastHour]) expect(steps(picked, at)).toEqual([closed("Wed, Mar 10", "Mon, Nov 30"), ["Apply for Thu, Apr 8", "now", "Apply by Thu, Dec 31, when it closes."], may]);
    expect(steps(plan(["2027-04-08"]), after)[0]).toEqual(closed("Thu, Apr 8", "Thu, Dec 31"));
    expect(steps(plan([], { flexible: true }), before).map(([title]: string[]) => title)).toEqual(["Book Lumen & Vine on Tock", "Apply for May"]);
    const backwards = undated({ opens: { ...opens, rule: "blocks", ahead: null, blocks: [{ ...blocks[2], closes: "2026-12-31" }] } }, ["2027-05-05"], { demand: { lasts: "lottery", odds: 5 } });
    expect(steps(backwards, before)[0][2]).not.toContain("closes");
    const ends = plan([], { flexible: true });
    Object.assign(ends.dates, { from: "2027-03-01", until: "2027-05-31" });
    expect(steps(ends, "2027-02-02T15:00:00Z")[0]).toEqual(["Look for another way in", "now", "Applications closed Sun, Jan 31."]);
  });

  it("gives the year for a day about a year off or more, and tells Claude to put the lottery before the costly ways in", () => {
    const plan = page.withPicks(undated({ from: "2028-04-03", until: "2028-04-09", closed: [], opens: { rule: "once", ahead: null, on: "2027-06-01", blocks: [], time: null, timezone: NY } }, ["2028-04-04"]), NOW.getTime());
    expect(plan.steps[plan.key_step - 1].title).toMatch(/ for Tue, Apr 4, 2028$/);
    const near = page.withPicks(undated({ from: "2027-04-03", until: "2027-04-09", closed: [], opens: { rule: "once", ahead: null, on: "2027-02-01", blocks: [], time: null, timezone: NY } }, ["2027-04-06"]), NOW.getTime());
    expect(near.steps[near.key_step - 1].title).toMatch(/ for Tue, Apr 6$/);
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("entering it is the key step, however long the odds");
  });

  it("works out the date of a step that's counted back from the day they pick", () => {
    const book = { title: "Book a room", timing: "now", when_label: "Today" }, eat = { title: "Reserve restaurants", detail: "They open early.", timing: "anytime", when_label: "60 days before", link_url: "https://example.com/eat", countdown: { days: 60, time: "06:00" } };
    const pay = { title: "Pay the balance", timing: "anytime", when_label: "30 days before", countdown: { days: 30, time: null } };
    const plan = (picks: string[], steps: unknown[] = [book, eat, pay]) => page.withPicks(undated({ opens: { rule: "open_now", timezone: NY } }, picks, { steps, key_step: 1 }), NOW.getTime());
    const dated = plan(["2027-03-10"]).steps.map((s: Step & { when_label: string }) => [s.timing, s.reminder?.start_local ?? s.when_label]);
    expect(dated).toEqual([["now", "Now"], ["scheduled", "2027-01-09T06:00"], ["scheduled", "2027-02-08T09:00"]]);
    expect(plan(["2027-03-10"]).steps[1].reminder).toMatchObject({ title: "Reserve restaurants", timezone: NY, exact_time: true, url: "https://example.com/eat", description: "They open early." });
    expect(plan(["2027-03-10", "2027-03-12"]).steps[1].detail).toBe("They open early. This is for Wed, Mar 10.");
    expect(plan(["2027-01-20"]).steps.map((s: Step & { when_label: string }) => s.when_label)).toEqual(["Now", "Now", "Now"]);   // too late to wait for either
    expect(plan([]).steps[1]).toMatchObject({ when_label: "60 days before", reminder: null });
    expect(plan(["2027-03-10"], [book, { ...eat, countdown: { days: "soon" } }]).steps[1].reminder).toBeNull();
  });

  it("doesn't guess an opening time that's in the middle of the night where they are", () => {
    const guess = (there: string, here: string, time: string | null = null) => {
      const raw = page.settleDates({ dates: { ...choice, timezone: there, opens: { rule: "months_ahead", ahead: 2, time, timezone: there } } }, "Visit in spring", NOW, here);
      return page.openingLocal(page.cleanPlan({ ...rawPlan(), ...raw }, "x").dates.opens, "2027-05-11").slice(11);
    };
    expect([guess("Europe/Madrid", NY), guess("Europe/Paris", LA), guess("Asia/Dubai", NY)]).toEqual(["15:00", "18:00", "18:00"]);   // 9:00 AM for them
    expect([guess(LA, NY), guess(NY, LA), guess("Asia/Tokyo", NY), guess(NY, NY)]).toEqual(["09:00", "12:00", "09:00", "09:00"]);
    expect(guess("Europe/Madrid", NY, "08:00")).toBe("08:00");   // a published time stays
  });

  it("leaves guessed start times out of the days unless two are on the same day", () => {
    const night = (start_local: string, time_confirmed = false) => ({ start_local, time_confirmed }), label = (...fixed: unknown[]) => {
      const plan = page.withPicks(undated({ fixed }, ["2027-04-06T08:00"]), NOW.getTime());
      return plan.steps[plan.key_step - 1].title;
    };
    expect(label(night("2027-04-06T08:00"), night("2027-04-07T08:00"))).toMatch(/ for Tue, Apr 6$/);
    expect(label(night("2027-04-06T08:00"), night("2027-04-06T20:00"))).toMatch(/ for Tue, Apr 6, around 8:00 AM$/);
    expect(label(night("2027-04-06T08:00", true), night("2027-04-07T08:00"))).toMatch(/ for Tue, Apr 6, 8:00 AM$/);
  });

  it("treats a reminder for a date worked out from last year as a guess, not an exact moment", () => {
    const step = { title: "Try the resale", detail: "Have your card ready.", timing: "scheduled", link_url: "https://example.com/resale", reminder: { title: "Try the resale", start_local: "2027-04-22T18:00", timezone: "Europe/London", duration_minutes: 15, description: "Have your card ready.", exact_time: true, expected: true } };
    const plan = page.cleanPlan({ title: "Festival", needs_booking: true, key_step: 1, steps: [step] }, "Festival"), [made] = plan.steps;
    expect(made.reminder.exact_time).toBe(false);
    expect(made.advice).toContain("a guess from last year");
    expect(page.keyMoment(plan, NOW.getTime()).isGuess).toBe(true);
    const link = new URL(page.calendarEvent(page.resolveEvent(made.reminder), { tz: NY }).href).searchParams;
    expect(link.get("dates")).toBe("20270422T170000Z/20270422T171500Z");   // no early start
    expect(link.get("details")!.match(/a guess from last year/g)).toHaveLength(1);
    expect(page.cleanPlan(plan, "Festival").steps).toEqual(plan.steps);   // the same again when it's reopened
  });

  it("doesn't lead with a class time it couldn't confirm", () => {
    const place = { pick: "Elm Park Yoga", why: "Beginners are welcome.", location: "Elm Park Yoga, Springfield", url: null };
    const dates = { activity: "Beginner yoga", time: "18:00", time_confirmed: false, timezone: NY, duration_minutes: 60, fixed: [], closed: [], opens: { rule: "open_now", timezone: NY } };
    const raw = { title: "Yoga", needs_booking: false, best_time: "Weekday evenings", recommendations: [place], steps: [], dates, picks: ["2027-01-06"] };
    const plan = page.withPicks(page.cleanPlan(raw, "Yoga"), NOW.getTime());
    expect(page.keyMoment(plan, NOW.getTime())).toMatchObject({ kind: "word", word: "Weekday evenings" });
    expect(page.pickNotes(plan, undefined, NY)).toEqual(["I couldn't confirm the start time for Wed, Jan 6. Check it before you go."]);
    expect(new URL(page.calendarEvent(page.resolveEvent(plan.main_event), { tz: NY, bigDay: true }).href).searchParams.get("details")).toContain("The start time isn't confirmed");
    expect(page.keyMoment(page.withPicks(page.cleanPlan({ ...raw, best_time: null }, "Yoga"), NOW.getTime()), NOW.getTime()).word).toBe("Check the time");
    expect(page.keyMoment(page.withPicks(page.cleanPlan({ ...raw, dates: { ...dates, time_confirmed: true } }, "Yoga"), NOW.getTime()), NOW.getTime()).kind).toBe("time");
  });

  it("says when an opening date is only a guess from last year", () => {
    const plan = (picks: string[], more: Record<string, unknown> = {}) => undated({ from: "2027-08-29", until: "2027-09-12", closed: [], opens: { rule: "once", ahead: null, on: "2027-05-27", blocks: [], time: "12:00", timezone: NY, expected: true } }, picks, more);
    for (const made of [plan(["2027-08-31"]), plan([], { flexible: true })].map((p) => page.withPicks(p, NOW.getTime())).map((p) => p.steps[p.key_step - 1])) {
      expect(made.advice).toContain("That date is a guess from last year, so check the real one first.");
      expect([made.timing, made.reminder.start_local, made.reminder.exact_time]).toEqual(["scheduled", "2027-05-27T12:00", false]);
    }
    expect(page.dayFacts(plan([]), NOW.getTime(), NY).note).toMatch(/around Thu, May 27$/);
    expect(page.dayState(plan([]), "2027-08-31T11:00", Date.parse("2027-05-28T12:00:00Z")).state).toBe("unknown");
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("set expected to true");
  });

  it("opens Resy on the day and for the people it's for, not whatever day the link had", () => {
    const old = "https://resy.com/cities/charleston-sc/venues/husk?date=2026-12-02&seats=2", resy = (query: string) => `https://resy.com/cities/charleston-sc/venues/husk${query}`;
    expect(page.bookingLink(old, "2027-01-16T19:00", 4)).toBe(resy("?date=2027-01-16&seats=4"));
    expect(page.bookingLink(old, null, null)).toBe(resy(""));
    for (const link of [null, "https://blog.resy.com/2021/04/fig?date=2021-04-01", "https://example.com/cities/x?date=2026-12-02"]) expect(page.bookingLink(link, "2027-01-16T19:00", 4)).toBe(link);
    const steps = [{ title: "Book Husk on Resy", timing: "scheduled", link_url: old }], plan = undated({}, ["2027-01-29"], { steps });
    expect(plan.steps[0].link_url).toBe(resy("?seats=2"));
    const [booking] = page.withPicks(plan, NOW.getTime()).steps;
    expect([booking.link_url, booking.reminder.url]).toEqual(Array(2).fill(resy("?seats=2&date=2027-01-29")));
    const set = page.cleanPlan({ ...rawPlan(), party_size: 4, steps: [{ title: "Book", timing: "now", link_url: old }], main_event: { title: "Dinner", start_local: "2027-01-23T19:00", timezone: NY, url: old } }, "dinner");
    expect([set.steps[0].link_url, set.main_event.url]).toEqual(Array(2).fill(resy("?date=2027-01-23&seats=4")));
  });

  it("treats a rule with a part missing as not known, instead of guessing", () => {
    const rule = (changes: Record<string, unknown>) => undated({ opens: { ...opens, ...changes } }).dates.opens.rule;
    expect([rule({ ahead: null }), rule({ rule: "monthly", ahead: 1 }), rule({ rule: "once", on: "soon" }), rule({ rule: "sometimes" })]).toEqual(Array(4).fill("unknown"));
    expect(undated({ opens: null }).dates.opens).toMatchObject({ rule: "unknown", timezone: NY });
    expect(undated({ timezone: "Nowhere" }).dates).toBeNull();
  });

  it("says whether a day is open, opens later or has probably gone", () => {
    const state = (day: string, lasts = "minutes", dates = {}) => page.dayState(undated(dates, [], { demand: { lasts } }), `${day}T19:30`, NOW.getTime());
    expect(state("2027-01-29")).toEqual({ state: "opens", at: new Date("2027-01-14T14:00:00Z") });
    expect(state("2027-01-10").state).toBe("late"); // opened three hours ago
    expect(state("2027-01-10", "hours").state).toBe("open");
    expect(state("2026-12-28", "weeks").state).toBe("open");
    expect(state("2027-01-29", "minutes", { opens: { ...opens, rule: "open_now" } }).state).toBe("open");
    expect(state("2027-01-29", "minutes", { opens: null }).state).toBe("unknown");
  });

  it("offers the days still to come, up to a year ahead or the end of the season", () => {
    const range = (dates = {}) => { const { first, last, any } = page.choices(undated(dates).dates, NOW.getTime()); return [first, last, any]; };
    expect(range()).toEqual(["2026-12-26", "2027-12-26", true]);
    expect(range({ time: "11:00" })).toEqual(["2026-12-27", "2027-12-26", true]); // today's has started
    expect(range({ from: "2027-06-01", until: "2027-08-31" })).toEqual(["2027-06-01", "2027-08-31", true]);
    expect(range({ until: "2026-12-01" })[2]).toBe(false);
    const { options } = page.choices(undated({ fixed: shows }).dates, NOW.getTime());
    expect(options.map((f: { start_local: string }) => f.start_local)).toEqual(["2027-01-29T19:30", "2027-01-30T14:00", "2027-01-30T19:30"]);
  });

  it("keeps up to three picks in order, and drops any that can't work", () => {
    const { picks } = undated({ until: "2027-03-31", closed: ["Sunday", "2027-02-12"] }, ["2027-01-31", "2027-02-12", "2027-04-02", "2027-02-19", "2027-02-19", "2027-01-29", "2027-02-05", "2027-02-06"]);
    expect(picks).toEqual(["2027-02-19T19:30", "2027-01-29T19:30", "2027-02-05T19:30"]);
    expect(undated({ fixed: shows }, ["2027-01-30T14:00", "2027-01-31T19:30"]).picks).toEqual(["2027-01-30T14:00"]);
  });

  it("gives each pick its own booking moment and reminder, soonest first", () => {
    const plan = page.withPicks(undated({}, ["2027-01-29", "2027-02-05", "2027-02-19"]), NOW.getTime());
    expect(brief(undated({}, ["2027-01-29", "2027-02-05", "2027-02-19"]))).toEqual([
      ["Book for Fri, Jan 29", "First choice", "2027-01-14T09:00"],
      ["Book for Fri, Feb 5", "Second choice", "2027-01-21T09:00"],
      ["Book for Fri, Feb 19", "Third choice", "2027-02-04T09:00"],
    ]);
    expect(plan.steps[0].title).toBe("Create an account");
    expect(page.keyMoment(plan, NOW.getTime())).toMatchObject({ kind: "time", at: new Date("2027-01-14T14:00:00Z"), zone: NY });
    expect(page.calendarEvents(plan, NY).map((e: { title: string }) => e.title)).toEqual([
      "9:00 AM: Book Lumen & Vine on Tock for Fri, Jan 29", "9:00 AM: Book Lumen & Vine on Tock for Fri, Feb 5", "9:00 AM: Book Lumen & Vine on Tock for Fri, Feb 19",
      "Dinner at Lumen & Vine", "Dinner at Lumen & Vine", "Dinner at Lumen & Vine",
    ]);
    expect(chances(undated({}, ["2027-01-29", "2027-02-05"]))[1].reminder?.description).toBe("Skip this if you already have Fri, Jan 29. Be on the page early.");
  });

  it("makes an earlier day a safety net while a better one is still to open, if it can be cancelled", () => {
    const [net, best] = chances(undated({}, ["2027-02-05", "2027-01-29"]));
    expect([net.title, net.note]).toEqual(["Book for Fri, Jan 29", "Second choice, as a safety net"]);
    expect(net.advice).toBe("Your first choice, Fri, Feb 5, opens later, so book this as a safety net. Cancel it if you get a day you like better. That's free until 24 hours before.");
    expect(best.others).toBe("If you get this, cancel Fri, Jan 29.");

    const [kept, other] = chances(undated({ free_cancel: false, cancel_hours: null }, ["2027-02-05", "2027-01-29"]));
    expect([kept.note, other.others]).toEqual(["Second choice", ""]);
    expect(kept.advice).toContain("You can't cancel for free, so only book this if you'd be happy to keep it.");
    expect(chances(undated({ free_cancel: null }, ["2027-02-05", "2027-01-29"]))[0].advice).toContain("only if it's free to cancel, which I couldn't confirm");
  });

  it("doesn't call a day a safety net when it comes round before the better one opens", () => {
    const [first, best] = chances(undated({}, ["2027-02-19", "2027-01-29"])); // Feb 19 opens on Feb 4
    expect(first.note).toBe("Second choice");
    expect(first.advice).toBe("Your first choice, Fri, Feb 19, doesn't open until Thu, Feb 4, after this day has passed. Skip this one if you'd rather wait.");
    expect(best.others).toBe("");
  });

  it("doesn't call a day a safety net when it's too late to cancel by the time the better one opens", () => {
    /* A week apart, where tables open a week ahead: next Saturday's open on the morning of this one. */
    const saturdays = (cancel_hours: number | null, free_cancel: boolean | null = true) => chances(undated({ opens: { ...opens, ahead: 7 }, cancel_hours, free_cancel }, ["2027-01-23", "2027-01-16"]));
    for (const [hours, free] of [[24, true], [null, true], [null, null]] as const) {
      const [first, best] = saturdays(hours, free);
      expect([first.note, best.others]).toEqual(["Second choice", ""]);
      expect(first.advice).toBe(`Your first choice, Sat, Jan 23, doesn't open until Sat, Jan 16, ${hours === null ? "probably " : ""}too late to cancel this one for free. Skip this one if you'd rather wait.`);
    }
    const [net, best] = saturdays(4);
    expect([net.note, best.others]).toEqual(["Second choice, as a safety net", "If you get this, cancel Sat, Jan 16."]);
    expect(net.advice).toMatch(/That's free until 4 hours before\.$/);
    expect(chances(undated({ cancel_hours: 72 }, ["2027-02-05", "2027-01-29"]))[0].advice).toMatch(/That's free until 3 days before\.$/);
    expect(chances(undated({ cancel_hours: 0 }, ["2027-02-05", "2027-01-29"]))[0].advice).toMatch(/a day you like better\.$/);
  });

  it("says when a start time is only a guess", () => {
    const fixed = [{ start_local: "2027-01-23T14:00", time_confirmed: true }, { start_local: "2027-01-23T19:30", time_confirmed: false }, { start_local: "2027-01-24T15:00" }];
    const plan = undated({ fixed, opens: { rule: "open_now" } }, ["2027-01-23T19:30", "2027-01-23T14:00", "2027-01-24T15:00"]), made = page.withPicks(plan, NOW);
    expect(chances(plan)[0].advice).toContain("Sat, Jan 23, 2:00 PM, then Sun, Jan 24, 3:00 PM");
    expect(chances(plan)[0].title).toContain("Sat, Jan 23, around 7:30 PM");
    expect(page.pickNotes(plan, chances(plan)[0], NY)).toEqual(["I couldn't confirm the start time for Sat, Jan 23. Check it before you book."]);
    expect(made.main_event.time_confirmed).toBe(false);
  });

  it("books days that open together in one go, with the others to fall back on", () => {
    const month = undated({ opens: { ...opens, rule: "monthly", ahead: 1, on: "1" } }, ["2027-02-19", "2027-02-05", "2027-03-05"]);
    expect(brief(month)).toEqual([["Book for Fri, Feb 19", "First choice", "2027-01-01T09:00"], ["Book for Fri, Mar 5", "Third choice", "2027-02-01T09:00"]]);
    expect(chances(month)[0].advice).toBe("If it's gone, try Fri, Feb 5.");
    const lottery = undated({ opens: { ...opens, rule: "once", on: "2027-03-01" } }, ["2027-06-11", "2027-06-12"], { demand: { lasts: "lottery", odds: 22 } });
    expect(brief(lottery)).toEqual([["Apply for Fri, Jun 11", "First choice", "2027-03-01T09:00"]]);
    expect(chances(lottery)[0].advice).toBe("If you can list more than one date, add Sat, Jun 12.");
  });

  it("leads with a day that can still be had, and only then with cancellations", () => {
    const plan = page.withPicks(undated({}, ["2027-01-02", "2027-01-29"]), NOW.getTime());
    expect(plan.steps.map((s: Step) => s.title)).toEqual(["Create an account", "Look for a cancellation on Sat, Jan 2", "Book for Fri, Jan 29"]);
    expect(plan.key_step).toBe(3);
    const late = page.withPicks(undated({}, ["2027-01-02", "2027-01-05"]), NOW.getTime());
    expect(late.steps[late.key_step - 1]).toMatchObject({ timing: "now", reminder: null, advice: "Booking opened Fri, Dec 18, and it's usually gone right away. If there isn't one, try Tue, Jan 5." });
  });

  it("says when it isn't known when booking opens", () => {
    const [step] = chances(undated({ opens: { ...opens, rule: "unknown" } }, ["2027-01-29"]));
    expect([step.timing, step.advice]).toEqual(["now", "I couldn't find when booking opens, so check now."]);
  });

  it("offers set dates with their own times, names and pages", () => {
    const plan = undated({ activity: "Swan Lake", fixed: shows, closed: [], opens: { rule: "open_now" } }, ["2027-01-30T14:00", "2027-01-29T19:30"], { category: "tickets", demand: { lasts: "weeks" } });
    const [step] = chances(plan);
    expect([step.title, step.advice, step.link_url]).toEqual(["Get tickets for Sat, Jan 30, 2:00 PM", "If it's sold out, try Fri, Jan 29, 7:30 PM.", "https://example.com/book"]);
    expect(page.withPicks(plan, NOW.getTime()).days.map((d: { title: string }) => d.title)).toEqual(["Swan Lake", "Swan Lake: Matinee"]);
    expect(chances({ ...plan, picks: ["2027-01-29T19:30"] })[0].link_url).toBe("https://example.com/friday");
  });

  it("doesn't insist on a day when there's nothing to book, but can put one in the calendar", () => {
    const free = { needs_booking: false, steps: [], recommendations: [{ pick: "West end" }], demand: null };
    const asks = (plan: unknown) => [page.canChoose(plan, NOW.getTime()), page.asksDates(plan, NOW.getTime())];
    const anyDay = undated({ opens: { rule: "open_now" } }, [], { ...free, main_event: dinner });
    expect(asks(anyDay)).toEqual([true, false]);
    expect(anyDay.main_event.start_local).toBe("2027-03-20T19:30"); // the day Claude suggests, until they pick one
    expect(page.withPicks({ ...anyDay, picks: ["2027-01-29T19:30"] }, NOW.getTime()).main_event.start_local).toBe("2027-01-29T19:30");

    expect(asks(undated({ fixed: shows, closed: [] }, [], free))).toEqual([true, true]); // it only happens on a few days
    const plan = page.withPicks(undated({ fixed: shows, closed: [] }, ["2027-01-30T14:00", "2027-01-29T19:30"], free), NOW.getTime());
    expect(page.keyMoment(plan, NOW.getTime())).toMatchObject({ kind: "time", at: new Date("2027-01-30T00:30:00Z") });
    expect(page.calendarEvents(plan, NY)).toHaveLength(2);
  });

  it("says once what's true of every day, and marks only the days that differ", () => {
    const facts = (dates: Record<string, unknown> = {}, changes: Record<string, unknown> = {}) => page.dayFacts(undated(dates, [], changes), NOW.getTime(), NY);
    const said = (...args: Parameters<typeof facts>) => { const { note, sayEach, kinds } = facts(...args); return [note.replace("\u00a0", " "), sayEach, [...kinds]]; };
    expect(said()).toEqual(["", true, ["late", "opens"]]); // those within 15 days have probably gone, and later ones open one by one
    expect(facts().best).toBe("2027-01-11"); // the first that can still be had: Jan 10 is a Sunday, when it's closed
    expect([facts().isOff("2027-01-10"), facts().isOff("2027-01-11")]).toEqual([true, false]);
    expect(said({ opens: { ...opens, rule: "open_now" } })).toEqual(["Booking is open for all of these", false, []]);
    expect(said({ opens: { ...opens, rule: "once", on: "2027-01-10" } })).toEqual(["Booking opens Sun, Jan 10, 9:00 AM", false, []]);
    expect(said({ opens: null })).toEqual(["Couldn't find when booking opens", false, []]);
    expect(said({ opens: { rule: "open_now" }, fixed: shows }, { category: "tickets" })).toEqual(["Tickets are on sale for all of these", false, []]);
    expect(said({}, { needs_booking: false })).toEqual(["No booking needed", false, []]);
  });

  it("doesn't ask for a day they already named", () => {
    const answer = () => ({ dates: { ...choice }, main_event: { ...dinner, start_local: "2027-01-29T19:30" } });
    expect(page.settleDates(answer(), "Dinner on January 29", NOW, NY).dates).toBeNull();
    expect(page.settleDates(answer(), "Fri, Jan 29, 2027", NOW, NY).dates).toBeNull(); // or chose when changing the plan
    expect(page.settleDates(answer(), "Dinner in January", NOW, NY).dates).not.toBeNull();
    expect(page.settleDates(answer(), "Dinner the week of January 25", NOW, NY).dates).not.toBeNull();
    const oneNight = undated({ fixed: [shows[2]] });
    expect([page.canChoose(oneNight, NOW), page.carryPicks(oneNight, [], NOW), oneNight.picks]).toEqual([false, "", ["2027-01-29T19:30"]]); // and there's only one to choose
  });

  it("keeps the picks when a plan is reworked, and says which can't be kept", () => {
    const was = undated({}, ["2027-01-29", "2027-02-05"]);
    const rework = (dates: Record<string, unknown>) => { const plan = undated(dates), lost = page.carryPicks(plan, was.picks, NOW, was.dates); return [plan.picks, lost]; };
    expect(rework({ time: "18:00" })).toEqual([["2027-01-29T18:00", "2027-02-05T18:00"], ""]);
    expect(rework({ closed: ["2027-02-05"] })).toEqual([["2027-01-29T19:30"], "Fri, Feb 5 isn't available, so it's off your list."]);
    expect(rework({ fixed: [show("2027-01-29T20:00"), show("2027-02-06T20:00")] })[1]).toBe("Fri, Jan 29 and Fri, Feb 5 aren't available, so they're off your list.");
  });

  it("works in the days picked while Claude was still searching, and says which can't be kept", () => {
    const land = (picks: string[], dates: Record<string, unknown> = {}, changes: Record<string, unknown> = {}) => { const plan = undated(dates, [], changes), lost = page.carryPicks(plan, picks, NOW); return [plan.picks, lost]; };
    expect(land(["2027-01-29", "2027-01-24", "2027-01-31"])).toEqual([["2027-01-29T19:30"], "Sun, Jan 24 and Sun, Jan 31 aren't available, so they're off your list."]);
    expect(land(["2027-01-30"], { fixed: shows, closed: [] })).toEqual([["2027-01-30T19:30"], ""]); // two shows that day, so the one nearest the usual time
    expect(land(["2027-03-20"], {}, { dates: null, main_event: dinner })).toEqual([[], ""]);
    expect(land(["2027-01-29"], {}, { dates: null, main_event: dinner })).toEqual([[], "You picked Fri, Jan 29, but this plan is for Sat, Mar 20."]);
    expect(land(["2027-01-29"], {}, { dates: null, main_event: null })).toEqual([[], "You picked Fri, Jan 29, but this plan has no set date."]);
  });

  it("gives a date the same page as the one before when it doesn't name its own", () => {
    const fixed = [{ start_local: "2027-01-20T19:30", url: "https://example.com/a" }, { start_local: "2027-01-21T19:30" }, { start_local: "2027-01-22T19:30", url: null }, { start_local: "2027-01-23T19:30" }];
    expect(undated({ fixed }).dates.fixed.map((f: { url: string | null }) => f.url)).toEqual(["https://example.com/a", "https://example.com/a", null, null]);
  });

  it("takes back reminders for dates that were dropped, and keeps the rest", () => {
    const plan = undated({}, ["2027-01-29", "2027-02-05"]);
    const added = page.calendarEvents(page.withPicks(plan, NOW.getTime()), NY).slice(0, 2);
    const sorted = page.sortAdded({ plan, meta: { timezone: NY, added, stale: [] } }, undated({}, ["2027-01-29", "2027-02-19"]), NY, NOW.getTime());
    expect([sorted.added, sorted.stale]).toEqual([[added[0]], [added[1]]]);
  });

  it("offers the day itself, not booked yet, once one is picked and it can be booked now", () => {
    const events = (picks: string[]) => page.calendarEvents(page.withPicks(undated({ opens: { rule: "open_now" } }, picks), NOW.getTime()), NY).map((e: { title: string }) => e.title);
    const day = "Dinner at Lumen & Vine", unbooked = `${day} (not booked yet)`;
    expect(events([])).toEqual([]);
    expect(events(["2027-01-29"])).toEqual([unbooked]);
    expect(events(["2027-01-29", "2027-02-05"])).toEqual([day, day, unbooked, unbooked]);
  });

  it("warns about a holiday, or a time that wasn't found", () => {
    const notes = (plan: unknown) => { const picked = page.withPicks(plan, NOW.getTime()); return page.pickNotes(picked, picked.steps[picked.key_step - 1], LA); };
    expect(notes(undated({ closed: [] }, ["2027-02-14"]))).toEqual(["Sun, Feb 14 is Valentine's Day, when restaurants often have a set menu and a different booking date. Check the official page."]);
    expect(notes(undated({}, ["2027-10-30"]))).toEqual([]);
    expect(notes(undated({ opens: { ...opens, time: null } }, ["2027-01-29"]))).toEqual(["I couldn't find the time booking opens, so this says 6:00 AM. Check the booking page the day before."]);
    expect(chances(undated({ opens: { ...opens, time: null } }, ["2027-01-29"]))[0].reminder).toMatchObject({ exact_time: false });
  });

  it("copies the picks and what to do about each", () => {
    const text = page.planToText(page.withPicks(undated({}, ["2027-02-05", "2027-01-29"]), NOW.getTime()));
    expect(text).toContain("Your dates, favorite first: Fri, Feb 5; Fri, Jan 29");
    expect(text).toMatch(/2\. Book for Fri, Jan 29 \(Thu, Jan 14, 9:00\sAM EST\)\n {3}Be on the page early\.\n {3}Your first choice/);
    expect(text).not.toContain("When:");
  });

  /** What someone flexible is told to do: each step that books, when it's for, and the advice with it. */
  const anyDay = (dates: Record<string, unknown> = {}, changes: Record<string, unknown> = {}, at = NOW.toISOString()) => {
    const plan = undated(dates, [], { flexible: true, ...changes }), now = new Date(at).getTime(), made = page.withPicks(plan, now);
    expect([plan.flexible, page.asksDates(plan, now), made.main_event, made.steps[0].title]).toEqual([true, false, null, "Create an account"]);
    return made.steps.filter((s: Step) => s.advice !== undefined).map((s: Step) => [s.title, s.reminder?.start_local ?? s.timing, s.advice]);
  };

  it("gives someone flexible the next chance to book, and the one after that once it has gone", () => {
    expect(anyDay()).toEqual([["Book for Mon, Jan 11", "2026-12-27T09:00", "That's the next day to open. If you miss it, try again the day after. Sooner days are likely full, but check for cancellations."]]);
    expect(anyDay({}, {}, "2026-12-27T14:20:00Z")).toEqual([ // twenty minutes after it opened
      ["Book Lumen & Vine on Tock", "now", "Booking is open through Mon, Jan 11, but sooner days are likely full."],
      ["Book for Tue, Jan 12", "2026-12-28T09:00", "That's the next day to open. If you miss it, try again the day after."],
    ]);
    expect(anyDay({}, {}, "2026-12-27T15:30:00Z").map((s: string[]) => s.slice(0, 2))).toEqual([["Book for Tue, Jan 12", "2026-12-28T09:00"]]);
  });

  it("sends someone flexible to book now while days are left, with the next to open as a fallback", () => {
    expect(anyDay({}, { demand: { lasts: "days" } })).toEqual([
      ["Book Lumen & Vine on Tock", "now", "Booking is open through Sat, Jan 9, so see which days are left. The ones before Mon, Jan 4 are likely full."],
      ["Book for Mon, Jan 11", "2026-12-27T09:00", "That's the next day to open. If you miss it, try again the day after."],
    ]);
    expect(anyDay({ opens: { rule: "open_now" } })).toEqual([["Book Lumen & Vine on Tock", "now", ""]]);
    expect(anyDay({ opens: { rule: "unknown" } })).toEqual([["Book Lumen & Vine on Tock", "now", "I couldn't find when booking opens, so check now."]]);
    expect(anyDay({ opens: { ...opens, rule: "once", on: "2026-12-01" } })).toEqual([["Look for a cancellation", "now", "Booking opened Tue, Dec 1, and it's usually gone right away."]]);
  });

  it("tells someone flexible when many days open together", () => {
    const first = (rule: string, ahead: number | null, on: string | null, changes = {}) => anyDay({ opens: { ...opens, rule, ahead, on } }, changes)[0];
    expect(first("once", null, "2027-01-15")).toEqual(["Book Lumen & Vine on Tock", "2027-01-15T09:00", "Every date opens at once, so have a few in mind."]);
    expect(first("once", null, "2027-01-15", { demand: { lasts: "lottery" } })[2]).toBe("List as many dates as it lets you, for the best odds.");
    expect(first("monthly", 1, "1").slice(0, 2)).toEqual(["Book for February", "2027-01-01T09:00"]);
    expect(first("weekly", 1, "Monday").slice(0, 2)).toEqual(["Book for the week of Mon, Jan 4", "2026-12-28T09:00"]);
    /* Mar 29, 30 and 31 all open on Feb 28, a month ahead, so the next try is the day after that. */
    expect(anyDay({ opens: { ...opens, rule: "months_ahead", ahead: 1 } }, {}, "2027-02-28T10:00:00Z")[0].slice(0, 3)).toEqual(["Book for Mon, Mar 29", "2027-02-28T09:00", expect.stringContaining("try again the day after.")]);
  });

  it("doesn't offer days, or trip over them, when every one of them is closed", () => {
    const shut = [{ closed: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] }, { from: "2027-01-31", until: "2027-02-01", closed: ["Sunday", "Monday"] }, { until: "2027-01-02", from: "2027-01-02", closed: ["2027-01-02"] }];
    for (const dates of shut) {
      const now = NOW.getTime(), plan = undated(dates, [], { flexible: true }), made = page.withPicks(plan, now);
      expect([page.canChoose(plan, now), page.asksDates({ ...plan, flexible: false }, now), made.main_event, made.steps]).toEqual([false, false, null, plan.steps]);
    }
    expect(page.canChoose(undated({ from: "2027-01-31", until: "2027-02-02", closed: ["Sunday", "Monday"] }), NOW.getTime())).toBe(true); // the Tuesday is left
  });

  it("remembers that they're flexible, unless there are days picked or none to pick from", () => {
    const plan = undated({}, [], { flexible: true });
    expect(page.cleanPlan(JSON.parse(JSON.stringify(plan)), "x")).toEqual(plan);
    expect([undated().flexible, undated({}, ["2027-01-29"], { flexible: true }).flexible, newPlan({ flexible: true }).flexible]).toEqual([false, false, false]);
    expect(page.planToText(page.withPicks(plan, NOW.getTime()))).toContain("Your dates: flexible");
    const free = page.withPicks(undated({}, [], { needs_booking: false, steps: [], recommendations: [{ pick: "Elm Park", why: "Free." }], flexible: true }), NOW.getTime());
    expect([page.keyMoment(free, NOW.getTime()).kind, free.steps]).toEqual(["word", []]);
  });

  it("comes back the same after being saved, and says so when every day has passed", () => {
    const plan = undated({ fixed: shows }, ["2027-01-30T19:30"], { others: ["Dinner at Elm Grill", ""] });
    expect(plan.others).toEqual(["Dinner at Elm Grill"]);
    expect(page.cleanPlan(JSON.parse(JSON.stringify(plan)), "x")).toEqual(plan);
    const later = new Date("2027-03-01T00:00:00Z").getTime();
    expect(page.keyMoment(page.withPicks(plan, later), later).kind).toBe("over");
  });
});

describe("an answer that's still being written", () => {
  const answer = { title: 'Dinner at "Lumen" {and}, Vine', bottom_line: "One, two \\ three.", dates: { fixed: [{ start_local: "2027-01-01T10:00" }], closed: ["Sunday"] }, main_event: null, sources: [{ title: "A, B" }] };
  const text = JSON.stringify(answer), names = Object.keys(answer);

  it("gives the fields that are finished, wherever it has got to", () => {
    expect([page.soFar(""), page.soFar("Thinking..."), page.soFar('{"title":"Dinner, for')]).toEqual([null, null, null]);
    for (let end = 1; end < text.length; end++) {
      const read = page.soFar(text.slice(0, end)) ?? {}, done = Object.keys(read);
      expect(done).toEqual(names.slice(0, done.length));
      expect(answer).toMatchObject(read);
    }
    expect(page.soFar(text)).toEqual(answer);
  });

  it("is kept if it breaks off after all that matters, so the search isn't wasted", () => {
    const failed = (code: string, partial?: string) => { try { return page.rescue({ code, text: partial }); } catch (err) { return (err as { code: string }).code; } };
    expect(failed("invalid_json", `Here you go:\n\`\`\`json\n${text}\n\`\`\`\nEnjoy, and have fun!`)).toEqual(answer);
    expect(failed("upstream_error", text.slice(0, -6))).toEqual({ ...answer, sources: undefined });
    expect(failed("upstream_error", text.slice(0, text.indexOf("null")))).toBe("upstream_error");
    expect([failed("invalid_json"), failed("refused", text)]).toEqual(["invalid_json", "refused"]);
  });
});

describe("what a plan leads with", () => {
  const at = (iso: string) => new Date(iso).getTime();
  const lead = (changes: Record<string, unknown> = {}, now = NOW.getTime()) => page.keyMoment(newPlan(changes), now);
  const doNow = { key_step: 1 };

  it("is the key step's time while that is ahead, then now, then over once the day has passed", () => {
    expect(lead()).toMatchObject({ kind: "time", at: new Date("2027-02-18T15:00:00Z"), zone: NY });
    expect(lead({}, at("2027-02-18T15:00:01Z"))).toEqual({ kind: "now", was: new Date("2027-02-18T15:00:00Z") });
    expect(lead({}, at("2027-03-21T01:31:00Z")).kind).toBe("over");
  });

  it("is now for something to do right away, and words when there is no time", () => {
    expect(lead(doNow)).toEqual({ kind: "now" });
    const anytime = [{ title: "Pack layers", timing: "anytime", when_label: "The week before", reminder: null }];
    expect(lead({ steps: anytime, key_step: 1 })).toMatchObject({ kind: "word", word: "The week before" });
  });

  it("finds the next date for the list of plans", () => {
    expect(page.nextUp(newPlan(), NOW.getTime())).toEqual({ title: "Book it", at: new Date("2027-02-18T15:00:00Z") });
    expect(page.nextUp(newPlan(), at("2027-02-19T00:00:00Z")).title).toBe("Dinner at Lumen & Vine");
    expect(page.nextUp(newPlan(), at("2027-04-01T00:00:00Z"))).toBeNull();
  });

  it("says how soon in the largest unit that helps", () => {
    const soon = (iso: string) => page.howSoon(at(iso), NOW.getTime(), NY); // now is 12:00 PM on Dec 26
    expect(soon("2027-01-15T15:00:00Z")).toBe("in 20 days");
    expect(soon("2026-12-27T15:00:00Z")).toBe("tomorrow");
    expect(soon("2026-12-27T04:30:00Z")).toBe("in 12 hours");
    expect(soon("2026-12-26T17:25:00Z")).toBe("in 25 minutes");
  });

  it("gives the venue's time only when it reads differently", () => {
    const opens = new Date("2027-01-15T15:00:00Z");
    expect(page.venueTime(opens, NY, LA)).toBe("10:00 AM Eastern Time");
    expect(page.venueTime(opens, NY, NY)).toBe("");
    expect(page.venueTime(new Date("2027-01-15T05:00:00Z"), NY, LA)).toBe("12:00 AM Eastern Time, Fri, Jan 15");
  });
});

describe("the dial and the calendar", () => {
  const typed = (text: string) => {
    const wall = page.typedMoment(text, NOW.getTime(), NY);
    return wall === null ? null : new Date(wall).toISOString().slice(0, 16);
  };

  it("reads the day being typed, as its next occurrence", () => {
    expect(typed("Dinner at Carbone for 4 on Valentine's Day")).toBe("2027-02-14T12:00");
    expect(typed("Omakase for 2 on March 20")).toBe("2027-03-20T12:00");
    expect(typed("the 3rd of July, 8:30 pm")).toBe("2027-07-03T20:30");
    expect(typed("New Year's Eve party")).toBe("2026-12-31T12:00");
    expect(typed("brunch on Saturday")).toBe("2027-01-02T12:00"); // today is a Saturday
    expect(typed("table tomorrow at 7pm")).toBe("2026-12-27T19:00");
  });

  it("stays put when no day or time is named", () => {
    for (const text of ["", "Hike Half Dome this summer", "Tromsø in February for 4", "March 2027", "Feb 31", "a market for 12"]) expect(typed(text)).toBeNull();
  });

  it("reads a day written in Spanish, French, Italian, Portuguese or German", () => {
    const day = (text: string) => { const found = page.typedDay(text, NOW, NY); return found && new Date(found.day).toISOString().slice(0, 10); };
    expect(["Cena para 4 el sábado 23 de enero", "Dîner le 14 février", "Dîner le 1er mai", "Cena il 5 giugno", "Jantar no dia 10 de março", "Abendessen am 3. März"].map(day))
      .toEqual(["2027-01-23", "2027-02-14", "2027-05-01", "2027-06-05", "2027-03-10", "2027-03-03"]);
    expect(["Dinner for 2 mai tais", "Get 12 Mars bars", "Museum with 2 kids in Mai Chau", "4 septembers ago"].map(day)).toEqual([null, null, null, null]);
  });

  it("knows whether a request leaves a day to ask about", () => {
    const named = (text: string) => page.namesDay(text, NOW, NY);
    for (const text of ["Dinner on March 20", "Sunrise hike this Saturday", "Brunch on Valentine’s Day", "Thanksgiving dinner in Boston", "Renew my passport", "A haircut as soon as possible"]) expect([text, named(text)]).toEqual([text, true]);
    for (const text of ["Dinner at Lumen & Vine", "Hike Half Dome this summer", "Tromsø in February", "Some Friday in May", "Dinner around March 20", "Friday or Saturday", "The week of March 1", "Dinner any day but Sunday", "Lunch, just not on Friday"]) expect([text, named(text)]).toEqual([text, false]);
  });

  it("asks again when the day they typed has just passed, instead of planning for next year", () => {
    const gone = (text: string) => { const found = page.typedDay(text, NOW, NY); return found && [found.gone && new Date(found.gone).toISOString().slice(0, 10), page.namesDay(text, NOW, NY), page.startDay(text, NOW, NY)]; };
    for (const text of ["Dinner on December 20", "Dinner on 12/20", "Dinner on 20 December", "Cena el 20 de diciembre", "Dinner on December 20, 2026"]) expect([text, gone(text)]).toEqual([text, ["2026-12-20", false, "2027-01-01"]]);
    expect(gone("Dinner on March 5, 2026")).toEqual(["2026-03-05", false, "2027-01-01"]);
    for (const [text, day] of [["Dinner on December 20, 2027", "2027-12-20"], ["A wedding venue for November 14", "2027-11-14"], ["Dinner tonight", "2026-12-26"], ["Dinner on December 26", "2026-12-26"], ["Christmas dinner", "2027-12-25"]]) expect([text, gone(text)]).toEqual([text, [null, true, day]]);
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("A date that passed within the last month isn't one either");
  });

  it("doesn't ask someone who has said any day would do", () => {
    for (const text of ["Dinner at Lumen & Vine, any day", "Dinner, I'm flexible.", "Dinner whenever", "Dinner, flexible on dates", "Dinner any day works"]) expect([text, page.ANY_DAY.test(text)]).toEqual([text, true]);
    for (const text of ["Dinner any day next week", "Dinner any day but Sunday", "A flexible yoga class", "Whenever Hamilton is on"]) expect([text, page.ANY_DAY.test(text)]).toEqual([text, false]);
  });

  it("opens the calendar at the day, month or season they named, or a week from now", () => {
    const start = (text: string, now = NOW) => page.startDay(text, now, NY);
    expect([start("Dinner at Lumen & Vine"), start("Dinner around March 20"), start("Tromsø in February"), start("Hike Half Dome this summer"), start("A show next month")])
      .toEqual(["2027-01-01", "2027-03-20", "2027-02-01", "2027-06-01", "2027-01-01"]);
    expect([start("Skiing this winter"), start("Skiing this winter", new Date("2027-01-20T17:00:00Z")), start("Skating in December")]).toEqual(["2027-01-01", "2027-01-26", "2026-12-26"]); // it's winter already
  });

  it("lays out a month from the right weekday", () => {
    const days = page.monthDays(2027, 1); // February 2027 starts on a Monday
    expect(days.slice(0, 3)).toEqual([null, "2027-02-01", "2027-02-02"]);
    expect([days.length, days.at(-1)]).toEqual([29, "2027-02-28"]);
  });

  it("moves by month, stopping at the end of a shorter one", () => {
    expect(page.shiftMonth("2027-01-31", 1)).toBe("2027-02-28");
    expect(page.shiftMonth("2027-01-15", -1)).toBe("2026-12-15");
  });
});

describe("events already added to Google Calendar", () => {
  type Added = { title: string; start: number; href: string };
  const later = () => newPlan({ main_event: { ...dinner, start_local: "2027-03-27T19:30" }, days_ahead: null }, { start_local: "2027-02-25T10:00" });
  const entry = (plan: unknown, added?: Added[], stale: Added[] = []) => ({ plan, meta: { timezone: LA, added, stale } });
  const titles = (events: Added[]) => events.map((e) => e.title);
  const reminder = "7:00 AM: Book Lumen & Vine on Tock";
  const bigDay = "Dinner at Lumen & Vine (not booked yet)";

  it("doesn't call something to file \"not booked yet\"", () => {
    const errand = { category: "other", demand: null };
    expect(titles(page.calendarEvents(newPlan(errand), LA))).toEqual([reminder, "Dinner at Lumen & Vine"]);
    expect(titles(page.calendarEvents(newPlan({ ...errand, demand: { lasts: "weeks" } }), LA))).toEqual([reminder, bigDay]);
    expect(titles(page.calendarEvents(newPlan({ ...errand, category: "tickets" }), LA))).toEqual([reminder, bigDay]);
  });

  it("lists only the ones the person added that the new plan no longer offers", () => {
    const [added] = page.calendarEvents(newPlan(), LA);
    expect(added.title).toBe(reminder);
    expect(page.sortAdded(entry(newPlan(), [added]), later(), LA, NOW.getTime())).toEqual({ added: [], stale: [added] });
    expect(page.sortAdded(entry(newPlan(), []), later(), LA, NOW.getTime())).toEqual({ added: [], stale: [] });
  });

  it("keeps the ones that still match, and takes one back off the list when the plan returns to it", () => {
    const [book, day] = page.calendarEvents(newPlan(), LA);
    const sameDay = newPlan({}, { description: "Party of 6." });
    const changed = page.sortAdded(entry(newPlan(), [book, day]), sameDay, LA, NOW.getTime());
    expect([titles(changed.added), titles(changed.stale)]).toEqual([[bigDay], [reminder]]);
    const back = page.sortAdded(entry(sameDay, changed.added, changed.stale), newPlan(), LA, NOW.getTime());
    expect([titles(back.added).sort(), back.stale]).toEqual([[reminder, bigDay].sort(), []]);
  });

  it("leaves out events whose time has passed", () => {
    const events = page.calendarEvents(newPlan(), LA);
    const sorted = page.sortAdded(entry(newPlan(), events), later(), LA, new Date("2027-03-01T00:00:00Z").getTime());
    expect(titles(sorted.stale)).toEqual([bigDay]);
  });

  it("treats every event as possibly added when a saved plan has no record of it", () => {
    const saved = page.cleanEntry({ id: "1", plan: rawPlan(), meta: { prompt: "dinner", timezone: LA, generatedAt: 5, searched: true } }, NY);
    expect(saved.meta).toEqual({ prompt: "dinner", timezone: LA, generatedAt: 5, searched: true, changes: [], added: undefined, stale: [] });
    expect(titles(page.sortAdded(saved, later(), LA, NOW.getTime()).stale)).toEqual([reminder, bigDay]);
  });

  it("survives being saved and opened again", () => {
    const [added] = page.calendarEvents(newPlan(), LA);
    const saved = { id: "7", plan: newPlan({ party_size: 4 }), meta: { prompt: "dinner", timezone: LA, generatedAt: 5, searched: true, changes: ["6 people"], added: [added], stale: [added] } };
    expect(page.cleanEntry(JSON.parse(JSON.stringify(saved)), NY)).toEqual(saved);
    expect(page.cleanEntry({ meta: {} }, NY)).toBeNull();
  });
});

describe("the prompt", () => {
  it("looks for the easiest way before any booking", () => {
    const prompt = page.buildPrompt("REQUEST", NY, NOW, true);
    expect(prompt).toContain("set needs_booking to false, even where booking is possible");
    expect(prompt.indexOf("\nIf they can just turn up:")).toBeGreaterThan(-1);
    expect(prompt.indexOf("\nIf they can just turn up:")).toBeLessThan(prompt.indexOf("\nIf it needs booking"));
  });

  it("limits the searches, so the answer arrives before the research is cut off", () => {
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("You have six web searches in all.");
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("until is the last one the official seller has");
    const edit = { plan: newPlan(), madeAt: NOW.getTime(), earlier: [], change: { date: "", people: 4, note: "" } };
    expect(page.buildPrompt("REQUEST", NY, NOW, true, edit)).toContain("keep to three searches");
  });

  it("asks what they meant instead of making up a plan", () => {
    const prompt = page.buildPrompt("REQUEST", NY, NOW, true);
    expect(prompt).toContain('"unclear": string | null');
    expect(prompt).toContain("don't search and don't make up a plan");
  });

  it("asks for the town when it matters, and researches afresh once it has one", () => {
    expect(page.buildPrompt("REQUEST", NY, NOW, true)).toContain("set needs_town to true and don't guess one");
    expect([page.cleanPlan({ ...rawPlan(), needs_town: true }, "x").needs_town, page.cleanPlan(rawPlan(), "x").needs_town, page.cleanPlan({ ...rawPlan(), needs_town: "no" }, "x").needs_town]).toEqual([true, false, false]);
    const ask = (change: Record<string, unknown>) => page.buildPrompt("REQUEST", NY, NOW, true, { plan: newPlan(), madeAt: NOW.getTime(), earlier: [], change });
    expect(ask({ town: "Holly Springs" })).toContain("near Holly Springs");
    expect(ask({ town: "Holly Springs" })).toContain("six searches at most");
    expect(ask({ town: "Holly Springs" })).not.toContain("three searches");
    expect(ask({ town: "Holly Springs" })).toContain("Leave the rest as it is");
  });

  it("plans one activity at a time, and asks for the booking rule when no day was named", () => {
    const prompt = page.buildPrompt("REQUEST", NY, NOW, true);
    expect(prompt).toContain("plan only the first and put the rest in others");
    expect(prompt).toContain("There is no day yet, so don't name one in title, bottom_line or the steps.");
    for (const rule of ["days_ahead", "months_ahead", "monthly", "weekly", "once", "open_now", "unknown"]) expect(prompt).toContain(`  - "${rule}": `);
  });

  it("asks first for what the calendar needs, so it can be filled in while the rest is written", () => {
    const shape = page.buildPrompt("REQUEST", NY, NOW, true).split("\nPlan = {")[1], at = (field: string) => shape.indexOf(`\n  "${field}": `);
    const early = ["title", "bottom_line", "needs_booking", "category", "demand", "others", "dates", "key_step", "steps", "main_event", "sources"].map(at);
    expect(early[0]).toBeGreaterThan(-1);
    expect(early).toEqual([...early].sort((a, b) => a - b));
  });

  it("never uses one of the page's own example requests as its sample", () => {
    const prompt = page.buildPrompt("REQUEST", NY, NOW, true);
    const examples = [...html.matchAll(/class="example">([^<]+)</g)].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(0);
    for (const name of ["Carbone", "Half Dome", "Sunrise", "Troms", "Valentine"]) {
      expect(examples.join(" ")).toContain(name);
      expect(prompt).not.toContain(name);
    }
    expect(prompt).not.toMatch(/30 days/);
  });
});
