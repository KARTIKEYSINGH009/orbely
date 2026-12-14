import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Handles the redirect back from Supabase Auth (email confirmation,
// OAuth, password recovery). Exchanges the ?code for a session, then
// sends the user on their way.
//
// PKCE: the code alone is useless to a mail scanner prefetching the
// link, because exchangeCodeForSession needs the verifier cookie set
// in the browser that started the flow. That is what makes the
// forgot-password email link scanner-safe, unlike implicit hash
// tokens.

const DEFAULT_REDIRECT = "/workspaces";

function getSafeNext(rawNext: string | null): string {
  // Reject absolute and protocol-relative URLs ("//evil.com") so this
  // route can never become an open redirect.
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return DEFAULT_REDIRECT;
  }
  return rawNext;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = getSafeNext(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // A dead recovery link should land on the request page with a plain
  // explanation, not a generic sign-in failure.
  if (next === "/reset-password") {
    return NextResponse.redirect(`${origin}/forgot-password?error=expired`);
  }

  return NextResponse.redirect(`${origin}/login?error=auth`);
}
