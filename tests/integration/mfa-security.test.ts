import {afterAll,beforeAll,expect,it} from "vitest";
import {
  call,closeDatabases,loadHandlers,resetDatabase,seedActors,
  STRONG_PASSWORD,testPool,type Actors,type Handlers,
} from "./harness";
import {totpAt,matchedTotpCounter} from "@/server/mfa";
import * as mfaSetup from "@/app/api/auth/mfa/setup/route";
import * as mfaVerify from "@/app/api/auth/mfa/verify/route";
import * as inventory from "@/app/api/inventory/route";

const pathSetup="/api/auth/mfa/setup";
const pathVerify="/api/auth/mfa/verify";
const pathLogin="/api/auth/login";
const originalKey=process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
const originalRequired=process.env.CLOUDFORGE_MFA_REQUIRED;
let h:Handlers;
let actors:Actors;
let secret="";
let enrolledCounter=0;
let normalCookie:string|null=null;
let codes:string[]=[];
let replacementCodes:string[]=[];
const login=(mfaCode?:string,password=STRONG_PASSWORD)=>call(h.login.POST,{
  method:"POST",path:pathLogin,body:{
    email:actors.admin.email,password,...(mfaCode?{mfaCode}:{}),
  },
});
const start=(password:string)=>call(mfaSetup.POST,{
  method:"POST",path:pathSetup,cookie:actors.admin.cookie,body:{password},
});
const confirm=(code:string)=>call(mfaVerify.POST,{
  method:"POST",path:pathVerify,cookie:actors.admin.cookie,body:{code},
});

beforeAll(async()=>{
  await resetDatabase();
  h=await loadHandlers();
  actors=await seedActors(h);
  process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY="ab".repeat(32);
});
afterAll(async()=>{
  if(originalKey===undefined)delete process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
  else process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY=originalKey;
  if(originalRequired===undefined)delete process.env.CLOUDFORGE_MFA_REQUIRED;
  else process.env.CLOUDFORGE_MFA_REQUIRED=originalRequired;
  await closeDatabases();
});

it("rejects MFA enrollment from an unauthenticated or cross-origin request",async()=>{
  const noUser=await call(mfaSetup.POST,{
    method:"POST",path:pathSetup,body:{password:STRONG_PASSWORD},
  });
  expect(noUser.status).toBe(401);
  const wrongOrigin=await call(mfaSetup.POST,{
    method:"POST",path:pathSetup,cookie:actors.admin.cookie,
    origin:"https://untrusted.example.test",body:{password:STRONG_PASSWORD},
  });
  expect(wrongOrigin.status).toBe(403);
  const badPassword=await start("wrong-password");
  expect(badPassword.status).toBe(401);
});

it("enforces setup for commercial operations while letting existing users enroll",async()=>{
  process.env.CLOUDFORGE_MFA_REQUIRED="true";
  const blocked=await call(inventory.GET,{
    path:"/api/inventory",cookie:actors.admin.cookie,
  });
  expect(blocked.status).toBe(403);
  expect(blocked.body.code).toBe("MFA_SETUP_REQUIRED");
  const setup=await start(STRONG_PASSWORD);
  expect(setup.status).toBe(200);
  secret=String(setup.body.secret);
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  expect(setup.body.otpauthUrl).toContain("otpauth://totp/");
  const stored=await testPool().query<{mfa_pending_secret_encrypted:string}>(
    "SELECT mfa_pending_secret_encrypted FROM users WHERE id=$1",[actors.admin.id],
  );
  expect(stored.rows[0].mfa_pending_secret_encrypted).not.toContain(secret);
  const incorrect=await confirm("000000"===totpAt(secret,Math.floor(Date.now()/30000))?"111111":"000000");
  expect(incorrect.status).toBe(401);
  enrolledCounter=Math.floor(Date.now()/30000);
  const good=await confirm(totpAt(secret,enrolledCounter));
  expect(good.status).toBe(200);
  codes=good.body.recoveryCodes as string[];
  expect(codes).toHaveLength(10);
  expect(new Set(codes).size).toBe(10);
  expect(codes.every(code=>/^[A-Za-z0-9_-]{24}$/.test(code))).toBe(true);
  const storedCodes=await testPool().query<{code_hash:string}>(
    "SELECT code_hash FROM user_mfa_recovery_codes WHERE user_id=$1",
    [actors.admin.id],
  );
  expect(storedCodes.rows).toHaveLength(10);
  expect(storedCodes.rows.some(row=>codes.includes(row.code_hash))).toBe(false);
  const revoked=await call(inventory.GET,{
    path:"/api/inventory",cookie:actors.admin.cookie,
  });
  expect(revoked.status).toBe(401);
});

it("requires an MFA code before issuing a login cookie and rejects incorrect codes",async()=>{
  const without=await login();
  expect(without.status).toBe(401);
  expect(without.body.code).toBe("MFA_REQUIRED");
  expect(without.sessionCookie).toBeNull();
  const wrong=await login("123456"===totpAt(secret,Math.floor(Date.now()/30000))?"654321":"123456");
  expect(wrong.status).toBe(401);
  expect(wrong.sessionCookie).toBeNull();
  const enrollmentReplay=await login(totpAt(secret,enrolledCounter));
  expect(enrollmentReplay.status).toBe(401);
  const withCode=await login(totpAt(secret,Math.floor(Date.now()/30000)+1));
  normalCookie=withCode.sessionCookie;
  expect(withCode.status).toBe(200);
  expect(withCode.body.user.mfaEnabled).toBe(true);
  expect(withCode.sessionCookie).toBeTruthy();
  const authorized=await call(inventory.GET,{
    path:"/api/inventory",cookie:withCode.sessionCookie,
  });
  expect(authorized.status).toBe(200);
});

it("rejects reusing the same authenticator time-step code",async()=>{
  const stored=await testPool().query<{mfa_last_counter:string}>("SELECT mfa_last_counter::text FROM users WHERE id=$1",[actors.admin.id]);
  const replay=await login(totpAt(secret,Number(stored.rows[0].mfa_last_counter)));
  expect(replay.status).toBe(401);
  expect(replay.sessionCookie).toBeNull();
});

it("consumes recovery codes exactly once without storing plaintext",async()=>{
  const first=await login(codes[0]);
  expect(first.status).toBe(200);
  expect(first.sessionCookie).toBeTruthy();
  const repeated=await login(codes[0]);
  expect(repeated.status).toBe(401);
  const second=await login(codes[1]);
  expect(second.status).toBe(200);
  const remaining=await testPool().query<{count:number}>(
    "SELECT count(*)::int AS count FROM user_mfa_recovery_codes WHERE user_id=$1 AND consumed_at IS NULL",
    [actors.admin.id],
  );
  expect(remaining.rows[0].count).toBe(8);
});

it("replaces a lost MFA device ONLY from a one-use-recovery-authenticated session",async()=>{
  expect(matchedTotpCounter(secret,totpAt(secret,100),100,100*30*1000)).toBeNull();
  expect(matchedTotpCounter(secret,totpAt(secret,100),-1,(100+6)*30*1000)).toBeNull();
  expect(normalCookie).toBeTruthy();
  const forbidden=await call(mfaSetup.POST,{
    method:"POST",path:pathSetup,cookie:normalCookie,
    body:{password:STRONG_PASSWORD},
  });
  expect(forbidden.status).toBe(409);
  const recovered=await login(codes[2]);
  expect(recovered.status).toBe(200);
  expect(recovered.body.user.mfaRecoveryAuthenticated).toBe(true);
  const replacement=await call(mfaSetup.POST,{
    method:"POST",path:pathSetup,cookie:recovered.sessionCookie,
    body:{password:STRONG_PASSWORD},
  });
  expect(replacement.status).toBe(200);
  const replacementSecret=String(replacement.body.secret);
  expect(replacementSecret).toMatch(/^[A-Z2-7]{32}$/);
  expect(replacementSecret).not.toBe(secret);
  const unauthorizedCompletion=await call(mfaVerify.POST,{
    method:"POST",path:pathVerify,cookie:normalCookie,
    body:{code:totpAt(replacementSecret,Math.floor(Date.now()/30000))},
  });
  expect(unauthorizedCompletion.status).toBe(403);
  expect(unauthorizedCompletion.body.code).toBe("MFA_RECOVERY_REQUIRED");
  const completed=await call(mfaVerify.POST,{
    method:"POST",path:pathVerify,cookie:recovered.sessionCookie,
    body:{code:totpAt(replacementSecret,Math.floor(Date.now()/30000))},
  });
  expect(completed.status).toBe(200);
  replacementCodes=completed.body.recoveryCodes as string[];
  expect(replacementCodes).toHaveLength(10);
  expect(new Set(replacementCodes).size).toBe(10);
  const oldSession=await call(inventory.GET,{
    path:"/api/inventory",cookie:recovered.sessionCookie,
  });
  expect(oldSession.status).toBe(401);
  const oldCode=await login(codes[3]);
  expect(oldCode.status).toBe(401);
  const newRecovery=await login(replacementCodes[0]);
  expect(newRecovery.status).toBe(200);
  expect(newRecovery.body.user.mfaRecoveryAuthenticated).toBe(true);
  const passwordOnly=await login();
  expect(passwordOnly.status).toBe(401);
});

it("preserves a recovery code until a session can be issued and records successful use in that organization",async()=>{
  const organizationId=(await testPool().query(
    "SELECT organization_id FROM organization_memberships WHERE user_id=$1",[actors.admin.id],
  )).rows[0].organization_id;
  await testPool().query("UPDATE organizations SET status='suspended' WHERE id=$1",[organizationId]);
  try {
    expect(await login(replacementCodes[1])).toMatchObject({
      status:403,body:{code:"NO_ACTIVE_ORGANIZATION"},sessionCookie:null,
    });
  } finally {
    await testPool().query("UPDATE organizations SET status='active' WHERE id=$1",[organizationId]);
  }
  const attempts=await Promise.all([login(replacementCodes[1]),login(replacementCodes[1])]);
  expect(attempts.map(attempt=>attempt.status).sort()).toEqual([200,401]);
  const events=await testPool().query(
    "SELECT organization_id FROM audit_events WHERE actor_user_id=$1 AND action='auth.mfa_recovery_used'",
    [actors.admin.id],
  );
  expect(events.rows).toHaveLength(5);
  expect(events.rows.every(event=>event.organization_id===organizationId)).toBe(true);
});

it("MFA encryption must be configured; missing key fails closed",async()=>{
  process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY="";
  const denied=await login("123456");
  expect(denied.status).toBe(503);
  expect(denied.sessionCookie).toBeNull();
  process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY="ab".repeat(32);
});

it("rate limits recovery-code authentication and accepts a saved code when the lock expires",async()=>{
  expect((await login(replacementCodes[2])).status).toBe(200);
  for(let attempt=1;attempt<=8;attempt++) {
    const rejected=await login("x".repeat(24));
    expect(rejected.status).toBe(attempt===8?429:401);
    expect(rejected.sessionCookie).toBeNull();
  }
  expect(await login(replacementCodes[3])).toMatchObject({status:429,sessionCookie:null});
  await testPool().query("UPDATE auth_login_attempts SET blocked_until=now()-interval '1 second'");
  expect((await login(replacementCodes[3])).status).toBe(200);
});

it("recovers authenticator access with a saved recovery code after losing the encryption key",async()=>{
  const oldKey=process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
  process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY="cd".repeat(32);
  try {
    expect(await login("123456")).toMatchObject({
      status:503,body:{code:"MFA_DECRYPTION_FAILED"},sessionCookie:null,
    });
    const recovered=await login(replacementCodes[4]);
    expect(recovered).toMatchObject({status:200,body:{user:{mfaRecoveryAuthenticated:true}}});
    const setup=await call(mfaSetup.POST,{
      method:"POST",path:pathSetup,cookie:recovered.sessionCookie,body:{password:STRONG_PASSWORD},
    });
    expect(setup.status).toBe(200);
    const reenrolled=await call(mfaVerify.POST,{
      method:"POST",path:pathVerify,cookie:recovered.sessionCookie,
      body:{code:totpAt(setup.body.secret,Math.floor(Date.now()/30000))},
    });
    expect(reenrolled.status).toBe(200);
    expect((await login(reenrolled.body.recoveryCodes[0])).status).toBe(200);
    expect((await login(replacementCodes[5])).status).toBe(401);
  } finally {
    if(oldKey===undefined)delete process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
    else process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY=oldKey;
  }
});
