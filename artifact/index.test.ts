import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The page is a single HTML file, so these tests run its date and plan code straight out of it. */
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const logic = html.slice(
  html.indexOf("/* ---------- calendar helpers"),
  html.indexOf("/* ---------- state ----------"),
);
const page = new Function(
  `${logic}; return { calendarEvent, calendarEvents, resolveEvent, cleanPlan, cleanEntry, checkReleaseDay, checkChange, sortAdded, buildPrompt, planToText, whenText, keyMoment, nextUp, howSoon, venueTime, monthDays, shiftMonth, typedMoment, rating };`,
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

  it("goes by the evidence, not by a label, except in plans saved before evidence was asked for", () => {
    expect(rate({ lasts: "weeks" }, { difficulty: "very_competitive" }).label).toBe("Moderate");
    expect(rate(undefined, { difficulty: "competitive" })).toMatchObject({ level: 3, label: "Competitive" });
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

describe("what a plan leads with", () => {
  const at = (iso: string) => new Date(iso).getTime();
  const lead = (changes: Record<string, unknown> = {}, now = NOW.getTime()) => page.keyMoment(newPlan(changes), now);
  const doNow = { key_step: 1 };

  it("is the key step's time while that is ahead, then now, then over once the day has passed", () => {
    expect(lead()).toEqual({ kind: "time", at: new Date("2027-02-18T15:00:00Z"), zone: NY });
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
    expect(prompt.indexOf("If they can just turn up, find out")).toBeLessThan(prompt.indexOf("If it needs booking"));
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
