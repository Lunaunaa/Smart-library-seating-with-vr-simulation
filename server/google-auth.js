import { OAuth2Client } from "google-auth-library";

export function isAdministrator(email) {
  return (process.env.ADMIN_EMAILS || "").split(",").map((value) => value.trim().toLowerCase())
    .filter(Boolean).includes(String(email || "").toLowerCase());
}

export function acceptedGoogleIdentity(payload) {
  const email = String(payload?.email || "").toLowerCase();
  if (!payload?.sub || payload.email_verified !== true || payload.hd !== "rvce.edu.in" ||
      !/^[^@\s]+@rvce\.edu\.in$/.test(email) || isAdministrator(email)) return null;
  return { subject: payload.sub, email, name: String(payload.name || "").trim().slice(0, 120) };
}

export async function verifyGoogleCredential(credential) {
  const audience = process.env.GOOGLE_CLIENT_ID;
  if (!audience) throw Object.assign(new Error("Google sign-in is not configured."), { status: 503 });
  let payload;
  try {
    const ticket = await new OAuth2Client(audience).verifyIdToken({ idToken: credential, audience });
    payload = ticket.getPayload();
  } catch {
    throw Object.assign(new Error("Google sign-in could not be verified. Please try again."), { status: 401 });
  }
  const identity = acceptedGoogleIdentity(payload);
  if (!identity) throw Object.assign(new Error("Use an RVCE Google Workspace student account."), { status: 403 });
  return identity;
}
