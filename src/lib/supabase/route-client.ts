// Helpers for the small REST API under /api (used by Postman and API tests).
// Every request runs with the CALLER's own token and the public anon key, so the
// Row Level Security rules in supabase/schema.sql decide what they can see or
// change. The service role key is never used here.
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { z } from "zod";

/** False in demo mode (no Supabase keys in the environment). */
export function supabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/** Supabase client that acts as the caller (when a token is given) or as a guest. */
export function clientFor(token?: string | null): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // A server route has no browser storage: don't save or refresh sessions.
      auth: { persistSession: false, autoRefreshToken: false },
      // Sending the user's JWT makes auth.uid() inside RLS policies equal the caller.
      global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    }
  );
}

/** Reads "Authorization: Bearer <token>" from the request, or null. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const [scheme, token] = header.trim().split(/\s+/);
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

/** The logged-in user for this request, or null when the token is missing or invalid. */
export async function currentUser(req: Request): Promise<{ user: User; token: string } | null> {
  const token = bearerToken(req);
  if (!token) return null;
  // getUser asks Supabase Auth to verify the token (signature + expiry).
  const { data, error } = await clientFor(token).auth.getUser(token);
  if (error || !data.user) return null;
  return { user: data.user, token };
}

/** The columns of public.listings that the API exposes (snake_case, as in Postgres). */
export interface ListingRow {
  id: string;
  slug: string;
  seller_id: string;
  title: string;
  description: string;
  category: string;
  medium: string;
  kind: "physical" | "digital";
  price_inr: number | string; // numeric columns can arrive as strings
  stock: number;
  status: string;
  status_history?: unknown[];
  created_at: string;
  updated_at: string;
}

/** The ONE place where DB rows (snake_case) become API objects (camelCase). */
export function toApiListing(row: ListingRow) {
  return {
    id: row.id,
    slug: row.slug,
    sellerId: row.seller_id,
    title: row.title,
    description: row.description,
    category: row.category,
    medium: row.medium,
    kind: row.kind,
    priceInr: Number(row.price_inr),
    stock: row.stock,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every error response has the same shape: { error, details? }. */
export function jsonError(status: number, error: string, details?: unknown) {
  return Response.json(details === undefined ? { error } : { error, details }, { status });
}

/** Shared 503 for demo mode, so each route starts with one short line. */
export const demoModeError = () => jsonError(503, "Supabase is not configured (demo mode)");

/** Postgres error codes the routes react to. */
export const PG = {
  RLS_DENIED: "42501", // insufficient privilege: an RLS "with check" refused the row
  UNIQUE: "23505", // unique / primary key violation: the row already exists
  RAISED: "P0001", // "raise exception" inside one of our triggers
} as const;

/** A malformed id can never match a row, so the routes treat it as "not found". */
export const isUuid = (id: string) => z.uuid().safeParse(id).success;

/** Who is calling, from public.profiles (readable by everyone under RLS). */
export async function getProfile(db: SupabaseClient, userId: string) {
  const { data } = await db.from("profiles").select("name, role").eq("id", userId).maybeSingle();
  return data as { name: string; role: "user" | "admin" } | null;
}

// Same values as ArtCategory / ArtMedium in src/types.ts.
export const CATEGORIES = ["painting", "sketch", "digital", "portrait", "abstract", "landscape", "still_life"] as const;
export const MEDIUMS = ["oil", "acrylic", "watercolor", "pencil", "charcoal", "ink", "digital", "mixed_media"] as const;

/** One entry in a jsonb status_history / timeline array. */
export const historyEvent = (status: string, by?: string, note?: string) => ({
  status,
  at: new Date().toISOString(),
  ...(by ? { by } : {}),
  ...(note ? { note } : {}),
});
