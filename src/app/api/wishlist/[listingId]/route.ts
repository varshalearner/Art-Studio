import {
  clientFor,
  currentUser,
  demoModeError,
  isUuid,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ listingId: string }> };

/**
 * DELETE /api/wishlist/:listingId  (token required)
 * 204 removed, 401 no token, 404 not in your wishlist.
 */
export async function DELETE(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { listingId } = await params;
  if (!isUuid(listingId)) return jsonError(404, "Not in your wishlist");

  const { data, error } = await clientFor(auth.token)
    .from("wishlists")
    .delete()
    .eq("user_id", auth.user.id)
    .eq("listing_id", listingId)
    .select("listing_id"); // returns the deleted rows, so we can tell "nothing to delete"
  if (error) return jsonError(500, "Could not remove from wishlist", error.message);
  if (data.length === 0) return jsonError(404, "Not in your wishlist");
  return new Response(null, { status: 204 });
}
