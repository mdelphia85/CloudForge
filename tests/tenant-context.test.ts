import { expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({
  requireUser: async () => ({ organizationId: "test-organization", id: "test-user" }),
}));

it("shares request-local state across independently loaded route modules", async () => {
  const firstRoute = await import("@/server/tenant-context");
  vi.resetModules();
  const secondRoute = await import("@/server/tenant-context");

  expect(firstRoute.activeOrganizationContext()).toBeUndefined();
  const route = secondRoute.withOrganizationRoute(async () => {
    await Promise.resolve();
    expect(firstRoute.activeOrganizationContext()).toEqual({
      organizationId: "test-organization",
      userId: "test-user",
    });
    return new Response(null, { status: 204 });
  });

  const response = await route(new Request("http://localhost/api/inventory"));
  expect(response.status).toBe(204);
  expect(firstRoute.activeOrganizationContext()).toBeUndefined();
});
