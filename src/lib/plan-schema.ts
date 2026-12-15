import { z } from "zod";

/**
 * The shape of a finished plan. Claude fills it in through the `submit_plan`
 * tool, the server validates it with this schema, and the UI renders it.
 */

export const CalendarEventSchema = z.object({
  title: z
    .string()
    .describe("Short, action-first title, e.g. 'Book Carbone on Resy (tables drop now)'"),
  start_local: z
    .string()
    .describe(
      "Start as local wall-clock time in `timezone`, format YYYY-MM-DDTHH:mm (24-hour). For a booking release, the exact release minute.",
    ),
  timezone: z
    .string()
    .describe(
      "IANA timezone the start time is expressed in, normally the venue's (e.g. America/New_York), because that is how release times are published.",
    ),
  duration_minutes: z.number().int().describe("Length in minutes; 15 for a booking reminder."),
  description: z
    .string()
    .describe("What to do at this moment and what to have ready. Plain text, 1-4 short sentences."),
  location: z.string().nullable().describe("Street address for the activity itself; null for reminders."),
  url: z
    .string()
    .nullable()
    .describe("The exact page to act on (the venue's booking page), taken from your research."),
  alarm_minutes_before: z
    .number()
    .int()
    .nullable()
    .describe("Minutes before start to alert. Use 10 for a booking release, 60-1440 for prep."),
});

export const StepSchema = z.object({
  title: z.string().describe("Imperative and specific: 'Set a reminder for the Jan 15 drop'"),
  detail: z.string().describe("1-3 sentences: exactly what to do and why."),
  timing: z
    .enum(["now", "scheduled", "day_of", "anytime"])
    .describe(
      "now = do today; scheduled = do at a specific future moment (give a reminder); day_of = on the day; anytime = before the day, no fixed time.",
    ),
  when_label: z
    .string()
    .describe("Human label for when: 'Today', 'Thu, Jan 15 · 10:00 AM ET', 'Night before'."),
  link_url: z.string().nullable().describe("Most direct link for this step, from your research."),
  link_label: z.string().nullable().describe("Button text for the link, e.g. 'Open Carbone on Resy'."),
  reminder: CalendarEventSchema.nullable().describe(
    "A calendar event for this step. Required when timing is 'scheduled'.",
  ),
});

export const PlanSchema = z.object({
  title: z.string().describe("The plan in a few words: 'Dinner at Carbone, Feb 14 for 4'"),
  summary: z
    .string()
    .describe(
      "2-3 sentences: the single most important thing to know and do. Lead with the timing rule.",
    ),
  category: z.enum(["dining", "tickets", "travel", "outdoors", "activity", "appointment", "other"]),
  difficulty: z
    .enum(["easy", "moderate", "competitive", "very_competitive"])
    .describe("How hard it is to secure."),
  difficulty_reason: z.string().describe("One short sentence on why."),
  key_facts: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .describe(
      "3-6 facts at a glance: booking platform, booking window, release time, cost/deposit, cancellation policy, dress code...",
    ),
  steps: z.array(StepSchema).describe("3-7 ordered steps that take the user from now to done."),
  main_event: CalendarEventSchema.nullable().describe(
    "The activity itself, when a date (and ideally a time) is known or recommended.",
  ),
  pro_tips: z.array(z.string()).describe("Up to 5 insider tips that raise the odds of success."),
  backup_options: z
    .array(z.object({ name: z.string(), detail: z.string(), url: z.string().nullable() }))
    .describe("Up to 3 fallbacks if the main plan doesn't work out."),
  assumptions: z
    .array(z.string())
    .describe("Anything you assumed (date, party size, city) or could not verify."),
  confidence: z
    .enum(["high", "medium", "low"])
    .describe("How well your sources support the timing details."),
  sources: z
    .array(z.object({ title: z.string(), url: z.string() }))
    .describe("The pages your key facts come from, most authoritative first."),
});

export type Plan = z.infer<typeof PlanSchema>;
export type PlanStep = z.infer<typeof StepSchema>;

/** JSON Schema for the tool definition, without the `$schema` marker. */
export function planJsonSchema(): Record<string, unknown> {
  const schema = { ...(z.toJSONSchema(PlanSchema) as Record<string, unknown>) };
  delete schema.$schema;
  return schema;
}

export const PlanRequestSchema = z.object({
  prompt: z.string().trim().min(3, "Tell me a bit more about the plan.").max(1500),
  timezone: z.string().max(64).optional(),
});

export type PlanRequest = z.infer<typeof PlanRequestSchema>;
