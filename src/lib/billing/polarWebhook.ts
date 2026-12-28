import type { SupabaseClient } from '@supabase/supabase-js';
import { getPolarSubscription, planOfProduct, type PolarSubscription } from '@/lib/billing/polar';

export type PolarEvent = { type?: unknown; timestamp?: unknown; data?: { id?: unknown } | null };

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Polar's subscription states in the words the database function accepts.
 * "trial_ended" (a trial that ended without a payment method) gives no access;
 * the app sells no trials, so it is only mapped to stay safe.
 */
const STATUS: Record<string, string> = {
  active: 'active', trialing: 'trialing', past_due: 'past_due', unpaid: 'unpaid', incomplete: 'incomplete',
  incomplete_expired: 'incomplete_expired', canceled: 'canceled', paused: 'paused', trial_ended: 'unpaid',
};

const seconds = (value: unknown) => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};

/**
 * Applies one Polar webhook to the account's plan. Only subscription events
 * change anything; every other type is acknowledged and ignored.
 *
 * As with the earlier provider, the event only says "look at this
 * subscription". The state that is stored is read from Polar under a database
 * lease, never taken from the event, so late, repeated or out-of-order
 * deliveries cannot write an old state.
 */
export async function applyPolarEvent(
  admin: SupabaseClient, event: PolarEvent, eventId: string,
  fetchSubscription: (id: string) => Promise<PolarSubscription> = getPolarSubscription,
): Promise<void> {
  if (typeof event.type !== 'string' || !event.type.startsWith('subscription.')) return;
  const subscriptionId = event.data?.id;
  if (typeof subscriptionId !== 'string' || !subscriptionId) throw new Error('Subscription ID missing');
  const { data: lease, error: claimError } = await admin.rpc('claim_billing_reconciliation', {
    p_subscription_id: subscriptionId, p_event_id: eventId,
  });
  if (claimError) throw new Error(`Billing reconciliation failed: ${claimError.message}`);
  if (lease?.processed) return;
  if (!lease?.token) throw new Error('Billing reconciliation lease missing');
  try {
    const sub = await fetchSubscription(subscriptionId);
    if (sub.id !== subscriptionId) throw new Error('Subscription identity mismatch');
    // The plan comes from the product that is paid for, not from a label: a
    // plan change in Polar's portal changes the product and nothing else.
    const plan = planOfProduct(sub.product_id);
    if (!plan) throw new Error('Subscription is for an unknown product');
    const status = STATUS[sub.status];
    if (!status) throw new Error('Unknown subscription status');
    // Both are written by our own checkout route: the account that pays.
    const fromMetadata = typeof sub.metadata?.userId === 'string' ? sub.metadata.userId : null;
    const fromCustomer = sub.customer?.external_id ?? null;
    if (fromMetadata && fromCustomer && fromMetadata !== fromCustomer) throw new Error('Subscription owner mismatch');
    const userId = fromMetadata ?? fromCustomer;
    if (userId && !USER_ID.test(userId)) throw new Error('Subscription owner is not an account id');
    const created = seconds(sub.created_at);
    if (created === null) throw new Error('Subscription creation time missing');
    const { error } = await admin.rpc('commit_billing_reconciliation', {
      p_event_id: eventId, p_created: seconds(event.timestamp) ?? Math.floor(Date.now() / 1000),
      p_user_id: userId, p_plan: plan, p_customer_id: sub.customer_id, p_subscription_id: subscriptionId,
      p_status: status, p_token: lease.token, p_subscription_created: created,
    });
    if (error) throw new Error(`Billing transaction failed: ${error.message}`);
  } finally {
    // If cleanup fails, expiry permits recovery; never hide the original failure.
    try {
      await admin.rpc('release_billing_reconciliation', { p_subscription_id: subscriptionId, p_token: lease.token });
    } catch { /* durable lease expires */ }
  }
}
