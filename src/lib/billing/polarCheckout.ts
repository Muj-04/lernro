import type { SupabaseClient } from '@supabase/supabase-js';
import { CheckoutUnavailableError } from '@/lib/billing/checkout';
import {
  PolarError, createPolarCheckout, createPolarPortalUrl, getPolarSubscription, isPolarId, polarProducts,
  type BillingPeriod, type PaidPlan,
} from '@/lib/billing/polar';

/** A subscription in one of these states is over: a new one may be bought. */
const ENDED = new Set(['canceled', 'incomplete_expired']);

/**
 * Where "Get Premium" / "Get Pro" sends the browser when Polar is the payment
 * provider: Polar's checkout, or its customer portal when the account already
 * pays for a plan (changing or cancelling happens there, never a second
 * subscription).
 */
export async function openPolarCheckout(
  admin: SupabaseClient, user: { id: string; email: string }, plan: PaidPlan, billing: BillingPeriod, origin: string,
): Promise<{ url: string }> {
  const { data: subscription, error } = await admin.from('subscriptions')
    .select('stripe_subscription_id,stripe_customer_id,status').eq('user_id', user.id).maybeSingle();
  if (error) throw error;
  // The two id columns keep their earlier names; with Polar they hold Polar's ids.
  const subscriptionId = subscription?.stripe_subscription_id as string | null | undefined;
  if (subscriptionId && isPolarId(subscriptionId)) {
    let existing = null;
    try { existing = await getPolarSubscription(subscriptionId); }
    catch (lookupError) { if (!(lookupError instanceof PolarError && lookupError.status === 404)) throw lookupError; }
    if (existing && !ENDED.has(existing.status)) {
      return { url: await createPolarPortalUrl(existing.customer_id, `${origin}/pricing`) };
    }
  } else if (subscriptionId && !ENDED.has(String(subscription?.status ?? ''))) {
    // A running subscription from the earlier payment provider. Opening a
    // second one here would bill the account twice.
    throw new CheckoutUnavailableError('This account already has a subscription from our earlier payment system. Write to support and we will move it for you.');
  }
  try {
    return { url: await createPolarCheckout({ productId: polarProducts()[plan][billing], userId: user.id, email: user.email, plan, billing, origin }) };
  } catch (createError) {
    // 4xx other than sign-in problems: Polar refused this purchase (for
    // example the customer already has an active subscription there and its
    // confirmation has not reached us yet).
    if (createError instanceof PolarError && [400, 403, 409, 422].includes(createError.status)) {
      console.error('[polar/checkout] refused:', createError.message);
      throw new CheckoutUnavailableError('Checkout could not be opened. If you just paid, your plan updates in a moment. Otherwise try again in a minute.');
    }
    throw createError;
  }
}
