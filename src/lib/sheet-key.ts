import "server-only";
import { createHash, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { db } from "./supabase";

// A sheet script's own key, separate from CRON_SECRET: only its SHA-256 is stored, in settings.<setting>.key_sha256.
export async function sheetKeyOk(request: NextRequest, setting: string) {
  const key = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!key) return false;
  const { data } = await db().from("settings").select("value").eq("key", setting).maybeSingle();
  const want = Buffer.from(String((data?.value as { key_sha256?: string } | null)?.key_sha256 ?? ""), "hex");
  const got = createHash("sha256").update(key).digest();
  return want.length === got.length && timingSafeEqual(want, got);
}
