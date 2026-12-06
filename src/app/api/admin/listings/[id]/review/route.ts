import { z } from "zod";
import {
  clientFor,
  currentUser,
  demoModeError,
  getProfile,
  historyEvent,
  isUuid,
  jsonError,
  supabaseConfigured,
  toApiListing,
  type ListingRow,
} from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// decision → new listing status + the audit_log action the admin UI also uses.
const DECISIONS = {
  approve: { status: "approved", action: "approve_listing" },
  reject: { status: "rejected", action: "reject_listing" },
  changes_requested: { status: "changes_requested", action: "request_changes" },
} as const;

const ReviewBody = z
  .object({
    decision: z.enum(["approve", "reject", "changes_requested"]),
    note: z.string().trim().max(1000).optional(),
  })
  // Same rule as the admin screen: rejecting or asking for changes needs a reason.
  .refine((b) => b.decision === "approve" || Boolean(b.note), {
    message: "A note is required for reject and changes_requested",
    path: ["note"],
  });

/**
 * POST /api/admin/listings/:id/review  { decision, note? }  (admin only)
 * Moves a pending listing to approved / rejected / changes_requested and writes audit_log.
 * 200 listing, 400 bad body, 401 no token, 403 not admin, 404 not found, 409 not pending.
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!supabaseConfigured()) return demoModeError();
  const auth = await currentUser(req);
  if (!auth) return jsonError(401, "Login required");

  const db = clientFor(auth.token);
  const profile = await getProfile(db, auth.user.id);
  if (profile?.role !== "admin") return jsonError(403, "Admins only");

  const { id } = await params;
  if (!isUuid(id)) return jsonError(404, "Listing not found");

  const parsed = ReviewBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Invalid review", parsed.error.issues);
  const { decision, note } = parsed.data;
  const { status, action } = DECISIONS[decision];

  const { data: current, error: readError } = await db
    .from("listings")
    .select("status, status_history")
    .eq("id", id)
    .maybeSingle();
  if (readError) return jsonError(500, "Could not load listing", readError.message);
  if (!current) return jsonError(404, "Listing not found");
  if (current.status !== "pending") return jsonError(409, "Only pending listings can be reviewed");

  const { data, error } = await db
    .from("listings")
    .update({
      status,
      admin_note: note ?? null,
      status_history: [...(current.status_history ?? []), historyEvent(status, auth.user.id, note)],
    })
    .eq("id", id)
    .eq("status", "pending")
    .select()
    .maybeSingle();
  if (error) return jsonError(500, "Could not update listing", error.message);
  if (!data) return jsonError(409, "Only pending listings can be reviewed");

  // RLS "audit admin insert" only lets admins write here.
  const { error: auditError } = await db.from("audit_log").insert({
    admin_id: auth.user.id,
    admin_name: profile.name,
    action,
    target_type: "listing",
    target_id: id,
    note: note ?? null,
  });
  if (auditError) {
    return jsonError(500, "Listing was updated but the audit log entry failed", auditError.message);
  }

  return Response.json(toApiListing(data as ListingRow));
}
