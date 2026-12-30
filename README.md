# ✦ Magic Planner

Tell it what you want to make happen: a dinner at a hard-to-book restaurant, concert tickets, a park permit, a trip. Magic Planner researches exactly what it takes and gives you back a plan:

- **The answer first.** One sentence, such as "Tables open Jan 15 at 10:00 AM ET and are gone within a minute", and the one move that secures it. Steps, booking rules, tips and sources open with a tap.
- **Exact dates.** It works out when booking opens for *your* date, in the venue's timezone, and shows it in yours.
- **Step-by-step actions.** Each step has a direct link (the venue's booking page, not a homepage).
- **Calendar reminders.** "Add to Google Calendar" on every timed step, `.ics` downloads for Apple Calendar and Outlook, and one button to add them all.
- **Pro tips, backups, sources.** Waitlists, walk-in tricks, fallback options and the pages it relied on, with a confidence level.

## How it works

```
Browser ──POST /api/plan──▶ Next.js route ──stream──▶ Claude (Opus 5.5)
   ▲                             │                   ├─ web_search  (server tool)
   └──── NDJSON progress ◀───────┘                   ├─ web_fetch   (server tool)
         + finished plan                             └─ submit_plan (structured plan, validated with zod)
```

1. The route sends your request, today's date and your timezone to Claude with the web search and web fetch tools (`src/lib/planner.ts`, prompt in `src/lib/prompt.ts`).
2. Claude searches and reads official pages. Each search and page read is streamed to the browser as it happens, so you can watch the research.
3. Claude delivers the plan through a `submit_plan` tool whose schema lives in `src/lib/plan-schema.ts`. The server validates it and asks Claude to fix it if needed.
4. Times arrive as "local time + IANA timezone" (how venues publish them). All conversion to exact instants, Google Calendar links and `.ics` files happens in code (`src/lib/calendar.ts`), not in the model.

Recent plans are kept in the browser's localStorage.

## Run it locally

```bash
npm install
cp .env.example .env.local   # then set ANTHROPIC_API_KEY
npm run dev
```

Open http://localhost:3000.

**No key yet?** Set `MAGIC_PLANNER_DEMO=1` in `.env.local` to click through the whole experience with a scripted sample plan for a fictional restaurant.

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | | Your key from the Claude Console. Locally, `ant auth login` works instead. |
| `MAGIC_PLANNER_DEMO` | off | `1` = scripted demo, no API calls. |
| `MAGIC_PLANNER_MODEL` | `claude-opus-5-5` | |
| `MAGIC_PLANNER_EFFORT` | `high` | `low`, `medium`, `high`, `xhigh` or `max`. Lower is faster and cheaper, with less thorough research. |

Web search must be enabled for your organization in the Claude Console.

## Tests

```bash
npm test          # calendar math (DST, half-hour zones, .ics folding), planner integration, artifact dates and links
npm run typecheck
npm run lint
```

The planner tests run the real planner against a local mock of the Anthropic streaming API (`src/test/mock-anthropic.ts`). They cover the research narration, resuming a paused server-tool turn (with its container), rejecting and retrying an invalid plan, the nudge when the model forgets to submit, refusals, and API errors.

`artifact/index.test.ts` runs the date, calendar, date-picking, plan-checking, demand-rating and plan-changing code straight out of the artifact's HTML.

## Try it without an API key: the Claude artifact

`artifact/index.html` is a single-page version of Magic Planner that runs as a Claude artifact. It calls Claude through the artifact's `sample` capability, with web search on, so each plan runs on the viewer's own claude.ai account. It needs no API key, no server and no hosting.

Everything is in that one file. A dial drawn on canvas shows the time now, turns to a date as you type it, and stops on the moment a plan is about. While Claude searches, its rings hold still and a light runs along the edge. The light is painted once and only turned by CSS, so a long wait costs a phone next to nothing. The rings fade out while someone picks days, so nothing moves behind the calendar. The font is Mona Sans, from Google Fonts, and the icons are from Phosphor (MIT). The colours are variables at the top of the `<style>` block, apart from the light and shading on the dial, which are set in `paintGlow()` and `paintBeds()`. People who turn on reduced motion get no animation.

Current work happens here, so the artifact is ahead of the app:

- It plans one activity at a time. If a request names several, the first gets a plan and the rest are listed to plan next.
- When no exact day was named, a calendar opens as soon as the search starts, so people pick up to three days, favorite first, while Claude works. Requests that do name a day (`namesDay()`) go straight to a quiet waiting screen.
- Nobody has to pick a day. "I'm flexible" on the calendar, or a request that ends in "any day" (`ANY_DAY`), gets a plan built around the next good moment to book: what's open now, and when the next days open if that comes to nothing (`anyDay()`). It's worked out each time the plan is opened, so once one release has gone by, it's about the next. "Pick dates" on the plan brings the calendar back.
- Claude's answer opens with how booking works. The page reads those fields while the rest is still being written (`soFar()`, `learnDays()`), marks which days can be booked, and shows when booking opens for each day already picked. If it only happens on a few dates, the calendar becomes a list. A day that turns out to be unavailable comes off, and the page says so.
- Claude reports the booking rule (`dates.opens`), and the page works out each day's booking moment, reminder and fallback (`withPicks()`), so picking needs no second call to Claude.
- A new plan may take six web searches and a change three, spent in a set order, because a run that searches for about five minutes is cut off before the answer is written. The page has no way to enforce that, so the limit is part of the instructions (`buildPrompt()`, `changeRequest()`).
- An answer that's cut off, or a connection that fails, after everything that matters has arrived is still used (`rescue()`), so a whole search isn't repeated.
- If a second choice opens before the first, it's offered as a safety net, but only when it could still be cancelled for free by the time the first one opens.
- "Change plan" opens a calendar and a people counter, then reworks the open plan for a new date, number of people or anything else typed, building on the research already done. The old version stays until the new one is ready, and Undo brings it back.
- After a change, the plan lists any old events the person added to Google Calendar, because the page can't update those itself.
- Each plan names the source of its key time, and says so when sources disagree.
- Demand is rated from evidence, not reputation. Claude reports how long a booking lasts once it opens, or a lottery's odds, and where it read that. The page turns that into the rating (`rating()`), and shows "Not clear" when there are no recent reports.
- It looks for the easiest way first, and plans a booking only when turning up probably wouldn't work, or when you ask for one. Otherwise the plan leads with the best time to go and the places nearby, with directions, then recommendations and tips. If a spot can be reserved, that's an "Option to book" with the cost and when it's worth it.
- The page counts back to the release date itself. If Claude's date is off, the reminder goes on the earlier day and the plan says why.
- A reminder where the minute matters starts 10 minutes early, because a Google Calendar link can't carry an alert.
- The event itself is added as "not booked yet".
- Reminders go to Google Calendar only. Saving .ics files didn't work from the artifact.

It does less than the app in other ways:

- It can search the web but can't open specific pages, so it has less to go on for exact release times.
- The progress view shows only two phases, searching and then writing, rather than each search and page read.
- Plans count toward the viewer's Claude usage, and Claude asks for permission on the first run.

## Deploying

It's a standard Next.js app, so Vercel works out of the box. Set `ANTHROPIC_API_KEY` in the project's environment variables. A plan usually takes 1–3 minutes of research, and the route sets `maxDuration = 300`, so use a plan whose function timeout allows that.

Before sharing a public URL, note that every plan costs API credits (model tokens plus web searches) and there is no login or rate limit yet. Put it behind auth or add a limit first.

## Ideas for next steps

- Accounts and saved plans across devices; shareable plan links.
- Push or SMS reminders, in addition to calendar events.
- Watch for cancellations and notify, for venues with public availability.
- Follow-up chat to refine a plan ("make it a Saturday", "party of 6").
