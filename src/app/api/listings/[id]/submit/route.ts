import {
  clientFor,
  currentUser,
  demoModeError,
  historyEvent,
  isUuid,
  jsonError,
  supabaseConfigured,
  toApiListing,
  type ListingRow,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/listings/:id/submit  (token required, owner only)
 * Sends a draft for admin review: draft → pending, recorded in status_history.
 * 200 listing, 401 no token, 403 not yours, 404 not found, 409 not a draft.
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Listing not found");

  const db = clientFor(auth.token);
  const { data: current, error: readError } = await db
    .from("listings")
    .select("seller_id, status, status_history")
    .eq("id", id)
    .maybeSingle();
  if (readError) return jsonError(500, "Could not load listing", readError.message);
  if (!current) return jsonError(404, "Listing not found");
  if (current.seller_id !== auth.user.id) return jsonError(403, "Not your listing");
  if (current.status !== "draft") return jsonError(409, "Only draft listings can be submitted");

  const { data, error } = await db
    .from("listings")
    .update({
      status: "pending",
      status_history: [...(current.status_history ?? []), historyEvent("pending", auth.user.id)],
    })
    .eq("id", id)
    .eq("status", "draft") // only if it is still a draft right now
    .select()
    .maybeSingle();
  if (error) return jsonError(500, "Could not submit listing", error.message);
  if (!data) return jsonError(409, "Only draft listings can be submitted");
  return Response.json(toApiListing(data as ListingRow));
}
