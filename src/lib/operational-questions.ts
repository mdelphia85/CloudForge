import type { LicenseModule } from "@/server/licensing";

const reportInputs = {
  "maintenance-status": {
    example: "Show maintenance work orders by status",
    pattern: /^(?:show |list )?maintenance work orders by status$/,
  },
  "maintenance-overdue": {
    example: "How many maintenance work orders are overdue?",
    pattern: /^(?:how many maintenance work orders are overdue|(?:count |show )?overdue maintenance work orders)$/,
  },
  "service-status": {
    example: "Show field service work orders by status",
    pattern: /^(?:show |list )?field service (?:work orders|jobs) by status$/,
  },
  "purchasing-status": {
    example: "Show purchase orders by status",
    pattern: /^(?:show |list )?purchase orders by status$/,
  },
  "production-status": {
    example: "Show production orders by status",
    pattern: /^(?:show |list )?production (?:orders|jobs) by status$/,
  },
  "inventory-reorder": {
    example: "How many inventory items are at or below their reorder point?",
    pattern: /^(?:how many inventory items are at or below their reorder point|(?:count |show )?inventory items at or below (?:their )?reorder point)$/,
  },
} as const;

export type OperationalReport = keyof typeof reportInputs;
export type OperationalReportExample = { id: OperationalReport; example: string };

export const operationalReportEntitlements: Record<OperationalReport,LicenseModule> = {
  "maintenance-status": "equipment", "maintenance-overdue": "equipment",
  "service-status": "field_service", "purchasing-status": "purchasing",
  "production-status": "production", "inventory-reorder": "inventory",
};

export const operationalReportExamples = (Object.keys(reportInputs) as OperationalReport[])
  .map(id => ({ id, example: reportInputs[id].example }));

export function matchOperationalQuestion(question: string): OperationalReport | undefined {
  const normalized = question.trim().toLowerCase().replace(/\s+/g," ").replace(/[?.]$/,"")
    .replace(/field-service/g,"field service");
  return operationalReportExamples.find(({id}) => reportInputs[id].pattern.test(normalized))?.id;
}

export type OperationalAnswer = {
  report: OperationalReport;
  title: string;
  definition: string;
  asOf: string;
  source: { label: string; path: string };
  counts: { category: string; count: string }[];
};
