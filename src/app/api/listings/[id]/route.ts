import { z } from "zod";
import {
  clientFor,
  currentUser,
  demoModeError,
  isUuid,
  getProfile,
  jsonError,
  supabaseConfigured,
  toApiListing,
  type ListingRow,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

// In this Next.js version params is a Promise and must be awaited.
type Ctx = { params: Promise<{ id: string }> };

const notFound = () => jsonError(404, "Listing not found");

/**
 * GET /api/listings/:id  (token optional)
 * RLS lets guests see approved listings only; the owner also sees their own drafts.
 * 404 when the listing does not exist or the caller may not see it.
 */
export async function GET(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const auth = await currentUser(req);
  const { data, error } = await clientFor(auth?.token)
    .from("listings")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) return jsonError(500, "Could not load listing", error.message);
  if (!data) return notFound();
  return Response.json(toApiListing(data as ListingRow));
}

const UpdateListing = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().max(2000),
    priceInr: z.number().min(0),
    stock: z.number().int().min(0),
  })
  .partial()
  .strict() // unknown keys (e.g. "status") are a 400, not silently ignored
  .refine((b) => Object.keys(b).length > 0, "Send at least one field");

/**
 * PATCH /api/listings/:id  (token required, owner only, draft only)
 * Body: any of title, description, priceInr, stock.
 * 400 bad body, 401 no token, 403 not yours, 404 not found, 409 not a draft.
 */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const parsed = UpdateListing.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid update", parsed.error.issues);
  const body = parsed.data;

  // Read first, so we can tell 404 / 403 / 409 apart (RLS alone would just update 0 rows).
  const db = clientFor(auth.token);
  const { data: current, error: readError } = await db
    .from("listings")
    .select("seller_id, status")
    .eq("id", id)
    .maybeSingle();
  if (readError) return jsonError(500, "Could not load listing", readError.message);
  if (!current) return notFound();
  if (current.seller_id !== auth.user.id) return jsonError(403, "Not your listing");
  if (current.status !== "draft") return jsonError(409, "Only draft listings can be edited");

  // camelCase API fields → snake_case DB columns (only the ones that were sent).
  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) patch.title = body.title;
  if (body.description !== undefined) patch.description = body.description;
  if (body.priceInr !== undefined) patch.price_inr = body.priceInr;
  if (body.stock !== undefined) patch.stock = body.stock;

  const { data, error } = await db
    .from("listings")
    .update(patch)
    .eq("id", id)
    .eq("status", "draft") // guards against the status changing since we read it
    .select()
    .maybeSingle();
  if (error) return jsonError(500, "Could not update listing", error.message);
  if (!data) return jsonError(409, "Only draft listings can be edited");
  return Response.json(toApiListing(data as ListingRow));
}

/**
 * DELETE /api/listings/:id  (token required, owner or admin)
 * Owner: any own listing except sold (RLS rule). Admin: any listing, logged in audit_log.
 * 204 deleted, 401 no token, 403 not yours, 404 not found, 409 wrong status.
 */
export async function DELETE(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const db = clientFor(auth.token);
  const { data: current, error: readError } = await db
    .from("listings")
    .select("seller_id, title, status")
    .eq("id", id)
    .maybeSingle();
  if (readError) return jsonError(500, "Could not load listing", readError.message);
  if (!current) return notFound();

  // Who may delete:
  // - nobody, if the listing is part of an order (placed/paid/shipped/delivered)
  // - the owner: any of their listings except sold ones
  // - an admin: any listing without orders, and it is written to audit_log
  const isOwner = current.seller_id === auth.user.id;
  const profile = isOwner ? null : await getProfile(db, auth.user.id);
  const isAdmin = profile?.role === "admin";
  if (!isOwner && !isAdmin) return jsonError(403, "Not your listing");

  // Same check the RLS delete policy uses, called first to give a clear message.
  const { data: hasOrders, error: ordersError } = await db.rpc("listing_has_orders", { p_listing_id: id });
  if (ordersError) return jsonError(500, "Could not check orders", ordersError.message);
  if (hasOrders) return jsonError(409, "This artwork is part of an order, so it can't be deleted. Pause it instead.");

  // RLS does not raise an error for a refused delete; it just deletes 0 rows.
  // Asking for the deleted ids back lets us see that and answer 409.
  const { data: deleted, error } = await db.from("listings").delete().eq("id", id).select("id");
  if (error) return jsonError(500, "Could not delete listing", error.message);
  if (deleted.length === 0) return jsonError(409, "Sold listings can't be deleted");

  if (isAdmin) {
    const { error: auditError } = await db.from("audit_log").insert({
      admin_id: auth.user.id,
      admin_name: profile!.name,
      action: "delete_listing",
      target_type: "listing",
      target_id: id,
      note: `Deleted "${current.title}" (was ${current.status})`,
    });
    if (auditError) {
      return jsonError(500, "Listing was deleted but the audit log entry failed", auditError.message);
    }
  }
  return new Response(null, { status: 204 });
}
