import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A tiny stand-in for the Anthropic Messages API that streams scripted SSE
 * responses, one per request, in order. Used to test the planner's real code
 * path (streaming, server-tool narration, pause/resume, validation retries)
 * without network access or an API key.
 */

type Json = Record<string, unknown>;

export interface RecordedRequest {
  headers: IncomingHttpHeaders;
  body: Json & { messages: Json[]; tools: Json[] };
}

export function sse(events: Json[]): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

let messageCount = 0;
export function messageStart(): Json {
  return {
    type: "message_start",
    message: {
      id: `msg_mock_${++messageCount}`,
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [],
      container: null,
      stop_reason: null,
      stop_sequence: null,
      stop_details: null,
      usage: { input_tokens: 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
}

export function block(index: number, contentBlock: Json, deltas: Json[] = []): Json[] {
  return [
    { type: "content_block_start", index, content_block: contentBlock },
    ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
    { type: "content_block_stop", index },
  ];
}

/** A tool input streamed as JSON fragments, the way the API sends it. */
export function jsonDeltas(value: unknown, chunk = 40): Json[] {
  const text = JSON.stringify(value);
  const out: Json[] = [];
  for (let i = 0; i < text.length; i += chunk) {
    out.push({ type: "input_json_delta", partial_json: text.slice(i, i + chunk) });
  }
  return out;
}

export function messageEnd(stopReason: string, container: Json | null = null): Json[] {
  return [
    {
      type: "message_delta",
      delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null, container },
      usage: { output_tokens: 321 },
    },
    { type: "message_stop" },
  ];
}

export async function startMockAnthropic(initialResponses: Json[][] = [], delayMs = 0) {
  const requests: RecordedRequest[] = [];
  let responses = initialResponses;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    requests.push({ headers: req.headers, body });
    const events = responses[requests.length - 1];
    if (!events) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "no scripted response" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    for (const event of events) {
      res.write(sse([event]));
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    }
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    /** Replace the script and forget earlier requests. */
    reset(next: Json[][]) {
      responses = next;
      requests.length = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
