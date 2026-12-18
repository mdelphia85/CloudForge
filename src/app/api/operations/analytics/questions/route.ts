import { requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { answerOperationalQuestion, getOperationalQuestionExamples } from "@/server/operational-questions";
import { verifiedRouteModules, withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request => {
  const user = await requireUser(request);
  return Response.json({ questions: getOperationalQuestionExamples(user,verifiedRouteModules(request)) });
});

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  const body = await readJson(request);
  return Response.json(await answerOperationalQuestion(request,user,body));
});
