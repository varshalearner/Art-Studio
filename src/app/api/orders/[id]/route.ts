import { mapOrder } from "@/lib/supabase/mappers";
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
 * GET /api/orders/:id  (token required)
 * RLS "orders read" lets the buyer, a seller in the order, or an admin see it.
 * Everyone else gets 404, so they can't even learn that the order exists.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Order not found");

  const { data, error } = await clientFor(auth.token).from("orders").select("*").eq("id", id).maybeSingle();
  if (error) return jsonError(500, "Could not load order", error.message);
  if (!data) return jsonError(404, "Order not found");
  return Response.json(mapOrder(data));
}
