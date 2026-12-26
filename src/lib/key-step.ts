import type { Plan } from "./plan-schema";

/**
 * Index of the step shown on its own at the top of a plan: the one the model
 * marked as securing it, or the first with a reminder if that is out of range.
 */
export function keyStepIndex(plan: Pick<Plan, "key_step" | "steps">): number {
  const marked = plan.key_step - 1;
  if (plan.steps[marked]) return marked;
  return Math.max(0, plan.steps.findIndex((step) => step.reminder !== null));
}
