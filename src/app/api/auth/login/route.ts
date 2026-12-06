import { z } from "zod";
import { clientFor, demoModeError, jsonError, supabaseConfigured } from "@/lib/supabase/route-client";

export const dynamic = "force-dynamic";

const LoginBody = z.object({
  email: z.email(),
  password: z.string().min(1),
});

/**
 * POST /api/auth/login  { email, password }
 * 200 { accessToken, expiresIn, userId, email }. Send the token as
 * "Authorization: Bearer <token>" to the /api/listings endpoints.
 * 400 bad body, 401 wrong email or password.
 */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return demoModeError();

  const parsed = LoginBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "email and password are required", parsed.error.issues);

  const { data, error } = await clientFor().auth.signInWithPassword(parsed.data);
  // Same message for "no such user" and "wrong password": don't reveal which emails exist.
  if (error || !data.session) return jsonError(401, "Invalid email or password");

  return Response.json({
    accessToken: data.session.access_token,
    expiresIn: data.session.expires_in,
    userId: data.user.id,
    email: data.user.email,
  });
}
