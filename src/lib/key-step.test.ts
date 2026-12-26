import { describe, expect, it } from "vitest";
import { demoPlan } from "./demo";
import { keyStepIndex } from "./key-step";

describe("keyStepIndex", () => {
  const plan = demoPlan();

  it("uses the step the model marked, counting from 1", () => {
    expect(plan.steps[keyStepIndex(plan)].title).toBe("Book the moment tables drop");
  });

  it("falls back to the first step with a reminder when the mark is out of range", () => {
    expect(keyStepIndex({ ...plan, key_step: 0 })).toBe(1);
    expect(keyStepIndex({ ...plan, key_step: 99 })).toBe(1);
  });

  it("falls back to the first step when nothing has a reminder", () => {
    const steps = plan.steps.map((step) => ({ ...step, reminder: null }));
    expect(keyStepIndex({ key_step: 0, steps })).toBe(0);
  });
});
