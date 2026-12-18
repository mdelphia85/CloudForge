export const sopContextLabels = {
  equipment: "Equipment",
  project: "Project",
  maintenance: "Maintenance work order",
  production: "Production job",
  engineering: "Engineering document",
  service: "Field service job",
} as const;

export type SopContextKind = keyof typeof sopContextLabels;

export function operationalSopHref(kind: SopContextKind, id: string, revision?: string) {
  const query = new URLSearchParams({ recordKind: kind, recordId: id });
  if (revision) query.set("revision", revision);
  return "/operations/sop?" + query;
}
