import type { LicenseModule } from "@/server/licensing";

export const OPERATIONS_MODULES_HEADER = "X-CloudForge-Licensed-Modules";

export const OPERATIONS_RESOURCE_MODULES = {
  projects: "projects",
  tasks: "projects",
  assets: "equipment",
  bom: "engineering",
  documents: "engineering",
  production: "production",
  purchasing: "purchasing",
  service: "field_service",
} satisfies Record<string, LicenseModule>;

export type OperationsResource = keyof typeof OPERATIONS_RESOURCE_MODULES;

export async function fetchOperationsOverview<T>() {
  const response = await fetch("/api/operations/overview", {
    credentials: "same-origin",
    cache: "no-store",
  });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "Unable to load the operations workspace.");

  const header = response.headers.get(OPERATIONS_MODULES_HEADER);
  const modules = header === null ? null : new Set(header.split(","));
  return { data, hasModule: (module: LicenseModule) => modules === null || modules.has(module) };
}
