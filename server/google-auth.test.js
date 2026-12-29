import test from "node:test";
import assert from "node:assert/strict";
import { acceptedGoogleIdentity } from "./google-auth.js";

test("Google identity requires a verified RVCE Workspace student", () => {
  const previous = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = "librarian@rvce.edu.in";
  try {
    const claims = { sub: "test-subject", email: "student@rvce.edu.in", email_verified: true, hd: "rvce.edu.in", name: "Student" };
    assert.equal(acceptedGoogleIdentity(claims)?.email, claims.email);
    for (const change of [{ email_verified: false }, { hd: undefined }, { hd: "example.com" },
      { email: "student@example.com" }, { email: "librarian@rvce.edu.in" }, { sub: "" }]) {
      assert.equal(acceptedGoogleIdentity({ ...claims, ...change }), null);
    }
  } finally {
    if (previous === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = previous;
  }
});
