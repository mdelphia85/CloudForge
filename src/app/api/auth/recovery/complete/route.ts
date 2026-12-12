import { after, NextResponse } from "next/server";
import { errorResponse, HttpError, readJson, requireSameOrigin } from "@/server/errors";
import { configuredRecoveryDelivery } from "@/server/recovery-delivery";
import { completePasswordRecovery } from "@/server/password-recovery";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { token, password } = await readJson(request);
    const delivery = configuredRecoveryDelivery();
    if (!delivery) throw new HttpError(503, "RECOVERY_UNAVAILABLE", "Password recovery is unavailable.");
    const recipient = await completePasswordRecovery(token, password);
    after(async () => {
      try { await delivery.deliver({ kind: "password-recovered", recipient }); }
      catch { console.error("Password recovery completion notice could not be delivered."); }
    });
    return NextResponse.json({ completed: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
