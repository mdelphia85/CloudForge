import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  call, closeDatabases, loadHandlers, ORIGIN, resetDatabase, seedActors,
  STRONG_PASSWORD, testPool, type Actors, type Handlers,
} from "./harness";
import { getAuthenticatedUser } from "@/server/auth";
import * as platformInvites from "@/app/api/platform/invitations/route";
import * as orgInvites from "@/app/api/organizations/invitations/route";
import * as inviteAcceptance from "@/app/api/organization-invitations/accept/route";
import * as switchOrganization from "@/app/api/auth/organization/route";
import * as memberActions from "@/app/api/organizations/members/[id]/route";
import * as revokeInvite from "@/app/api/organizations/invitations/[id]/route";

let h: Handlers;
let actors: Actors;
let orgA="";
let orgB="";
let firstLink="";
let reservedInvitationToken="";
const keys=generateKeyPairSync("ed25519");
const publicKey=keys.publicKey.export({type:"spki",format:"pem"}).toString();
const originalKey=process.env.LICENSE_PUBLIC_KEY;

async function license(org:string,seats=3) {
  const start=new Date(Date.now()-24*3600*1000).toISOString();
  const end=new Date(Date.now()+30*24*3600*1000).toISOString();
  const claims={
    version:1,licenseId:randomUUID(),organizationId:org,licenseType:"saas",
    tier:"professional",seatLimit:seats,modules:["inventory","engineering","projects"],
    issuedAt:start,activatedAt:start,expiresAt:end,
  };
  const bytes=Buffer.from(JSON.stringify(claims));
  await testPool().query(
    `INSERT INTO organization_licenses
      (license_id,organization_id,signed_payload,signature,issued_at,activated_at,expires_at,installed_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [claims.licenseId,org,bytes.toString("base64url"),
      sign(null,bytes,keys.privateKey).toString("base64url"),
      start,start,end,actors.admin.id],
  );
}

beforeAll(async()=>{
  await resetDatabase();
  h=await loadHandlers();
  actors=await seedActors(h);
  orgA=(await testPool().query<{id:string}>(
    "SELECT id FROM organizations WHERE identifier='existing-installation'",
  )).rows[0].id;
  process.env.LICENSE_PUBLIC_KEY=publicKey;
  // Test only; in production the singleton guard stays until all CI and
  // operational security release gates are verified.
  await testPool().query("DROP INDEX organizations_single_installation_only");
  orgB=(await testPool().query<{id:string}>(
    "INSERT INTO organizations(identifier,name,deployment_type) " +
      "VALUES('second-manufacturer','Second Manufacturer','saas') RETURNING id",
  )).rows[0].id;
  await testPool().query("INSERT INTO platform_owners(user_id) VALUES($1)",[actors.admin.id]);
  await license(orgB,3);
});
afterAll(async()=>{
  if(originalKey===undefined)delete process.env.LICENSE_PUBLIC_KEY;
  else process.env.LICENSE_PUBLIC_KEY=originalKey;
  await closeDatabases();
});

it("issues a signed-license-capped invitation for a second organization without owner membership",async()=>{
  const response=await call(platformInvites.POST,{
    method:"POST",cookie:actors.admin.cookie,
    body:{organizationId:orgB,email:"new-engineer@example.test",role:"admin"},
  });
  expect(response.status).toBe(201);
  expect(response.body).toMatchObject({email:"new-engineer@example.test",role:"admin"});
  firstLink=String(response.body.inviteLink);
  expect(firstLink).toContain("/join#token=");
  const token=new URL(firstLink.replace("#token=","?token=")).searchParams.get("token");
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const raw=await testPool().query<{token_hash:string}>(
    "SELECT token_hash FROM organization_invitations WHERE organization_id=$1",
    [orgB],
  );
  expect(raw.rows).toHaveLength(1);
  expect(raw.rows[0].token_hash).not.toBe(token);
  const ownerMembership=await testPool().query(
    "SELECT 1 FROM organization_memberships WHERE organization_id=$1 AND user_id=$2",
    [orgB,actors.admin.id],
  );
  expect(ownerMembership.rowCount).toBe(0);
});

it("accepts a new user once and NEVER auto-enrolls them in original organization",async()=>{
  const token=firstLink.split("#token=")[1];
  const accepted=await call(inviteAcceptance.POST,{
    method:"POST",body:{
      token,displayName:"New Engineering Administrator",password:STRONG_PASSWORD,
    },
  });
  expect(accepted.status).toBe(201);
  expect(accepted.body.membership).toMatchObject({organizationId:orgB,role:"admin"});
  const created=await testPool().query<{id:string;role:string}>(
    "SELECT id,role FROM users WHERE email='new-engineer@example.test'",
  );
  expect(created.rows).toHaveLength(1);
  expect(created.rows[0].role).toBe("viewer");
  const memberships=await testPool().query<{organization_id:string;role:string}>(
    "SELECT organization_id,role FROM organization_memberships WHERE user_id=$1",
    [created.rows[0].id],
  );
  expect(memberships.rows).toEqual([{organization_id:orgB,role:"admin"}]);
  const replay=await call(inviteAcceptance.POST,{
    method:"POST",body:{token,password:STRONG_PASSWORD},
  });
  expect(replay.status).toBe(400);
  const login=await call(h.login.POST,{
    method:"POST",body:{email:"new-engineer@example.test",password:STRONG_PASSWORD},
  });
  expect(login.status).toBe(200);
  expect(login.sessionCookie).toBeTruthy();
  const current=await getAuthenticatedUser(new Request(ORIGIN,{
    headers:{cookie:login.sessionCookie!},
  }));
  expect(current).toMatchObject({organizationId:orgB,role:"admin"});
});

it("existing users may accept an invitation to another licensed organization and then switch",async()=>{
  const issued=await call(platformInvites.POST,{
    method:"POST",cookie:actors.admin.cookie,
    body:{organizationId:orgB,email:actors.operator.email,role:"operator"},
  });
  expect(issued.status).toBe(201);
  const token=String(issued.body.inviteLink).split("#token=")[1];
  const bad=await call(inviteAcceptance.POST,{
    method:"POST",body:{token,password:"INCORRECT-PASSWORD!"},
  });
  expect(bad.status).toBe(401);
  const accepted=await call(inviteAcceptance.POST,{
    method:"POST",body:{token,password:STRONG_PASSWORD},
  });
  expect(accepted.status).toBe(201);
  const memberships=await testPool().query<{organization_id:string;role:string}>(
    "SELECT organization_id,role FROM organization_memberships WHERE user_id=(SELECT id FROM users WHERE email=$1) ORDER BY organization_id",
    [actors.operator.email],
  );
  expect(new Set(memberships.rows.map(x=>x.organization_id))).toEqual(new Set([orgA,orgB]));
  const switched=await call(switchOrganization.POST,{
    method:"POST",cookie:actors.operator.cookie,body:{organizationId:orgB},
  });
  expect(switched.status).toBe(200);
  expect(switched.body.user).toMatchObject({organizationId:orgB,role:"operator"});
});

it("prevents other customer administrators from reading another organization's invitations",async()=>{
  const listA=await call(orgInvites.GET,{cookie:actors.admin.cookie});
  expect(listA.status).toBe(200);
  expect(listA.body.invitations).toEqual([]);
  const outsider=await call(platformInvites.POST,{
    method:"POST",cookie:actors.operator.cookie,
    body:{organizationId:orgB,email:"outsider@example.test",role:"viewer"},
  });
  expect(outsider.status).toBe(403);
});

it("seat accounting reserves invitations and blocks excess membership invitations",async()=>{
  const first=await call(platformInvites.POST,{
    method:"POST",cookie:actors.admin.cookie,
    body:{organizationId:orgB,email:"third-user@example.test",role:"viewer"},
  });
  expect(first.status).toBe(201);
  reservedInvitationToken = new URL(String(first.body.inviteLink)).hash.slice("#token=".length);
  expect(reservedInvitationToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const over=await call(platformInvites.POST,{
    method:"POST",cookie:actors.admin.cookie,
    body:{organizationId:orgB,email:"fourth-user@example.test",role:"viewer"},
  });
  expect(over.status).toBe(409);
  expect(over.body.code).toBe("SEAT_CAPACITY_RESERVED");
});

it("rejects invalid/unknown invitation tokens without creating users",async()=>{
  const result=await call(inviteAcceptance.POST,{
    method:"POST",body:{token:"x".repeat(43),password:STRONG_PASSWORD,displayName:"Some User"},
  });
  expect(result.status).toBe(400);
  const user=await testPool().query("SELECT 1 FROM users WHERE email='some-user@example.test'");
  expect(user.rowCount).toBe(0);
});

it("organization admin can alter a member's role without changing their other company role",async()=>{
  const adminLogin=await call(h.login.POST,{
    method:"POST",body:{email:"new-engineer@example.test",password:STRONG_PASSWORD},
  });
  expect(adminLogin.status).toBe(200);
  const userId=(await testPool().query<{id:string}>(
    "SELECT id FROM users WHERE email=$1",[actors.operator.email],
  )).rows[0].id;
  const change=await call(request=>memberActions.PATCH(request,{
    params:Promise.resolve({id:userId}),
  }),{method:"PATCH",cookie:adminLogin.sessionCookie,
    body:{role:"viewer"}});
  expect(change.status).toBe(200);
  expect(change.body.role).toBe("viewer");
  const memberships=await testPool().query<{organization_id:string;role:string}>(
    "SELECT organization_id,role FROM organization_memberships WHERE user_id=$1",
    [userId],
  );
  expect(memberships.rows).toEqual(expect.arrayContaining([
    {organization_id:orgA,role:"operator"},
    {organization_id:orgB,role:"viewer"},
  ]));
  const attacker=await call(request=>memberActions.PATCH(request,{
    params:Promise.resolve({id:adminLogin.body.user.id}),
  }),{method:"PATCH",cookie:actors.admin.cookie,body:{role:"viewer"}});
  expect(attacker.status).toBe(404);
});

it("prevents removal/demotion of the organization's last administrator",async()=>{
  const adminLogin=await call(h.login.POST,{
    method:"POST",body:{email:"new-engineer@example.test",password:STRONG_PASSWORD},
  });
  const userId=String(adminLogin.body.user.id);
  const demote=await call(request=>memberActions.PATCH(request,{
    params:Promise.resolve({id:userId}),
  }),{method:"PATCH",cookie:adminLogin.sessionCookie,body:{role:"viewer"}});
  expect(demote.status).toBe(409);
  expect(demote.body.code).toBe("LAST_ORGANIZATION_ADMIN");
  const remove=await call(request=>memberActions.DELETE(request,{
    params:Promise.resolve({id:userId}),
  }),{method:"DELETE",cookie:adminLogin.sessionCookie});
  expect(remove.status).toBe(409);
});

it("removes only one organization's membership and revokes only matching sessions",async()=>{
  const adminLogin=await call(h.login.POST,{
    method:"POST",body:{email:"new-engineer@example.test",password:STRONG_PASSWORD},
  });
  const memberId=(await testPool().query<{id:string}>(
    "SELECT id FROM users WHERE email=$1",[actors.operator.email],
  )).rows[0].id;
  const removed=await call(request=>memberActions.DELETE(request,{
    params:Promise.resolve({id:memberId}),
  }),{method:"DELETE",cookie:adminLogin.sessionCookie});
  expect(removed.status).toBe(200);
  expect(removed.body.removed).toBe(true);
  const remaining=await testPool().query<{organization_id:string}>(
    "SELECT organization_id FROM organization_memberships WHERE user_id=$1",[memberId],
  );
  expect(remaining.rows).toEqual([{organization_id:orgA}]);
  const originalOrgSession=await testPool().query<{organization_id:string}>(
    "SELECT organization_id FROM sessions WHERE user_id=$1",[memberId],
  );
  expect(originalOrgSession.rows.every(row=>row.organization_id!==orgB)).toBe(true);
});

it("allows admin revocation of a pending invitation and blocks its token",async()=>{
  const adminLogin=await call(h.login.POST,{
    method:"POST",body:{email:"new-engineer@example.test",password:STRONG_PASSWORD},
  });
  const pending=(await testPool().query<{id:string}>(
    "SELECT id FROM organization_invitations WHERE organization_id=$1 AND email='third-user@example.test'",
    [orgB],
  )).rows[0];
  const revoked=await call(request=>revokeInvite.PATCH(request,{
    params:Promise.resolve({id:pending.id}),
  }),{method:"PATCH",cookie:adminLogin.sessionCookie});
  expect(revoked.status).toBe(200);
  const invite=await testPool().query("SELECT revoked_at FROM organization_invitations WHERE id=$1",[pending.id]);
  expect(invite.rows[0].revoked_at).toBeInstanceOf(Date);
  const otherOrgAttempt=await call(request=>revokeInvite.PATCH(request,{
    params:Promise.resolve({id:pending.id}),
  }),{method:"PATCH",cookie:actors.admin.cookie});
  expect(otherOrgAttempt.status).toBe(404);
  const rejected = await call(inviteAcceptance.POST, {
    method: "POST", body: { token: reservedInvitationToken, password: STRONG_PASSWORD, displayName: "Revoked User" },
  });
  expect(rejected).toMatchObject({ status: 400, body: { code: "INVALID_INVITATION" } });
  expect((await testPool().query("SELECT id FROM users WHERE email = 'third-user@example.test'")).rowCount).toBe(0);
});

it("expires an invitation, reissues it, and accepts only one concurrent redemption", async () => {
  const login = await call(h.login.POST, {
    method: "POST", body: { email: "new-engineer@example.test", password: STRONG_PASSWORD },
  });
  const email = "retired-invitation@example.test";
  const issue = () => call(orgInvites.POST, {
    method: "POST", cookie: login.sessionCookie, body: { email, role: "viewer" },
  });
  const redeem = (token: string) => call(inviteAcceptance.POST, {
    method: "POST", body: { token, password: STRONG_PASSWORD, displayName: "Invited Viewer" },
  });
  const tokenFrom = (link: string) => new URL(link).hash.slice("#token=".length);

  const original = await issue();
  expect(original.status).toBe(201);
  expect(await issue()).toMatchObject({
    status: 409,
    body: { code: "INVITATION_ALREADY_PENDING" },
  });
  const pending = await testPool().query(
    "SELECT id FROM organization_invitations WHERE organization_id = $1 AND email = $2 AND revoked_at IS NULL",
    [orgB, email],
  );
  expect(pending.rows).toEqual([{ id: original.body.invitationId }]);
  await testPool().query(
    "UPDATE organization_invitations SET created_at = now() - interval '2 days', " +
      "expires_at = now() - interval '1 day' WHERE id = $1",
    [original.body.invitationId],
  );
  const expired = await redeem(tokenFrom(original.body.inviteLink));
  expect(expired).toMatchObject({ status: 400, body: { code: "INVALID_INVITATION" } });
  expect((await testPool().query("SELECT id FROM users WHERE email = $1", [email])).rowCount).toBe(0);

  const replacement = await issue();
  expect(replacement.status).toBe(201);
  expect(replacement.body.invitationId).not.toBe(original.body.invitationId);
  const visible = await call(orgInvites.GET, { cookie: login.sessionCookie });
  expect(visible.cacheControl).toBe("no-store");
  expect(visible.body.invitations).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: original.body.invitationId, revokedAt: expect.any(String) }),
    expect.objectContaining({ id: replacement.body.invitationId, revokedAt: null }),
  ]));
  const replacementToken = tokenFrom(replacement.body.inviteLink);
  expect(JSON.stringify(visible.body)).not.toContain(replacementToken);
  const concurrent = await Promise.all([redeem(replacementToken), redeem(replacementToken)]);
  expect(concurrent.filter(result => result.status === 201)).toHaveLength(1);
  expect([400, 409]).toContain(concurrent.find(result => result.status !== 201)?.status);

  const memberships = await testPool().query(
    "SELECT m.organization_id, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id WHERE u.email = $1",
    [email],
  );
  expect(memberships.rows).toEqual([{ organization_id: orgB, role: "viewer" }]);
  const accepted = await testPool().query(
    "SELECT entity_id FROM audit_events WHERE action = 'organization.invitation_accepted' AND entity_id = ANY($1::uuid[])",
    [[original.body.invitationId, replacement.body.invitationId]],
  );
  expect(accepted.rows).toEqual([{ entity_id: replacement.body.invitationId }]);
});
