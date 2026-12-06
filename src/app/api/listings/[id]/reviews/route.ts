import { z } from "zod";
import { mapReview } from "@/lib/supabase/mappers";
import {
  PG,
  clientFor,
  currentUser,
  demoModeError,
  getProfile,
  isUuid,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** True when the caller may see this listing (RLS decides: approved, own, or admin). */
async function listingVisible(db: SupabaseClient, id: string) {
  const { data } = await db.from("listings").select("id").eq("id", id).maybeSingle();
  return Boolean(data);
}

/**
 * GET /api/listings/:id/reviews  (public)
 * 200 [review], 404 when the listing does not exist.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Listing not found");

  const auth = await currentUser(req);
  const db = clientFor(auth?.token);
  if (!(await listingVisible(db, id))) return jsonError(404, "Listing not found");

  const { data, error } = await db
    .from("reviews")
    .select("*")
    .eq("listing_id", id)
    .order("created_at", { ascending: false });
  if (error) return jsonError(500, "Could not load reviews", error.message);
  return Response.json(data.map(mapReview));
}

const CreateReview = z.object({
  orderId: z.uuid(),
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().max(2000).default(""),
});

/**
 * POST /api/listings/:id/reviews  { orderId, rating, text }  (token required)
 * The DB trigger review_requires_purchase only allows a review for a paid
 * (paid / shipped / delivered) order of yours that contains this listing.
 * 201 review, 400 bad body, 401 no token, 403 no paid order, 404 listing, 409 already reviewed.
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Listing not found");

  const parsed = CreateReview.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid review", parsed.error.issues);
  const body = parsed.data;

  const db = clientFor(auth.token);
  if (!(await listingVisible(db, id))) return jsonError(404, "Listing not found");
  const profile = await getProfile(db, auth.user.id);

  const { data, error } = await db
    .from("reviews")
    .insert({
      listing_id: id,
      order_id: body.orderId,
      buyer_id: auth.user.id,
      buyer_name: profile?.name ?? "",
      rating: body.rating,
      text: body.text,
    })
    .select()
    .single();

  if (error) {
    if (error.code === PG.RAISED || error.code === PG.RLS_DENIED) {
      return jsonError(403, "You can only review artwork from one of your paid orders", error.message);
    }
    if (error.code === PG.UNIQUE) return jsonError(409, "You have already reviewed this artwork");
    return jsonError(500, "Could not save review", error.message);
  }
  return Response.json(mapReview(data), { status: 201 });
}
