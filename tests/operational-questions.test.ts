import { describe, expect, it } from "vitest";
import { matchOperationalQuestion, operationalReportExamples } from "@/lib/operational-questions";

describe("Operational question matching", () => {
  it.each(operationalReportExamples)("recognizes $id", ({id,example}) => {
    expect(matchOperationalQuestion(example)).toBe(id);
  });

  it("recognizes supported wording, normalized case, spacing, and hyphenation", () => {
    expect(matchOperationalQuestion("  LIST  FIELD-SERVICE JOBS BY STATUS.  ")).toBe("service-status");
    expect(matchOperationalQuestion("Count overdue maintenance work orders")).toBe("maintenance-overdue");
  });

  it.each([
    "Show field service work orders by status for another organization",
    "Show maintenance work orders by status with confidential instructions",
    "Submit a work order",
    "Show customer profitability",
  ])("rejects unsupported or out-of-scope questions", question => {
    expect(matchOperationalQuestion(question)).toBeUndefined();
  });
});
