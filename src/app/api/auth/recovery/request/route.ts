import { after, NextResponse } from "next/server";
import { errorResponse, readJson, requireSameOrigin } from "@/server/errors";
import { configuredRecoveryDelivery } from "@/server/recovery-delivery";
import { discardUndeliveredRecovery, issuePasswordRecovery } from "@/server/password-recovery";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { email } = await readJson(request);
    const delivery = configuredRecoveryDelivery();
    if (delivery) after(async () => {
      let token: string | undefined;
      try {
        const recovery = await issuePasswordRecovery(email);
        if (!recovery) return;
        token = recovery.token;
        await delivery.deliver({
          kind: "password-recovery",
          recipient: recovery.recipient,
          url: delivery.origin + "/recover#token=" + token,
        });
      } catch {
        if (token) {
          try { await discardUndeliveredRecovery(token); }
          catch { console.error("Password recovery cleanup failed."); }
        }
        console.error("Password recovery request could not be delivered.");
      }
    });
    return NextResponse.json({ accepted: true }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
