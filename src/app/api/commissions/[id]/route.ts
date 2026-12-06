import { mapCommission } from "@/lib/supabase/mappers";
import {
  clientFor,
  currentUser,
  demoModeError,
  isUuid,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/commissions/:id  (token required)
 * RLS "commissions read": the buyer, the assigned artist or an admin. Others get 404.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Commission not found");

  const { data, error } = await clientFor(auth.token)
    .from("commissions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) return jsonError(500, "Could not load commission", error.message);
  if (!data) return jsonError(404, "Commission not found");
  return Response.json(mapCommission(data));
}
