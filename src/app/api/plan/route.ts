import { isValidTimeZone } from "@/lib/calendar";
import { runDemo } from "@/lib/demo";
import type { PlannerEvent } from "@/lib/events";
import { PlanRequestSchema } from "@/lib/plan-schema";
import { describeError, runPlanner } from "@/lib/planner";

// Research with web search usually takes 1-3 minutes.
export const maxDuration = 300;

const HEARTBEAT_MS = 15_000;

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = PlanRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }
  const timezone =
    parsed.data.timezone && isValidTimeZone(parsed.data.timezone) ? parsed.data.timezone : "UTC";
  const input = { ...parsed.data, timezone };
  const demo = process.env.MAGIC_PLANNER_DEMO === "1";

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: PlannerEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          open = false; // the browser went away
        }
      };
      // Keep proxies from closing the connection during long thinking pauses.
      const heartbeat = setInterval(() => emit({ type: "ping" }), HEARTBEAT_MS);
      try {
        await (demo ? runDemo : runPlanner)(input, emit, request.signal);
      } catch (err) {
        if (!request.signal.aborted) {
          console.error("[plan] failed:", err);
          emit({ type: "error", message: describeError(err) });
        }
      } finally {
        clearInterval(heartbeat);
        open = false;
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
