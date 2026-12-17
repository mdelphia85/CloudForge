import "server-only";
import { Pool, type PoolClient } from "pg";
import { activeOrganizationContext } from "@/server/tenant-context";

declare global {
  var cloudForgePool: Pool | undefined;
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const maxConnections = Number(process.env.DATABASE_POOL_SIZE ?? 10);
  if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 50) {
    throw new Error("DATABASE_POOL_SIZE must be an integer between 1 and 50.");
  }

  if (!globalThis.cloudForgePool) {
    const pool = new Pool({
      connectionString,
      max: maxConnections,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    pool.on("error", () => {
      console.error("Idle PostgreSQL connection failed.");
    });

    // Scoped one-off queries must use SET LOCAL inside their OWN transaction.
    // Never use a session-level SET on a pooled connection: tenant identifiers
    // could leak into the next unrelated request.
    globalThis.cloudForgePool = new Proxy(pool, {
      get(target, property) {
        if (property === "query") {
          return (...args: unknown[]) => {
            const org = activeOrganizationContext();
            if (!org) return Reflect.apply(target.query, target, args);
            return runTransaction(target, org.organizationId, client => Reflect.apply(client.query, client, args));
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  return globalThis.cloudForgePool;
}

async function runTransaction<T>(pool: Pool, organizationId: string | undefined, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let connectionError: Error | undefined;
  // The pool's idle error listener is detached while a client is checked out.
  // A dropped connection can emit an error after it rejects the query.
  const trackConnectionError = (error: Error) => { connectionError = error; };
  client.on("error", trackConnectionError);
  try {
    await client.query("BEGIN");
    if (organizationId) {
      // Reuse only the SQL plan, never the bound tenant ID or transaction state.
      await client.query({
        name: process.env.DATABASE_PREPARE_READS === "true" ? "cloudforge-transaction-tenant" : undefined,
        text: "SELECT set_config('cloudforge.organization_id',$1,true)",
        values: [organizationId],
      });
    }
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    if (!connectionError) {
      try {
        await client.query("ROLLBACK");
      } catch {
        connectionError = new Error("Database rollback failed.");
        console.error(connectionError.message);
      }
    }
    throw error;
  } finally {
    client.release(connectionError);
    client.removeListener("error", trackConnectionError);
  }
}

export function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  return runTransaction(getPool(), activeOrganizationContext()?.organizationId, work);
}
