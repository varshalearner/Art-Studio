import { z } from "zod";
import { slugify, uid } from "@/lib/utils";
import {
  CATEGORIES,
  MEDIUMS,
  PG,
  clientFor,
  currentUser,
  demoModeError,
  historyEvent,
  jsonError,
  supabaseConfigured,
  toApiListing,
  type ListingRow,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

/** Turns "?limit=" into a number between 1 and 100 (default 20). */
function parseLimit(value: string | null): number {
  const n = Math.trunc(Number(value));
  if (!value || !Number.isFinite(n) || n < 1) return 20;
  return Math.min(n, 100);
}

/** Escapes the LIKE wildcards so a search for "50%" means the text "50%". */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * GET /api/listings            → approved listings (public, no token needed)
 * GET /api/listings?mine=true  → the caller's own listings, any status (401 without token)
 * Optional: ?limit=20 (max 100), ?search=<title text>, ?category=painting
 */
export async function GET(req: Request) {
  if (!supabaseConfigured()) return demoModeError();

  const params = new URL(req.url).searchParams;
  const mine = params.get("mine") === "true";
  const search = params.get("search")?.trim();
  const category = params.get("category")?.trim();

  let query;
  if (mine) {
    const auth = await currentUser(req);
    if (!auth) return jsonError(401, "Login required");
    query = clientFor(auth.token).from("listings").select("*").eq("seller_id", auth.user.id);
  } else {
    query = clientFor().from("listings").select("*").eq("status", "approved");
  }

  if (search) query = query.ilike("title", `%${escapeLike(search)}%`);
  if (category) query = query.eq("category", category);

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(parseLimit(params.get("limit")));
  if (error) return jsonError(500, "Could not load listings", error.message);
  return Response.json((data as ListingRow[]).map(toApiListing));
}

const CreateListing = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().max(2000).default(""),
  priceInr: z.number().min(0),
  category: z.enum(CATEGORIES).default("painting"),
  medium: z.enum(MEDIUMS).default("oil"),
  kind: z.enum(["physical", "digital"]).default("physical"),
  stock: z.number().int().min(0).default(1),
});

/**
 * POST /api/listings  (token required, account must be a seller)
 * Creates a DRAFT listing owned by the caller. 201 + the listing.
 * 400 bad body, 401 no/invalid token, 403 not a seller (RLS refuses).
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return demoModeError();

  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const parsed = CreateListing.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid listing", parsed.error.issues);
  const body = parsed.data;

  const { data, error } = await clientFor(auth.token)
    .from("listings")
    .insert({
      slug: `${slugify(body.title)}-${uid().slice(0, 6)}`,
      seller_id: auth.user.id,
      title: body.title,
      description: body.description,
      price_inr: body.priceInr,
      category: body.category,
      medium: body.medium,
      kind: body.kind,
      stock: body.stock,
      status: "draft",
      status_history: [historyEvent("draft", auth.user.id)],
    })
    .select()
    .single();

  if (error) {
    // The "listings seller insert" policy refuses non-sellers and suspended sellers.
    if (error.code === PG.RLS_DENIED) return jsonError(403, "This account is not allowed to sell");
    return jsonError(500, "Could not create listing", error.message);
  }
  return Response.json(toApiListing(data as ListingRow), { status: 201 });
}
