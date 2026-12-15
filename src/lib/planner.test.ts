import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  block,
  jsonDeltas,
  messageEnd,
  messageStart,
  startMockAnthropic,
} from "../test/mock-anthropic";
import { demoPlan } from "./demo";
import type { PlannerEvent } from "./events";
import { PlannerError, describeError, runPlanner } from "./planner";

const request = { prompt: "Dinner at Carbone for 4 on Feb 14", timezone: "America/Los_Angeles" };

/** A research turn that searches, reads a page, then pauses (server loop cap). */
function researchTurnThatPauses() {
  return [
    messageStart(),
    ...block(0, { type: "thinking", thinking: "", signature: "" }, [
      { type: "signature_delta", signature: "sig-abc" },
    ]),
    ...block(
      1,
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} },
      jsonDeltas({ query: "Carbone NYC reservations release time" }, 12),
    ),
    ...block(2, {
      type: "web_search_tool_result",
      tool_use_id: "srvtoolu_1",
      content: [
        {
          type: "web_search_result",
          title: "Carbone - Resy",
          url: "https://resy.com/cities/new-york-ny/venues/carbone",
          encrypted_content: "enc1",
          page_age: null,
        },
        {
          type: "web_search_result",
          title: "How to book Carbone",
          url: "https://www.example.com/carbone-guide",
          encrypted_content: "enc2",
          page_age: "2 months ago",
        },
      ],
    }),
    ...block(
      3,
      { type: "server_tool_use", id: "srvtoolu_2", name: "web_fetch", input: {} },
      jsonDeltas({ url: "https://resy.com/cities/new-york-ny/venues/carbone" }),
    ),
    ...block(4, {
      type: "web_fetch_tool_result",
      tool_use_id: "srvtoolu_2",
      content: {
        type: "web_fetch_result",
        url: "https://resy.com/cities/new-york-ny/venues/carbone",
        retrieved_at: "2026-12-15T21:00:00Z",
        content: {
          type: "document",
          title: "Carbone | Resy",
          citations: null,
          source: { type: "text", media_type: "text/plain", data: "Reservations open 30 days in advance at 10 AM." },
        },
      },
    }),
    ...messageEnd("pause_turn", { id: "container_abc", expires_at: "2026-12-15T22:00:00Z", skills: [] }),
  ];
}

function submitTurn(plan: unknown) {
  return [
    messageStart(),
    ...block(0, { type: "text", text: "" }, [{ type: "text_delta", text: "Here's your plan." }]),
    ...block(1, { type: "tool_use", id: "toolu_plan", name: "submit_plan", input: {} }, jsonDeltas(plan)),
    ...messageEnd("tool_use"),
  ];
}

function textOnlyTurn(text: string, stopReason = "end_turn") {
  return [
    messageStart(),
    ...block(0, { type: "text", text: "" }, [{ type: "text_delta", text }]),
    ...messageEnd(stopReason),
  ];
}

async function collect(fn: (emit: (e: PlannerEvent) => void) => Promise<void>) {
  const events: PlannerEvent[] = [];
  let error: unknown;
  try {
    await fn((e) => events.push(e));
  } catch (err) {
    error = err;
  }
  return { events, error };
}

// One mock server for the file: the planner's SDK client is created once and keeps its base URL.
let mock: Awaited<ReturnType<typeof startMockAnthropic>>;

beforeAll(async () => {
  mock = await startMockAnthropic();
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_BASE_URL = mock.url;
});

afterAll(() => mock.close());

async function withMock(responses: NonNullable<Parameters<typeof startMockAnthropic>[0]>) {
  mock.reset(responses);
  return mock;
}

describe("runPlanner", () => {
  it("researches, resumes a paused turn, retries an invalid plan, and delivers the plan", async () => {
    const plan = demoPlan();
    const invalidPlan: Record<string, unknown> = { ...plan };
    delete invalidPlan.steps;
    const m = await withMock([researchTurnThatPauses(), submitTurn(invalidPlan), submitTurn(plan)]);

    const { events, error } = await collect((emit) =>
      runPlanner(request, emit, new AbortController().signal),
    );
    expect(error).toBeUndefined();

    // Narration the UI shows while researching.
    expect(events).toContainEqual({
      type: "search",
      id: "srvtoolu_1",
      query: "Carbone NYC reservations release time",
    });
    expect(events).toContainEqual({
      type: "search_results",
      id: "srvtoolu_1",
      results: [
        { title: "Carbone - Resy", url: "https://resy.com/cities/new-york-ny/venues/carbone" },
        { title: "How to book Carbone", url: "https://www.example.com/carbone-guide" },
      ],
    });
    expect(events).toContainEqual({
      type: "fetch",
      id: "srvtoolu_2",
      url: "https://resy.com/cities/new-york-ny/venues/carbone",
    });
    expect(events).toContainEqual({ type: "fetch_result", id: "srvtoolu_2", ok: true, title: "Carbone | Resy" });
    expect(events.filter((e) => e.type === "drafting")).toHaveLength(2);
    const last = events.at(-1);
    expect(last?.type).toBe("plan");
    if (last?.type === "plan") {
      expect(last.plan).toEqual(plan);
      expect(last.meta).toMatchObject({ demo: false, prompt: request.prompt, timezone: request.timezone });
    }

    // Request 1: the shape of what we send.
    expect(m.requests).toHaveLength(3);
    const first = m.requests[0];
    expect(first.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(first.body).toMatchObject({
      model: "claude-opus-5-5",
      stream: true,
      fallbacks: "default",
      output_config: { effort: "high" },
      cache_control: { type: "ephemeral" },
    });
    expect(first.body).not.toHaveProperty("container");
    expect(first.body.tools.map((t) => t.name)).toEqual(["web_search", "web_fetch", "submit_plan"]);
    expect(first.body.tools[2]).toMatchObject({ eager_input_streaming: true, input_schema: { type: "object" } });
    const userText = (first.body.messages[0] as { content: string }).content;
    expect(userText).toContain(request.prompt);
    expect(userText).toContain("America/Los_Angeles");

    // Request 2: the paused turn goes back unchanged, with the container.
    const second = m.requests[1];
    expect(second.body.container).toBe("container_abc");
    expect(second.body.messages).toHaveLength(2);
    const resumed = second.body.messages[1] as { role: string; content: Array<Record<string, unknown>> };
    expect(resumed.role).toBe("assistant");
    expect(resumed.content.map((b) => b.type)).toEqual([
      "thinking",
      "server_tool_use",
      "web_search_tool_result",
      "server_tool_use",
      "web_fetch_tool_result",
    ]);
    expect(resumed.content[0]).toMatchObject({ signature: "sig-abc" });
    expect(resumed.content[1]).toMatchObject({ input: { query: "Carbone NYC reservations release time" } });

    // Request 3: the invalid plan is answered with an error tool_result naming the problem.
    const third = m.requests[2];
    expect(third.body.container).toBe("container_abc");
    const feedback = third.body.messages.at(-1) as { role: string; content: Array<Record<string, unknown>> };
    expect(feedback.role).toBe("user");
    expect(feedback.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_plan", is_error: true });
    expect(String(feedback.content[0].content)).toContain("steps");
  });

  it("asks for the plan when the model ends its turn without submitting", async () => {
    const m = await withMock([textOnlyTurn("I found everything."), submitTurn(demoPlan())]);
    const { events, error } = await collect((emit) =>
      runPlanner(request, emit, new AbortController().signal),
    );
    expect(error).toBeUndefined();
    expect(events.at(-1)?.type).toBe("plan");
    const nudge = m.requests[1].body.messages.at(-1) as { role: string; content: string };
    expect(nudge.role).toBe("user");
    expect(nudge.content).toContain("submit_plan");
  });

  it("gives up with a clear message after repeated invalid plans", async () => {
    await withMock([submitTurn({ title: "x" }), submitTurn({ title: "x" }), submitTurn({ title: "x" })]);
    const { events, error } = await collect((emit) =>
      runPlanner(request, emit, new AbortController().signal),
    );
    expect(error).toBeInstanceOf(PlannerError);
    expect(events.some((e) => e.type === "plan")).toBe(false);
  });

  it("reports a refusal", async () => {
    await withMock([textOnlyTurn("", "refusal")]);
    const { error } = await collect((emit) => runPlanner(request, emit, new AbortController().signal));
    expect(error).toBeInstanceOf(PlannerError);
    expect(describeError(error)).toMatch(/couldn't help/);
  });

  it("turns API errors into friendly messages", async () => {
    await withMock([]); // every request gets a 500
    const { error } = await collect((emit) => runPlanner(request, emit, new AbortController().signal));
    expect(describeError(error)).toMatch(/overloaded|error/i);
  });
});
