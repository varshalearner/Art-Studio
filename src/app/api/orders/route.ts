import { z } from "zod";
import { siteConfig } from "@/config";
import { countryToRegion } from "@/lib/regions";
import { mapOrder } from "@/lib/supabase/mappers";
import {
  clientFor,
  currentUser,
  demoModeError,
  historyEvent,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";
import type { OrderItem } from "@/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/orders  (token required)
 * 200 [order]: the caller's orders as a buyer, newest first.
 */
export async function GET(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const { data, error } = await clientFor(auth.token)
    .from("orders")
    .select("*")
    .eq("buyer_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return jsonError(500, "Could not load orders", error.message);
  return Response.json(data.map(mapOrder));
}

const Address = z.object({
  fullName: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  postalCode: z.string().trim().min(1).max(20),
  country: z.string().trim().min(1).max(60),
  phone: z.string().trim().min(5).max(30),
});

// Only listingId + qty are read from each item, and only items + shippingAddress
// from the body. zod drops every other key, so a client-sent price, total or
// status never reaches the database.
const CreateOrder = z.object({
  items: z
    .array(z.object({ listingId: z.uuid(), qty: z.number().int().min(1).max(10) }))
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.listingId)).size === items.length, {
      message: "Each listing may appear only once",
    }),
  shippingAddress: Address.optional(),
});

type ListingForOrder = {
  id: string;
  seller_id: string;
  title: string;
  images: string[] | null;
  kind: "physical" | "digital";
  price_inr: number | string;
  stock: number;
  status: string;
  shipping_rates: { region: string; rateInr: number }[] | null;
};

/**
 * POST /api/orders  { items: [{ listingId, qty }], shippingAddress? }  (token required)
 * Prices come from the listings table; subtotal, shipping and total are computed here.
 * The order is always status 'placed' with payment_provider 'demo'.
 * 201 order; 400 bad body, listing not available, not enough stock, or no shipping to that country.
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const parsed = CreateOrder.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid order", parsed.error.issues);
  const { items, shippingAddress } = parsed.data;

  const db = clientFor(auth.token);
  const { data, error: readError } = await db
    .from("listings")
    .select("id, seller_id, title, images, kind, price_inr, stock, status, shipping_rates")
    .in("id", items.map((i) => i.listingId));
  if (readError) return jsonError(500, "Could not load listings", readError.message);
  const listings = data as ListingForOrder[];

  // Check every item and build the order lines from DB values only.
  const lines: OrderItem[] = [];
  for (const item of items) {
    const listing = listings.find((l) => l.id === item.listingId);
    if (!listing || listing.status !== "approved") {
      return jsonError(400, "Listing is not available to buy", { listingId: item.listingId });
    }
    if (listing.seller_id === auth.user.id) {
      return jsonError(400, "You cannot buy your own listing", { listingId: item.listingId });
    }
    if (listing.kind === "physical" && item.qty > listing.stock) {
      return jsonError(400, "Not enough stock", { listingId: item.listingId, stock: listing.stock });
    }
    lines.push({
      listingId: listing.id,
      sellerId: listing.seller_id,
      title: listing.title,
      image: listing.images?.[0] ?? "",
      kind: listing.kind,
      priceInr: Number(listing.price_inr),
      qty: item.qty,
    });
  }

  // Shipping: same rule as the checkout page, one rate per physical artwork for the buyer's region.
  let shippingInr = 0;
  const physical = listings.filter((l) => l.kind === "physical");
  if (physical.length > 0) {
    if (!shippingAddress) return jsonError(400, "shippingAddress is required for physical artwork");
    const region = countryToRegion(shippingAddress.country);
    for (const listing of physical) {
      const rate = listing.shipping_rates?.find((r) => r.region === region);
      if (!rate) return jsonError(400, "This artwork does not ship to that country", { listingId: listing.id });
      shippingInr += Number(rate.rateInr);
    }
  }

  const subtotalInr = lines.reduce((sum, line) => sum + line.priceInr * line.qty, 0);
  const totalInr = subtotalInr + shippingInr;

  const { data: order, error } = await db
    .from("orders")
    .insert({
      buyer_id: auth.user.id, // RLS "orders insert": buyer_id must be the caller
      items: lines, // the seller_ids column is filled from items by a DB trigger
      shipping_address: shippingAddress ?? null,
      shipping_inr: shippingInr,
      subtotal_inr: subtotalInr,
      total_inr: totalInr,
      display_currency: "INR",
      display_total: totalInr,
      commission_percent: siteConfig.platformCommissionPercent,
      status: "placed",
      payment_provider: "demo",
      timeline: [historyEvent("placed")],
    })
    .select()
    .single();
  if (error) return jsonError(500, "Could not place order", error.message);
  return Response.json(mapOrder(order), { status: 201 });
}
