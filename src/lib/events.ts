import type { Plan } from "./plan-schema";

/**
 * Events streamed from /api/plan to the browser, one JSON object per line.
 * They narrate the research as it happens, then deliver the finished plan.
 */
export type PlannerEvent =
  | { type: "status"; message: string }
  | { type: "search"; id: string; query: string }
  | { type: "search_results"; id: string; results: { title: string; url: string }[] }
  | { type: "fetch"; id: string; url: string }
  | { type: "fetch_result"; id: string; ok: boolean; title?: string }
  | { type: "drafting" }
  | { type: "plan"; plan: Plan; meta: PlanMeta }
  | { type: "error"; message: string }
  | { type: "ping" };

export interface PlanMeta {
  demo: boolean;
  generatedAt: string;
  prompt: string;
  timezone: string;
}

export type Emit = (event: PlannerEvent) => void;
