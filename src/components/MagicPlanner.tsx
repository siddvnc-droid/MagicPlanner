"use client";

import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import type { PlanMeta, PlannerEvent } from "@/lib/events";
import type { Plan } from "@/lib/plan-schema";
import {
  getServerSnapshot,
  getSnapshot,
  removePlan,
  savePlan,
  subscribe,
  type SavedPlan,
} from "@/lib/recent-plans";
import { AlertIcon, SparkleIcon } from "./icons";
import { PlanView } from "./PlanView";
import { ResearchFeed, type FeedItem } from "./ResearchFeed";

const EXAMPLES = [
  "Dinner at Carbone in NYC for 4 on Valentine's Day",
  "Hike Half Dome in Yosemite this summer",
  "Omakase at Sushi Nakazawa for 2 on our anniversary, March 20",
  "See the Northern Lights in Tromsø in February",
];

type State =
  | { phase: "idle"; draft: string }
  | {
      phase: "researching";
      prompt: string;
      items: FeedItem[];
      drafting: boolean;
      startedAt: number;
      elapsed: number;
    }
  | { phase: "done"; prompt: string; plan: Plan; meta: PlanMeta }
  | { phase: "error"; prompt: string; message: string };

type Action =
  | { type: "draft"; text: string }
  | { type: "start"; prompt: string; at: number }
  | { type: "event"; event: PlannerEvent }
  | { type: "tick"; at: number }
  | { type: "done"; plan: Plan; meta: PlanMeta }
  | { type: "fail"; message: string }
  | { type: "reset"; draft?: string };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "draft":
      return state.phase === "idle" ? { ...state, draft: action.text } : state;
    case "start":
      return {
        phase: "researching",
        prompt: action.prompt,
        items: [],
        drafting: false,
        startedAt: action.at,
        elapsed: 0,
      };
    case "tick":
      return state.phase === "researching"
        ? { ...state, elapsed: Math.floor((action.at - state.startedAt) / 1000) }
        : state;
    case "event":
      return state.phase === "researching" ? applyEvent(state, action.event) : state;
    case "done":
      return { phase: "done", prompt: action.meta.prompt, plan: action.plan, meta: action.meta };
    case "fail":
      return state.phase === "researching"
        ? { phase: "error", prompt: state.prompt, message: action.message }
        : state;
    case "reset":
      return { phase: "idle", draft: action.draft ?? "" };
  }
}

function applyEvent(state: Extract<State, { phase: "researching" }>, event: PlannerEvent): State {
  const items = state.items;
  switch (event.type) {
    case "status":
      // Don't repeat the same status line back to back.
      if (items.at(-1)?.kind === "status" && (items.at(-1) as { message: string }).message === event.message) {
        return state;
      }
      return { ...state, items: [...items, { kind: "status", id: `st-${items.length}`, message: event.message }] };
    case "search":
      return { ...state, items: [...items, { kind: "search", id: event.id, query: event.query }] };
    case "search_results":
      return {
        ...state,
        items: items.map((i) => (i.kind === "search" && i.id === event.id ? { ...i, results: event.results } : i)),
      };
    case "fetch":
      return { ...state, items: [...items, { kind: "fetch", id: event.id, url: event.url }] };
    case "fetch_result":
      return {
        ...state,
        items: items.map((i) =>
          i.kind === "fetch" && i.id === event.id ? { ...i, ok: event.ok, title: event.title } : i,
        ),
      };
    case "drafting":
      return { ...state, drafting: true };
    default:
      return state;
  }
}

async function readPlanStream(
  response: Response,
  onEvent: (event: PlannerEvent) => void,
): Promise<void> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as PlannerEvent);
    }
  }
}

export function MagicPlanner() {
  const [state, dispatch] = useReducer(reducer, { phase: "idle", draft: "" });
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recent = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // Elapsed-time counter while researching.
  const researching = state.phase === "researching";
  useEffect(() => {
    if (!researching) return;
    const timer = setInterval(() => dispatch({ type: "tick", at: Date.now() }), 1000);
    return () => clearInterval(timer);
  }, [researching]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function makePlan(prompt: string) {
    const text = prompt.trim();
    if (text.length < 3) {
      inputRef.current?.focus();
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    dispatch({ type: "start", prompt: text, at: Date.now() });
    window.scrollTo({ top: 0, behavior: "smooth" });

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let finished = false;
    try {
      const response = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, timezone }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `The planner returned an error (${response.status}).`);
      }
      await readPlanStream(response, (event) => {
        if (event.type === "plan") {
          finished = true;
          const saved: SavedPlan = { id: crypto.randomUUID(), plan: event.plan, meta: event.meta };
          savePlan(saved);
          dispatch({ type: "done", plan: event.plan, meta: event.meta });
        } else if (event.type === "error") {
          finished = true;
          dispatch({ type: "fail", message: event.message });
        } else {
          dispatch({ type: "event", event });
        }
      });
      if (!finished) throw new Error("The connection closed before the plan was ready. Please try again.");
    } catch (err) {
      if (controller.signal.aborted) return;
      dispatch({
        type: "fail",
        message: err instanceof Error ? err.message : "Something went wrong. Please try again.",
      });
    }
  }

  function cancel() {
    abortRef.current?.abort();
    dispatch({ type: "reset", draft: state.phase === "researching" ? state.prompt : "" });
  }

  function openSaved(saved: SavedPlan) {
    dispatch({ type: "done", plan: saved.plan, meta: saved.meta });
    window.scrollTo({ top: 0 });
  }

  return (
    <main className="shell">
      <nav className="brand">
        <button type="button" className="brand-mark" onClick={() => dispatch({ type: "reset" })}>
          <SparkleIcon width={18} height={18} /> Magic Planner
        </button>
      </nav>

      {state.phase === "idle" && (
        <>
          <section className="hero">
            <h1 className="hero-title">
              What do you want to <em>make happen</em>?
            </h1>
            <p className="hero-sub">
              Name the dinner, the tickets, the permit, the trip. I&apos;ll research when booking
              opens, where to book and what to have ready, then hand you a step-by-step plan with
              calendar reminders.
            </p>
          </section>

          <form
            className="card composer"
            onSubmit={(e) => {
              e.preventDefault();
              makePlan(state.draft);
            }}
          >
            <label htmlFor="plan-input" className="sr-only">
              What do you want to plan?
            </label>
            <textarea
              id="plan-input"
              ref={inputRef}
              value={state.draft}
              onChange={(e) => dispatch({ type: "draft", text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  makePlan(state.draft);
                }
              }}
              placeholder="e.g. Dinner at Carbone in NYC for 4 on Valentine's Day"
              rows={3}
              maxLength={1500}
              autoFocus
            />
            <div className="composer-foot">
              <span className="muted small">Include the date and party size if you know them.</span>
              <button type="submit" className="btn btn-primary btn-lg" disabled={state.draft.trim().length < 3}>
                <SparkleIcon /> Make it happen
              </button>
            </div>
          </form>

          <section className="examples" aria-label="Examples">
            <span className="muted small">Try:</span>
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="example"
                onClick={() => {
                  dispatch({ type: "draft", text: example });
                  makePlan(example);
                }}
              >
                {example}
              </button>
            ))}
          </section>

          {recent.length > 0 && (
            <section className="recent">
              <h2 className="section-title">Your recent plans</h2>
              <ul className="recent-list">
                {recent.map((saved) => (
                  <li key={saved.id} className="recent-item">
                    <button type="button" className="recent-open" onClick={() => openSaved(saved)}>
                      <span className="recent-title">{saved.plan.title}</span>
                      <span className="muted small">
                        {new Date(saved.meta.generatedAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })}
                        {saved.meta.demo ? " · demo" : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="recent-remove"
                      onClick={() => removePlan(saved.id)}
                      aria-label={`Remove ${saved.plan.title}`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {state.phase === "researching" && (
        <ResearchFeed
          prompt={state.prompt}
          items={state.items}
          drafting={state.drafting}
          elapsed={state.elapsed}
          onCancel={cancel}
        />
      )}

      {state.phase === "error" && (
        <section className="card error-card" role="alert">
          <h2 className="card-title">
            <AlertIcon /> That didn&apos;t work
          </h2>
          <p>{state.message}</p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={() => makePlan(state.prompt)}>
              Try again
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => dispatch({ type: "reset", draft: state.prompt })}
            >
              Edit request
            </button>
          </div>
        </section>
      )}

      {state.phase === "done" && (
        <PlanView
          plan={state.plan}
          meta={state.meta}
          onBack={() => dispatch({ type: "reset" })}
        />
      )}
    </main>
  );
}
