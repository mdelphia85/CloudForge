import "server-only";
import { NextResponse } from "next/server";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function errorResponse(error: unknown): NextResponse {
  const headers = { "Cache-Control": "no-store" };
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers });
  }

  console.error("Unhandled API error.");
  return NextResponse.json(
    { error: "The request could not be completed.", code: "INTERNAL_ERROR" },
    { status: 500, headers },
  );
}

export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    throw new HttpError(403, "INVALID_ORIGIN", "Request origin was rejected.");
  }

  const configured = process.env.APP_ORIGIN;
  let expected: string;
  if (configured !== undefined) {
    let url: URL;
    try {
      url = new URL(configured);
    } catch {
      throw new HttpError(503, "INVALID_ORIGIN_CONFIGURATION", "APP_ORIGIN must be a canonical HTTP or HTTPS origin.");
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || configured !== url.origin) {
      throw new HttpError(503, "INVALID_ORIGIN_CONFIGURATION", "APP_ORIGIN must be a canonical HTTP or HTTPS origin.");
    }
    expected = url.origin;
  } else {
    if (process.env.NODE_ENV === "production") {
      throw new HttpError(503, "INVALID_ORIGIN_CONFIGURATION", "APP_ORIGIN must be configured in production.");
    }
    expected = new URL(request.url).origin;
  }
  if (origin !== expected) {
    throw new HttpError(403, "INVALID_ORIGIN", "Request origin was rejected.");
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const maximumBytes = 65_536;
  const tooLarge = () => new HttpError(413, "BODY_TOO_LARGE", "Request body exceeds the 64 KB limit.");
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) throw tooLarge();
  const unreadable = () => new HttpError(400, "INVALID_BODY", "Unable to read request body.");
  if (request.bodyUsed) throw unreadable();

  let body = "";
  let size = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    reader = request.body?.getReader();
    const decoder = new TextDecoder();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        // Stop pulling data. Sending the denial does not depend on transport cleanup.
        void reader.cancel().catch(() => undefined);
        break;
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } catch {
    throw unreadable();
  } finally {
    reader?.releaseLock();
  }
  if (size > maximumBytes) throw tooLarge();

  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "INVALID_BODY", "Request body must be a JSON object.");
  }
  return value as Record<string, unknown>;
}
