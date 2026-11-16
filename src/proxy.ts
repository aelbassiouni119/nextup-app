import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isForeignOrigin } from "@/lib/same-origin";

/** Paths that can be opened without being signed in. */
// `/api/v1/jobs/` is called by the database scheduler and checks its own shared secret.
const PUBLIC_PREFIXES = ["/sign-in", "/auth/", "/invite/", "/api/v1/auth/", "/api/v1/jobs/"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

/**
 * Keeps the session cookie fresh and sends signed-out visitors to the sign-in page.
 * This is a convenience redirect only: the database enforces who can read what.
 */
export async function proxy(request: NextRequest) {
  // Another site must not be able to change anything with the visitor's session.
  if (
    request.nextUrl.pathname.startsWith("/api/") &&
    isForeignOrigin(request.method, request.headers.get("origin"), request.headers.get("host"))
  ) {
    return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const { data } = await supabase.auth.getUser();
  const { pathname, search } = request.nextUrl;

  if (!data.user && !isPublic(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
    const signIn = request.nextUrl.clone();
    signIn.pathname = "/sign-in";
    signIn.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(signIn);
  }

  return response;
}

export const config = {
  // Everything except Next internals and static files.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icons/|sw\\.js$|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)"],
};
