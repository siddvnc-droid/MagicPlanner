import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  BetaToolUnion,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { Emit } from "./events";
import { PlanSchema, planJsonSchema, type PlanRequest } from "./plan-schema";
import { SYSTEM_PROMPT, buildUserMessage } from "./prompt";

const MODEL = process.env.MAGIC_PLANNER_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.MAGIC_PLANNER_EFFORT || "high") as "low" | "medium" | "high" | "xhigh" | "max";

/** Upper bounds that keep one plan's cost and time predictable. */
const LIMITS = {
  requests: 12, // API calls for one plan, all reasons combined
  pauseResumes: 6, // server tool loop hit its iteration cap and asked to be resumed
  nudges: 2, // model finished without calling submit_plan
  invalidPlans: 2, // submit_plan input failed schema validation
  streamRetries: 2, // connection dropped or tool JSON unparseable mid-stream
};

const SUBMIT_PLAN = "submit_plan";

const TOOLS: BetaToolUnion[] = [
  { type: "web_search_20260318", name: "web_search", max_uses: 10 },
  { type: "web_fetch_20260318", name: "web_fetch", max_uses: 8, max_content_tokens: 20000 },
  {
    name: SUBMIT_PLAN,
    description:
      "Deliver the finished plan to the user. Call this exactly once, after your research is complete. The plan is everything the user sees.",
    input_schema: planJsonSchema() as BetaTool.InputSchema,
    // Stream the (large) plan as it is generated; we validate it ourselves below.
    eager_input_streaming: true,
  },
];

export class PlannerError extends Error {}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  // Credentials resolve from ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
  client ??= new Anthropic();
  return client;
}

export async function runPlanner(req: PlanRequest & { timezone: string }, emit: Emit, signal: AbortSignal) {
  const messages: BetaMessageParam[] = [
    { role: "user", content: buildUserMessage(req.prompt, req.timezone) },
  ];
  const counts = { requests: 0, pauseResumes: 0, nudges: 0, invalidPlans: 0, streamRetries: 0 };
  let containerId: string | undefined;

  emit({ type: "status", message: "Reading your plan…" });

  while (true) {
    if (++counts.requests > LIMITS.requests) {
      throw new PlannerError("The research ran longer than expected. Please try again.");
    }

    const stream = getClient().beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        // If the model declines for policy reasons, the API retries on its default fallback model.
        fallbacks: "default",
        output_config: { effort: EFFORT },
        cache_control: { type: "ephemeral" },
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages,
        // Web tools run code for dynamic filtering; keep the same container across resumes.
        ...(containerId ? { container: containerId } : {}),
      },
      { signal },
    );

    stream.on("streamEvent", (event) => {
      if (
        event.type === "content_block_start" &&
        event.content_block.type === "tool_use" &&
        event.content_block.name === SUBMIT_PLAN
      ) {
        emit({ type: "drafting" });
      }
    });
    stream.on("contentBlock", (block) => narrate(block, emit));

    let message: BetaMessage;
    try {
      message = await stream.finalMessage();
      counts.streamRetries = 0;
    } catch (err) {
      // API errors (auth, rate limit, abort...) go to the caller. A dropped connection or
      // tool input JSON the SDK could not parse gets the same turn re-issued, a few times.
      if (err instanceof Anthropic.APIError || signal.aborted) throw err;
      if (++counts.streamRetries > LIMITS.streamRetries) throw err;
      emit({ type: "status", message: "Connection hiccup, picking back up…" });
      continue;
    }

    if (message.container?.id) containerId = message.container.id;

    if (message.stop_reason === "refusal") {
      throw new PlannerError(
        "Claude couldn't help with this request. Try rephrasing what you want to plan.",
      );
    }

    if (message.stop_reason === "pause_turn") {
      if (++counts.pauseResumes > LIMITS.pauseResumes) {
        throw new PlannerError("The research ran longer than expected. Please try again.");
      }
      // Send the paused turn back unchanged and the server resumes where it left off.
      messages.push({ role: "assistant", content: message.content });
      continue;
    }

    const submit = message.content.find(
      (b) => b.type === "tool_use" && b.name === SUBMIT_PLAN,
    );

    if (submit && submit.type === "tool_use") {
      if (message.stop_reason === "max_tokens") {
        throw new PlannerError("The plan came out too long. Please try again.");
      }
      const parsed = PlanSchema.safeParse(submit.input);
      if (parsed.success) {
        emit({
          type: "plan",
          plan: parsed.data,
          meta: {
            demo: false,
            generatedAt: new Date().toISOString(),
            prompt: req.prompt,
            timezone: req.timezone,
          },
        });
        return;
      }
      if (++counts.invalidPlans > LIMITS.invalidPlans) {
        throw new PlannerError("Couldn't put the plan together cleanly. Please try again.");
      }
      emit({ type: "status", message: "Tidying up the plan…" });
      messages.push({ role: "assistant", content: message.content });
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: submit.id,
            is_error: true,
            content: `The plan did not match the schema:\n${z.prettifyError(parsed.error)}\nCall ${SUBMIT_PLAN} again with the corrected plan.`,
          },
        ],
      });
      continue;
    }

    // The model ended its turn without delivering a plan: ask for it.
    if (++counts.nudges > LIMITS.nudges) {
      throw new PlannerError("Couldn't finish the plan. Please try again.");
    }
    messages.push({ role: "assistant", content: message.content });
    messages.push({
      role: "user",
      content: `Please call ${SUBMIT_PLAN} now with the best plan your research supports, noting anything you could not verify in assumptions.`,
    });
  }
}

/** Turn each completed content block into a progress event for the UI. */
function narrate(block: BetaContentBlock, emit: Emit) {
  switch (block.type) {
    case "server_tool_use": {
      const input = (block.input ?? {}) as Record<string, unknown>;
      if (block.name === "web_search" && typeof input.query === "string") {
        emit({ type: "search", id: block.id, query: input.query });
      } else if (block.name === "web_fetch" && typeof input.url === "string") {
        emit({ type: "fetch", id: block.id, url: input.url });
      } else if (block.name === "code_execution" || block.name === "bash_code_execution") {
        emit({ type: "status", message: "Sifting through the results…" });
      }
      break;
    }
    case "web_search_tool_result": {
      if (Array.isArray(block.content)) {
        emit({
          type: "search_results",
          id: block.tool_use_id,
          results: block.content.slice(0, 6).map((r) => ({ title: r.title, url: r.url })),
        });
      }
      break;
    }
    case "web_fetch_tool_result": {
      const content = block.content;
      const ok = content.type !== "web_fetch_tool_result_error";
      const title = content.type === "web_fetch_result" ? content.content.title : null;
      emit({ type: "fetch_result", id: block.tool_use_id, ok, title: title ?? undefined });
      break;
    }
  }
}

/** A message for the browser that explains what went wrong without leaking internals. */
export function describeError(err: unknown): string {
  if (err instanceof PlannerError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) {
    return "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY on the server.";
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return "This API key doesn't have access to the model or web search. Check your Anthropic Console settings.";
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "Too many plans at once. Wait a minute and try again.";
  }
  if (err instanceof Anthropic.BadRequestError) {
    return `The planner request was rejected: ${err.message}`;
  }
  if (err instanceof Anthropic.InternalServerError) {
    return "Claude is temporarily overloaded. Please try again in a moment.";
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "Couldn't reach Claude. Check the server's network connection.";
  }
  if (err instanceof Anthropic.APIError) {
    return `Claude returned an error (${err.status ?? "unknown"}). Please try again.`;
  }
  if (err instanceof Anthropic.AnthropicError) {
    // Typically CredentialsError: nothing configured on the server.
    return "No Anthropic credentials are configured on the server. Set ANTHROPIC_API_KEY (or set MAGIC_PLANNER_DEMO=1 to try the demo).";
  }
  return "Something went wrong while planning. Please try again.";
}
