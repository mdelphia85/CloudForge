const transitions: Record<string, readonly string[]> = {
  open: ["scheduled", "in_progress"],
  scheduled: ["in_progress"],
  in_progress: ["completed"],
  completed: ["closed"],
};

export function fieldServiceNextStatuses(status: string, canClose: boolean) {
  const available = transitions[status] ?? [];
  return canClose ? available : available.filter(next => next !== "closed");
}

export function fieldServiceAcceptsWork(status: string) {
  return status === "open" || status === "scheduled" || status === "in_progress";
}
