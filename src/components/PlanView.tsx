"use client";

import { useState } from "react";
import {
  formatInZone,
  resolveEvent,
  safeHttpUrl,
  type CalendarEvent,
  type ResolvedEvent,
} from "@/lib/calendar";
import type { PlanMeta } from "@/lib/events";
import type { Plan, PlanStep } from "@/lib/plan-schema";
import { planToText } from "@/lib/plan-text";
import { useNow } from "@/lib/use-now";
import { CalendarActions, downloadIcs } from "./CalendarActions";
import {
  AlertIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  PinIcon,
  SparkleIcon,
} from "./icons";

const DIFFICULTY: Record<Plan["difficulty"], { label: string; tone: string }> = {
  easy: { label: "Easy to get", tone: "green" },
  moderate: { label: "Moderate", tone: "gold" },
  competitive: { label: "Competitive", tone: "orange" },
  very_competitive: { label: "Very competitive", tone: "red" },
};

const CATEGORY: Record<Plan["category"], string> = {
  dining: "Dining",
  tickets: "Tickets",
  travel: "Travel",
  outdoors: "Outdoors",
  activity: "Activity",
  appointment: "Appointment",
  other: "Plan",
};

const TIMING: Record<PlanStep["timing"], { label: string; tone: string }> = {
  now: { label: "Do now", tone: "violet" },
  scheduled: { label: "Scheduled", tone: "gold" },
  day_of: { label: "Day of", tone: "green" },
  anytime: { label: "Before the day", tone: "gray" },
};

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Event time in the venue's zone, plus the user's own time when it differs. */
function EventTime({ resolved, userTimeZone }: { resolved: ResolvedEvent; userTimeZone: string }) {
  const venue = formatInZone(resolved.start, resolved.event.timezone);
  const local = formatInZone(resolved.start, userTimeZone);
  return (
    <span className="event-time">
      <ClockIcon width={14} height={14} />
      <strong>{venue}</strong>
      {local !== venue && <span className="muted">({local} for you)</span>}
    </span>
  );
}

function Reminder({
  event,
  userTimeZone,
  now,
}: {
  event: CalendarEvent;
  userTimeZone: string;
  now: number;
}) {
  const resolved = resolveEvent(event);
  if (!resolved) return null;
  const past = resolved.start.getTime() < now;
  return (
    <div className="reminder">
      <EventTime resolved={resolved} userTimeZone={userTimeZone} />
      {past ? (
        <p className="notice notice-warn">
          <AlertIcon width={14} height={14} /> This time has already passed, so act on it now.
        </p>
      ) : (
        <div className="actions">
          <CalendarActions resolved={resolved} />
        </div>
      )}
    </div>
  );
}

export function PlanView({
  plan,
  meta,
  onBack,
}: {
  plan: Plan;
  meta: PlanMeta;
  onBack: () => void;
}) {
  const now = useNow();
  const [copied, setCopied] = useState(false);
  const difficulty = DIFFICULTY[plan.difficulty];

  const allEvents = [...plan.steps.map((s) => s.reminder), plan.main_event]
    .filter((e): e is CalendarEvent => e !== null)
    .map(resolveEvent)
    .filter((e): e is ResolvedEvent => e !== null && e.start.getTime() >= now);

  const mainEvent = plan.main_event ? resolveEvent(plan.main_event) : null;
  const sources = plan.sources.filter((s) => safeHttpUrl(s.url));

  async function copyPlan() {
    try {
      await navigator.clipboard.writeText(planToText(plan));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked; nothing useful to do
    }
  }

  return (
    <article className="plan">
      <button type="button" className="btn btn-text back" onClick={onBack}>
        <ArrowLeftIcon /> Plan something else
      </button>

      {meta.demo && (
        <p className="notice notice-demo">
          <SparkleIcon width={14} height={14} /> Demo mode: this sample plan is for a fictional
          restaurant. Add an Anthropic API key to research real plans.
        </p>
      )}

      <header className="card plan-hero">
        <div className="tags">
          <span className="tag">{CATEGORY[plan.category]}</span>
          <span className={`tag tone-${difficulty.tone}`} title={plan.difficulty_reason}>
            {difficulty.label}
          </span>
        </div>
        <h1 className="plan-title">{plan.title}</h1>
        <p className="plan-summary">{plan.summary}</p>
        <p className="muted small">{plan.difficulty_reason}</p>
        <div className="actions">
          {allEvents.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => downloadIcs(allEvents, plan.title)}
            >
              <CalendarIcon /> Add all {allEvents.length} to calendar (.ics)
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={copyPlan}>
            {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy plan"}
          </button>
        </div>
      </header>

      {plan.key_facts.length > 0 && (
        <section className="facts" aria-label="Key facts">
          {plan.key_facts.map((fact) => (
            <div key={fact.label} className="fact">
              <span className="fact-label">{fact.label}</span>
              <span className="fact-value">{fact.value}</span>
            </div>
          ))}
        </section>
      )}

      <section>
        <h2 className="section-title">Your game plan</h2>
        <ol className="steps">
          {plan.steps.map((step, i) => {
            const timing = TIMING[step.timing];
            const link = safeHttpUrl(step.link_url);
            return (
              <li key={i} className="step">
                <span className={`step-num tone-${timing.tone}`}>{i + 1}</span>
                <div className="card step-card">
                  <div className="step-when">
                    <span className={`tag tone-${timing.tone}`}>{timing.label}</span>
                    <span className="muted small">{step.when_label}</span>
                  </div>
                  <h3 className="step-title">{step.title}</h3>
                  <p className="step-detail">{step.detail}</p>
                  {link && (
                    <div className="actions">
                      <a
                        className="btn btn-link"
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {step.link_label || hostname(link)} <ArrowUpRightIcon />
                      </a>
                    </div>
                  )}
                  {step.reminder && (
                    <Reminder event={step.reminder} userTimeZone={meta.timezone} now={now} />
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {plan.main_event && mainEvent && (
        <section className="card big-day">
          <p className="eyebrow">The big day</p>
          <h2 className="big-day-title">{plan.main_event.title}</h2>
          <EventTime resolved={mainEvent} userTimeZone={meta.timezone} />
          {plan.main_event.location && (
            <p className="muted small location">
              <PinIcon width={14} height={14} /> {plan.main_event.location}
            </p>
          )}
          {mainEvent.start.getTime() >= now && (
            <div className="actions">
              <CalendarActions resolved={mainEvent} />
            </div>
          )}
        </section>
      )}

      {(plan.pro_tips.length > 0 || plan.backup_options.length > 0) && (
        <div className="two-col">
          {plan.pro_tips.length > 0 && (
            <section className="card">
              <h2 className="card-title">Pro tips</h2>
              <ul className="list">
                {plan.pro_tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </section>
          )}
          {plan.backup_options.length > 0 && (
            <section className="card">
              <h2 className="card-title">If it doesn&apos;t work out</h2>
              <ul className="list backups">
                {plan.backup_options.map((option, i) => {
                  const url = safeHttpUrl(option.url);
                  return (
                    <li key={i}>
                      <strong>
                        {url ? (
                          <a href={url} target="_blank" rel="noopener noreferrer">
                            {option.name}
                          </a>
                        ) : (
                          option.name
                        )}
                      </strong>
                      <span className="muted"> {option.detail}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      <section className="card fine-print">
        {plan.assumptions.length > 0 && (
          <>
            <h2 className="card-title">What I assumed</h2>
            <ul className="list">
              {plan.assumptions.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </>
        )}
        {sources.length > 0 && (
          <>
            <h2 className="card-title">
              Sources <span className={`tag tone-${plan.confidence === "high" ? "green" : plan.confidence === "medium" ? "gold" : "red"}`}>{plan.confidence} confidence</span>
            </h2>
            <ul className="sources">
              {sources.map((s, i) => (
                <li key={i}>
                  <a href={safeHttpUrl(s.url)!} target="_blank" rel="noopener noreferrer">
                    <span className="source-host">{hostname(s.url)}</span>
                    <span className="source-title">{s.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="muted small">
          Planned {new Date(meta.generatedAt).toLocaleString()} for “{meta.prompt}”. Booking
          rules change, so give the official page a quick look before the big moment.
        </p>
      </section>
    </article>
  );
}
