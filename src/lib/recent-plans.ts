import { z } from "zod";
import type { PlanMeta } from "./events";
import { PlanSchema, type Plan } from "./plan-schema";

/** Recent plans, kept in localStorage and read with useSyncExternalStore. */

const KEY = "magic-planner:recent-plans";
const MAX = 8;

export interface SavedPlan {
  id: string;
  plan: Plan;
  meta: PlanMeta;
}

const SavedPlanSchema = z.object({
  id: z.string(),
  // Plans saved before these two fields existed still open.
  plan: PlanSchema.extend({
    bottom_line: z.string().default(""),
    key_step: z.number().int().default(0),
  }),
  meta: z.object({
    demo: z.boolean(),
    generatedAt: z.string(),
    prompt: z.string(),
    timezone: z.string(),
  }),
});

const EMPTY: SavedPlan[] = [];
let cache: SavedPlan[] | null = null;
const listeners = new Set<() => void>();

function read(): SavedPlan[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(raw)
      ? raw.flatMap((item) => {
          const parsed = SavedPlanSchema.safeParse(item);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: SavedPlan[]) {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage full or disabled: keep the in-memory copy
  }
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) {
      cache = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const getSnapshot = read;
export const getServerSnapshot = () => EMPTY;

export function savePlan(saved: SavedPlan) {
  write([saved, ...read().filter((p) => p.id !== saved.id)].slice(0, MAX));
}

export function removePlan(id: string) {
  write(read().filter((p) => p.id !== id));
}
