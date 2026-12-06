import { mapOrder } from "@/lib/supabase/mappers";
import {
  clientFor,
  currentUser,
  demoModeError,
  historyEvent,
  isUuid,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/orders/:id/cancel  (token required, buyer only)
 * Only an order that is still 'placed' (not paid yet) can be cancelled.
 * 200 order, 401 no token, 403 not the buyer, 404 not found, 409 wrong status.
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Order not found");

  const db = clientFor(auth.token);
  const { data: current, error: readError } = await db
    .from("orders")
    .select("buyer_id, status, timeline")
    .eq("id", id)
    .maybeSingle();
  if (readError) return jsonError(500, "Could not load order", readError.message);
  if (!current) return jsonError(404, "Order not found");
  // Sellers and admins can read the order, but only the buyer may cancel it.
  if (current.buyer_id !== auth.user.id) return jsonError(403, "Only the buyer can cancel this order");
  if (current.status !== "placed") return jsonError(409, "Only orders with status 'placed' can be cancelled");

  const { data, error } = await db
    .from("orders")
    .update({
      status: "cancelled",
      timeline: [...(current.timeline ?? []), historyEvent("cancelled", auth.user.id, "Cancelled by buyer")],
    })
    .eq("id", id)
    .eq("status", "placed") // only if nobody changed the status since we read it
    .select()
    .maybeSingle();
  if (error) return jsonError(500, "Could not cancel order", error.message);
  if (!data) return jsonError(409, "Only orders with status 'placed' can be cancelled");
  return Response.json(mapOrder(data));
}
