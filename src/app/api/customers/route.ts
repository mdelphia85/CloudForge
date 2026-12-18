import { requireUser } from "@/server/auth";
import { createCustomer, exportCustomers, importCustomers, listCustomers } from "@/server/customers";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request => {
  const user = await requireUser(request);
  const search = new URL(request.url).searchParams;
  if (search.get("format") !== "csv") return Response.json(await listCustomers(user, search));
  const csv = await exportCustomers(request, user, search);
  return new Response(csv, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="cloudforge-customers.csv"',
    "X-Content-Type-Options": "nosniff",
  } });
});

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  try {
    const user = await requireUser(request);
    const body = await readJson(request);
    if (body.action === "import") return Response.json(await importCustomers(request, user, body));
    return Response.json(await createCustomer(request, user, body), { status: 201 });
  } catch (error) {
    throw operationsError(error);
  }
});
