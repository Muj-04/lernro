'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { loginPathForCurrentPage } from '@/lib/supabase/signedInUser';

// Set when the page is about to leave on purpose after a sign-out it caused
// itself (the account was just deleted and the home page loads next). A full
// page load follows, which resets it.
let leavingOnPurpose = false;

/**
 * The sign-out that follows must not send the visitor to the sign-in page.
 * After an account deletion the guard's redirect raced the load of the home
 * page, and in Safari it won: the person landed on "Log in" (with a way back
 * to Settings) right after deleting the account.
 */
export function expectSignOutWithoutRedirect() {
  leavingOnPurpose = true;
}

/**
 * Client-side auth guard for protected pages.
 *
 * - Verifies a Supabase session on mount; if absent, redirects to /login.
 * - Subscribes to onAuthStateChange to redirect on SIGNED_OUT (handles the
 *   back-button-after-logout case where a cached page would otherwise render).
 * - Uses router.replace so the protected page is not pushed into history.
 */
export function useAuthGuard() {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      if (!session) router.replace(loginPathForCurrentPage());
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && !leavingOnPurpose) router.replace(loginPathForCurrentPage());
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [router]);
}
