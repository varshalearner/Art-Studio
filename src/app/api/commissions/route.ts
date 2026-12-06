import { z } from "zod";
import { siteConfig } from "@/config";
import { mapCommission } from "@/lib/supabase/mappers";
import {
  MEDIUMS,
  clientFor,
  currentUser,
  demoModeError,
  historyEvent,
  jsonError,
  supabaseConfigured,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

/**
 * GET /api/commissions  (token required)
 * 200 [commission]: commissions the caller requested, newest first.
 */
export async function GET(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const { data, error } = await clientFor(auth.token)
    .from("commissions")
    .select("*")
    .eq("buyer_id", auth.user.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return jsonError(500, "Could not load commissions", error.message);
  return Response.json(data.map(mapCommission));
}

const CreateCommission = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().trim().max(4000).default(""),
    medium: z.enum(MEDIUMS).default("oil"),
    size: z.string().trim().max(60).default(""),
    budgetMinInr: z.number().min(0),
    budgetMaxInr: z.number().min(0),
  })
  .refine((b) => b.budgetMinInr <= b.budgetMaxInr, {
    message: "budgetMaxInr must be greater than or equal to budgetMinInr",
    path: ["budgetMaxInr"],
  });

/**
 * POST /api/commissions  (token required)
 * Creates a commission request with status 'submitted'.
 * 201 commission, 400 bad body, 401 no token.
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const parsed = CreateCommission.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid commission", parsed.error.issues);
  const body = parsed.data;

  const { data, error } = await clientFor(auth.token)
    .from("commissions")
    .insert({
      buyer_id: auth.user.id, // RLS "commissions insert": buyer_id must be the caller
      title: body.title,
      description: body.description,
      medium: body.medium,
      size: body.size,
      budget_min_inr: body.budgetMinInr,
      budget_max_inr: body.budgetMaxInr,
      status: "submitted",
      deposit_percent: siteConfig.commissionDepositPercent,
      timeline: [historyEvent("submitted", auth.user.id)],
    })
    .select()
    .single();
  if (error) return jsonError(500, "Could not create commission", error.message);
  return Response.json(mapCommission(data), { status: 201 });
}
