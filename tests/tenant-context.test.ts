import { expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({
  requireUser: async () => ({ organizationId: "test-organization", id: "test-user" }),
}));

it("shares request-local state across independently loaded route modules", async () => {
  const firstRoute = await import("@/server/tenant-context");
  vi.resetModules();
  const secondRoute = await import("@/server/tenant-context");

  expect(firstRoute.activeOrganizationContext()).toBeUndefined();
  const route = secondRoute.withOrganizationRoute(async request => {
    await Promise.resolve();
    expect(firstRoute.activeOrganizationContext()).toEqual({
      organizationId: "test-organization",
      userId: "test-user",
    });
    expect(firstRoute.verifiedRouteUser(request, "staff")).toMatchObject({ id: "test-user" });
    expect(firstRoute.verifiedRouteUser(request, "customer")).toBeUndefined();
    expect(firstRoute.verifiedRouteUser(request, "self")).toBeUndefined();
    expect(firstRoute.verifiedRouteUser(request.clone(), "staff")).toBeUndefined();
    return new Response(null, { status: 204, headers: { "Cache-Control": "public, max-age=60" } });
  });

  const request = new Request("http://localhost/api/inventory");
  const response = await route(request);
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(firstRoute.activeOrganizationContext()).toBeUndefined();
  expect(firstRoute.verifiedRouteUser(request, "staff")).toBeUndefined();
});
