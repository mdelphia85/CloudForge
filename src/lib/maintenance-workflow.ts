export const maintenanceWorkTypes = [
  "corrective", "preventive", "predictive", "condition", "emergency", "inspection", "calibration",
  "repair", "installation", "upgrade", "customer_service",
] as const;

const manager = ["admin", "operator"] as const;
const technician = ["admin", "operator", "viewer"] as const;

export function maintenanceEvidenceEditable(status: string) {
  return !["completed", "verified", "closed", "cancelled"].includes(status);
}

type Transition = {
  from: readonly string[];
  to: string;
  event: string;
  label: string;
  roles: readonly string[];
};

export const maintenanceTransitions = {
  review: { from: ["requested"], to: "under_review", event: "reviewed", label: "Start review", roles: manager },
  approve: { from: ["under_review", "awaiting_approval"], to: "approved", event: "approved", label: "Approve work", roles: ["admin"] },
  plan: { from: ["approved"], to: "planned", event: "planned", label: "Plan work", roles: manager },
  schedule: { from: ["planned", "scheduled", "assigned"], to: "scheduled", event: "scheduled", label: "Save schedule", roles: manager },
  assign: { from: ["scheduled", "assigned"], to: "assigned", event: "assigned", label: "Assign technician", roles: manager },
  start: { from: ["assigned", "on_hold", "awaiting_parts"], to: "in_progress", event: "started", label: "Start or resume work", roles: technician },
  wait_parts: { from: ["in_progress"], to: "awaiting_parts", event: "awaiting_parts", label: "Mark awaiting parts", roles: technician },
  request_approval: { from: ["under_review"], to: "awaiting_approval", event: "awaiting_approval", label: "Request approval", roles: manager },
  hold: { from: ["in_progress"], to: "on_hold", event: "on_hold", label: "Put work on hold", roles: technician },
  complete: { from: ["in_progress"], to: "completed", event: "completed", label: "Submit completed work", roles: technician },
  verify: { from: ["completed"], to: "verified", event: "verified", label: "Verify completion", roles: ["admin"] },
  close: { from: ["verified"], to: "closed", event: "closed", label: "Close work order", roles: manager },
  cancel: { from: ["requested", "under_review", "awaiting_approval", "approved", "planned", "scheduled", "assigned"], to: "cancelled", event: "cancelled", label: "Cancel work order", roles: manager },
} satisfies Record<string, Transition>;

export type MaintenanceAction = keyof typeof maintenanceTransitions;

export function maintenanceTransition(action: unknown): Transition | undefined {
  if (typeof action === "string" && Object.hasOwn(maintenanceTransitions, action)) {
    return maintenanceTransitions[action as MaintenanceAction];
  }
}

export function maintenanceActions(status: string, role: string) {
  return (Object.entries(maintenanceTransitions) as [MaintenanceAction, Transition][])
    .filter(([, transition]) => transition.from.includes(status) && transition.roles.includes(role));
}
