import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Polar (polar.sh) sells the paid plans as merchant of record. This file is
 * the whole connection to it: plain HTTPS calls to its API and the check of
 * its webhook signature. No SDK: the calls are few and the SDK asks for a
 * newer Node than the project runs on.
 *
 * Polar is used once POLAR_ACCESS_TOKEN is set. Until then the earlier
 * provider's code keeps answering, so adding the keys is the switch.
 */

export type PaidPlan = 'premium' | 'pro';
export type BillingPeriod = 'monthly' | 'yearly';

/** The four products of the Lernro organization at Polar. Not secret: they appear in checkout addresses. */
const PRODUCTION_PRODUCTS: Record<PaidPlan, Record<BillingPeriod, string>> = {
  premium: { monthly: '23a9d0ef-1fa0-483d-871f-155c0b666a20', yearly: '092e7156-ccb1-4546-bba5-033382dda1f9' },
  pro:     { monthly: '8f511239-977f-498b-b681-591b8edf752c', yearly: '7d3d9ead-7ae9-4830-925c-b6fc40787c3e' },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_IN_PATH = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function polarConfigured(): boolean {
  return Boolean(process.env.POLAR_ACCESS_TOKEN);
}

/** Polar's test environment has its own account, token and products. */
function sandbox(): boolean {
  return process.env.POLAR_SERVER === 'sandbox';
}

/**
 * Production uses the products above. The sandbox has other ids: give them in
 * POLAR_SANDBOX_PRODUCTS as JSON of the same shape. A production token never
 * reads that variable, so a stray value cannot redirect real purchases.
 */
export function polarProducts(): Record<PaidPlan, Record<BillingPeriod, string>> {
  if (!sandbox()) return PRODUCTION_PRODUCTS;
  let parsed: unknown;
  try { parsed = JSON.parse(process.env.POLAR_SANDBOX_PRODUCTS ?? ''); } catch { parsed = null; }
  const products = parsed as Record<string, Record<string, unknown>> | null;
  for (const plan of ['premium', 'pro']) for (const period of ['monthly', 'yearly']) {
    const id = products?.[plan]?.[period];
    if (typeof id !== 'string' || !UUID.test(id)) throw new Error('POLAR_SANDBOX_PRODUCTS is missing or incomplete');
  }
  return products as Record<PaidPlan, Record<BillingPeriod, string>>;
}

/** The plan a Polar product stands for, or null for a product this app does not sell. */
export function planOfProduct(productId: unknown): PaidPlan | null {
  const products = polarProducts();
  for (const plan of ['premium', 'pro'] as const) {
    if (productId === products[plan].monthly || productId === products[plan].yearly) return plan;
  }
  return null;
}

/** Ids from the earlier provider look like sub_… and cus_…; Polar's are UUIDs. */
export function isPolarId(id: unknown): id is string {
  return typeof id === 'string' && UUID.test(id);
}

export class PolarError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

async function polarRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const base = sandbox() ? 'https://sandbox-api.polar.sh' : 'https://api.polar.sh';
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.POLAR_ACCESS_TOKEN}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return (response.status === 204 ? null : await response.json()) as T;
  let code = 'unknown';
  try { code = String(((await response.json()) as { error?: unknown }).error ?? 'unknown'); } catch { /* not JSON */ }
  // Never the response text: it can repeat what was sent.
  throw new PolarError(response.status, code, `Polar ${method} ${path.replace(UUID_IN_PATH, ':id')} failed: ${response.status} ${code}`);
}

export type PolarSubscription = {
  id: string;
  status: string;
  customer_id: string;
  product_id: string;
  created_at: string;
  cancel_at_period_end?: boolean;
  metadata?: Record<string, unknown> | null;
  customer?: { external_id?: string | null } | null;
};

export function getPolarSubscription(id: string) {
  return polarRequest<PolarSubscription>('GET', `/v1/subscriptions/${id}`);
}

/** Ends a subscription now. Already ended or unknown to Polar counts as done. */
export async function revokePolarSubscription(id: string): Promise<void> {
  try { await polarRequest('DELETE', `/v1/subscriptions/${id}`); }
  catch (error) {
    if (error instanceof PolarError && (error.status === 404 || error.code === 'AlreadyCanceledSubscription')) return;
    throw error;
  }
}

export async function createPolarCheckout(input: {
  productId: string; userId: string; email: string; plan: PaidPlan; billing: BillingPeriod; origin: string;
}): Promise<string> {
  const checkout = await polarRequest<{ url?: string }>('POST', '/v1/checkouts/', {
    products: [input.productId],
    // The same Lernro account is always the same Polar customer, so Polar's
    // own rule (one active subscription per customer) covers a second checkout.
    external_customer_id: input.userId,
    customer_email: input.email,
    metadata: { userId: input.userId, plan: input.plan, billing: input.billing },
    success_url: `${input.origin}/pricing?success=true&checkout_id={CHECKOUT_ID}`,
    return_url: `${input.origin}/pricing?canceled=true`,
  });
  if (!checkout?.url) throw new Error('Polar returned a checkout without an address');
  return checkout.url;
}

/** Polar's customer portal: payment method, invoices, cancel. */
export async function createPolarPortalUrl(customerId: string, returnUrl: string): Promise<string> {
  const session = await polarRequest<{ customer_portal_url?: string }>('POST', '/v1/customer-sessions/', {
    customer_id: customerId, return_url: returnUrl,
  });
  if (!session?.customer_portal_url) throw new Error('Polar returned a portal session without an address');
  return session.customer_portal_url;
}

// ── webhook signature (Standard Webhooks) ───────────────────────────────────

const TOLERANCE_SECONDS = 5 * 60;

export class PolarSignatureError extends Error {}

/**
 * Checks that a webhook came from Polar and returns its id.
 * Signed text: `${id}.${timestamp}.${body}`, HMAC-SHA256, base64, sent as
 * "v1,<signature>" (several, space separated, while a secret is rotated).
 * Secrets made before Polar's September 2026 change sign with the secret's
 * own text as the key; newer ones with the base64 part after "whsec_".
 * Both come from the same secret, so both are accepted.
 */
export function verifyPolarWebhook(body: string, headers: Headers, secret: string, now = Date.now()): string {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!id || !timestamp || !signatures) throw new PolarSignatureError('Missing webhook headers');
  if (!secret) throw new PolarSignatureError('Webhook secret is not configured');
  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt) || Math.abs(now / 1000 - sentAt) > TOLERANCE_SECONDS) {
    throw new PolarSignatureError('Webhook timestamp out of range');
  }
  const signed = `${id}.${timestamp}.${body}`;
  const keys = [Buffer.from(secret, 'utf8')];
  if (secret.startsWith('whsec_')) keys.push(Buffer.from(secret.slice('whsec_'.length), 'base64'));
  const expected = keys.filter((key) => key.length > 0).map((key) => createHmac('sha256', key).update(signed).digest());
  for (const candidate of signatures.split(' ')) {
    const [version, value] = candidate.split(',');
    if (version !== 'v1' || !value) continue;
    const given = Buffer.from(value, 'base64');
    if (expected.some((digest) => digest.length === given.length && timingSafeEqual(digest, given))) return id;
  }
  throw new PolarSignatureError('Invalid webhook signature');
}
