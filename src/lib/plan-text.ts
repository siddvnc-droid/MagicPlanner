import { formatInZone, resolveEvent, safeHttpUrl } from "./calendar";
import type { Plan } from "./plan-schema";

/** The plan as plain text, for copying into a message or a note. */
export function planToText(plan: Plan): string {
  const lines: string[] = [plan.title, "", plan.bottom_line || plan.summary, ""];
  for (const fact of plan.key_facts) lines.push(`• ${fact.label}: ${fact.value}`);
  lines.push("", "Steps:");
  plan.steps.forEach((step, i) => {
    lines.push(`${i + 1}. ${step.title} (${step.when_label})`);
    lines.push(`   ${step.detail}`);
    const url = safeHttpUrl(step.link_url);
    if (url) lines.push(`   ${url}`);
  });
  if (plan.main_event) {
    const resolved = resolveEvent(plan.main_event);
    if (resolved) {
      lines.push("", `When: ${formatInZone(resolved.start, plan.main_event.timezone)}`);
    }
  }
  if (plan.pro_tips.length) {
    lines.push("", "Tips:");
    for (const tip of plan.pro_tips) lines.push(`• ${tip}`);
  }
  return lines.join("\n");
}
