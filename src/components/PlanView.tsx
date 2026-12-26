"use client";

import { useRef, useState, type ReactNode, type Ref } from "react";
import {
  formatInZone,
  resolveEvent,
  safeHttpUrl,
  type CalendarEvent,
  type ResolvedEvent,
} from "@/lib/calendar";
import type { PlanMeta } from "@/lib/events";
import { keyStepIndex } from "@/lib/key-step";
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
  ChevronIcon,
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

const CONFIDENCE: Record<Plan["confidence"], string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

const TIMING: Record<PlanStep["timing"], { label: string; tone: string }> = {
  now: { label: "Do now", tone: "violet" },
  scheduled: { label: "Scheduled", tone: "gold" },
  day_of: { label: "Day of", tone: "green" },
  anytime: { label: "Before the day", tone: "gray" },
};

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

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

function StepLink({ step }: { step: PlanStep }) {
  const link = safeHttpUrl(step.link_url);
  if (!link) return null;
  return (
    <a className="btn btn-link" href={link} target="_blank" rel="noopener noreferrer">
      {step.link_label || hostname(link)} <ArrowUpRightIcon />
    </a>
  );
}

/** When the step happens, with its link and calendar buttons on one line. */
function StepActions({
  step,
  userTimeZone,
  now,
}: {
  step: PlanStep;
  userTimeZone: string;
  now: number;
}) {
  const resolved = step.reminder ? resolveEvent(step.reminder) : null;
  const past = resolved !== null && resolved.start.getTime() < now;
  return (
    <>
      {resolved && <EventTime resolved={resolved} userTimeZone={userTimeZone} />}
      {past && (
        <p className="notice notice-warn">
          <AlertIcon width={14} height={14} /> This time has already passed, so act on it now.
        </p>
      )}
      {(resolved || safeHttpUrl(step.link_url)) && (
        <div className="actions">
          {resolved && !past ? (
            <CalendarActions resolved={resolved}>
              <StepLink step={step} />
            </CalendarActions>
          ) : (
            <StepLink step={step} />
          )}
        </div>
      )}
    </>
  );
}

/** One expandable row: a line you can scan, with the details behind a tap. */
function Row({
  title,
  note,
  lead,
  ref,
  children,
}: {
  title: string;
  note?: ReactNode;
  lead?: ReactNode;
  ref?: Ref<HTMLDetailsElement>;
  children: ReactNode;
}) {
  return (
    <details className="row" ref={ref}>
      <summary>
        {lead}
        <span className="row-text">
          <span className="row-title">{title}</span>
          {note && <span className="row-note">{note}</span>}
        </span>
        <ChevronIcon className="chevron" />
      </summary>
      <div className="row-body">{children}</div>
    </details>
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
  const checksRef = useRef<HTMLDetailsElement>(null);
  const difficulty = DIFFICULTY[plan.difficulty];
  const keyStep: PlanStep | undefined = plan.steps[keyStepIndex(plan)];

  const allEvents = [...plan.steps.map((s) => s.reminder), plan.main_event]
    .filter((e): e is CalendarEvent => e !== null)
    .map(resolveEvent)
    .filter((e): e is ResolvedEvent => e !== null && e.start.getTime() >= now);

  const mainEvent = plan.main_event ? resolveEvent(plan.main_event) : null;
  const sources = plan.sources.filter((s) => safeHttpUrl(s.url));
  const extras = [
    plan.pro_tips.length > 0 && count(plan.pro_tips.length, "tip"),
    plan.backup_options.length > 0 && count(plan.backup_options.length, "backup"),
  ].filter(Boolean);

  async function copyPlan() {
    try {
      await navigator.clipboard.writeText(planToText(plan));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked; nothing useful to do
    }
  }

  function openChecks() {
    if (!checksRef.current) return;
    checksRef.current.open = true;
    checksRef.current.scrollIntoView({ block: "center" });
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
        <span className={`tag tone-${difficulty.tone}`}>{difficulty.label}</span>
        <h1 className="plan-title">{plan.title}</h1>
        <p className="bottom-line">{plan.bottom_line || plan.summary}</p>
        {keyStep && (
          <div className="key-move">
            <p className="eyebrow">Your key move</p>
            <h2 className="key-title">{keyStep.title}</h2>
            {!keyStep.reminder && <p className="muted key-when">{keyStep.when_label}</p>}
            <StepActions step={keyStep} userTimeZone={meta.timezone} now={now} />
          </div>
        )}
        {plan.confidence !== "high" && (
          <p className="notice notice-warn">
            <AlertIcon width={14} height={14} />
            <span>
              Some of this couldn&apos;t be fully confirmed.{" "}
              <button type="button" className="inline-link" onClick={openChecks}>
                See what to double-check
              </button>
            </span>
          </p>
        )}
      </header>

      <section>
        <h2 className="section-title">Your steps</h2>
        <ol className="card rows steps-list">
          {plan.steps.map((step, i) => {
            const timing = TIMING[step.timing];
            return (
              <li key={i}>
                <Row
                  title={step.title}
                  note={step.when_label || timing.label}
                  lead={<span className={`step-num tone-${timing.tone}`}>{i + 1}</span>}
                >
                  <p>{step.detail}</p>
                  <StepActions step={step} userTimeZone={meta.timezone} now={now} />
                </Row>
              </li>
            );
          })}
        </ol>
      </section>

      <section>
        <h2 className="section-title">More details</h2>
        <div className="card rows">
          {mainEvent && (
            <Row
              title="Put the big day on your calendar"
              note={formatInZone(mainEvent.start, mainEvent.event.timezone)}
            >
              <p>{mainEvent.event.title}</p>
              <EventTime resolved={mainEvent} userTimeZone={meta.timezone} />
              {mainEvent.event.location && (
                <p className="muted location">
                  <PinIcon width={14} height={14} /> {mainEvent.event.location}
                </p>
              )}
              {mainEvent.start.getTime() >= now && (
                <div className="actions">
                  <CalendarActions resolved={mainEvent} />
                </div>
              )}
            </Row>
          )}
          <Row
            title="How booking works"
            note={plan.key_facts
              .slice(0, 3)
              .map((fact) => fact.label)
              .join(", ")}
          >
            {plan.bottom_line && <p>{plan.summary}</p>}
            <p className="muted">{plan.difficulty_reason}</p>
            <dl className="facts">
              {plan.key_facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          </Row>
          {extras.length > 0 && (
            <Row title="Tips and backups" note={extras.join(", ")}>
              {plan.pro_tips.length > 0 && (
                <ul className="list">
                  {plan.pro_tips.map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              )}
              {plan.backup_options.length > 0 && (
                <>
                  <h3 className="row-heading">If it doesn&apos;t work out</h3>
                  <ul className="list">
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
                          </strong>{" "}
                          {option.detail}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </Row>
          )}
          <Row
            ref={checksRef}
            title="What I assumed, and sources"
            note={`${CONFIDENCE[plan.confidence]} confidence, ${count(sources.length, "source")}`}
          >
            {plan.assumptions.length > 0 && (
              <ul className="list">
                {plan.assumptions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
            {sources.length > 0 && (
              <>
                <h3 className="row-heading">Sources</h3>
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
              Planned {new Date(meta.generatedAt).toLocaleString()} for “{meta.prompt}”.
            </p>
          </Row>
        </div>
      </section>

      <footer className="plan-foot">
        <div className="actions">
          {allEvents.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => downloadIcs(allEvents, plan.title)}
            >
              <CalendarIcon /> Save all {allEvents.length} reminders (.ics)
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={copyPlan}>
            {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copied" : "Copy plan"}
          </button>
        </div>
        <p className="muted small">
          Booking rules change, so check the official page before the big moment.
        </p>
      </footer>
    </article>
  );
}
