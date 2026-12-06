import { z } from "zod";
import {
  PG,
  clientFor,
  currentUser,
  demoModeError,
  jsonError,
  supabaseConfigured,
  toApiListing,
  type ListingRow,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

/**
 * GET /api/wishlist  (token required)
 * 200 [{ listingId, addedAt, listing }]. "listing" is null when the caller can
 * no longer see it (e.g. the seller paused it), because RLS hides the row.
 */
export async function GET(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  // "listing:listings(*)" joins the listings table through the foreign key.
  const { data, error } = await clientFor(auth.token)
    .from("wishlists")
    .select("listing_id, created_at, listing:listings(*)")
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false });
  if (error) return jsonError(500, "Could not load wishlist", error.message);

  const rows = data as unknown as { listing_id: string; created_at: string; listing: ListingRow | null }[];
  return Response.json(
    rows.map((r) => ({
      listingId: r.listing_id,
      addedAt: r.created_at,
      listing: r.listing ? toApiListing(r.listing) : null,
    }))
  );
}

const AddToWishlist = z.object({ listingId: z.uuid() });

/**
 * POST /api/wishlist  { listingId }  (token required)
 * 201 { listingId, addedAt }, 400 bad body, 401 no token, 404 listing not found, 409 already there.
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const parsed = AddToWishlist.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid body", parsed.error.issues);
  const { listingId } = parsed.data;

  const db = clientFor(auth.token);
  const { data: listing } = await db.from("listings").select("id").eq("id", listingId).maybeSingle();
  if (!listing) return jsonError(404, "Listing not found");

  const { data, error } = await db
    .from("wishlists")
    .insert({ user_id: auth.user.id, listing_id: listingId })
    .select("listing_id, created_at")
    .single();
  if (error) {
    // (user_id, listing_id) is the primary key, so a second insert is a unique violation.
    if (error.code === PG.UNIQUE) return jsonError(409, "Already in your wishlist");
    return jsonError(500, "Could not add to wishlist", error.message);
  }
  return Response.json({ listingId: data.listing_id, addedAt: data.created_at }, { status: 201 });
}
