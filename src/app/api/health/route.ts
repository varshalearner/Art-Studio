import { supabaseConfigured } from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

/**
 * GET /api/health → 200 { ok: true, supabase: true|false }
 * "supabase" only says whether the keys are set; no values are returned.
 */
export function GET() {
  return Response.json({ ok: true, supabase: supabaseConfigured() });
}
