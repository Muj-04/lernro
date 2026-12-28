// Polar as the payment provider: the webhook signature, what a webhook writes,
// where the checkout button leads, and the three routes that choose between
// Polar and the earlier provider.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { loadSource } = require('./load-source.cjs');
const { validatePreviewEnvironment } = require('../scripts/check-preview-environment.cjs');

const json = (body, options) => ({ body, status: options?.status ?? 200 });
const USER = '11111111-1111-4111-8111-111111111111';
const SUB = '22222222-2222-4222-8222-222222222222';
const CUSTOMER = '33333333-3333-4333-8333-333333333333';
const PREMIUM_MONTHLY = '23a9d0ef-1fa0-483d-871f-155c0b666a20';
const PRO_YEARLY = '7d3d9ead-7ae9-4830-925c-b6fc40787c3e';

/** Runs with environment variables set, then puts the earlier values back. */
async function withEnv(values, run) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { return await run(); }
  finally { for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}

/** Replaces fetch with a stand-in for Polar's API and records what was asked. */
async function withPolarApi(handler, run) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const call = { method: init.method, url: String(url), body: init.body ? JSON.parse(init.body) : undefined, authorization: init.headers?.Authorization };
    calls.push(call);
    const answer = await handler(call);
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  try { return await run(calls); } finally { globalThis.fetch = real; }
}

// ── webhook signature ───────────────────────────────────────────────────────
const { verifyPolarWebhook, PolarSignatureError, planOfProduct, isPolarId } = loadSource('src/lib/billing/polar.ts');

function signedHeaders(body, key, { id = 'msg_1', at = Math.floor(Date.now() / 1000) } = {}) {
  const signature = createHmac('sha256', key).update(`${id}.${at}.${body}`).digest('base64');
  return new Headers({ 'webhook-id': id, 'webhook-timestamp': String(at), 'webhook-signature': `v1,${signature}` });
}

test('a webhook signed with the secret is accepted, in both ways Polar has signed', () => {
  const body = '{"type":"subscription.active"}';
  const secret = `whsec_${Buffer.from('a-test-key-that-is-long-enough').toString('base64')}`;
  // Current secrets: the key is the base64 part after "whsec_".
  assert.equal(verifyPolarWebhook(body, signedHeaders(body, Buffer.from(secret.slice(6), 'base64')), secret), 'msg_1');
  // Secrets made before September 2026: the key is the secret's own text.
  assert.equal(verifyPolarWebhook(body, signedHeaders(body, Buffer.from(secret, 'utf8')), secret), 'msg_1');
  // A second signature during a secret rotation.
  const rotated = signedHeaders(body, Buffer.from(secret, 'utf8'));
  rotated.set('webhook-signature', `v1,AAAA ${rotated.get('webhook-signature')}`);
  assert.equal(verifyPolarWebhook(body, rotated, secret), 'msg_1');
});

test('a webhook that is forged, altered, old or incomplete is refused', () => {
  const body = '{"type":"subscription.active"}';
  const secret = 'whsec_dGVzdC1rZXktdGVzdC1rZXktdGVzdC1rZXk=';
  const key = Buffer.from(secret, 'utf8');
  const refused = (headers, text = body, usedSecret = secret) => assert.throws(() => verifyPolarWebhook(text, headers, usedSecret), PolarSignatureError);
  refused(signedHeaders(body, Buffer.from('another-key')));
  refused(signedHeaders(body, key), '{"type":"subscription.active","data":{"id":"x"}}');
  refused(signedHeaders(body, key, { at: Math.floor(Date.now() / 1000) - 3600 }));
  refused(signedHeaders(body, key, { at: Math.floor(Date.now() / 1000) + 3600 }));
  for (const missing of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) {
    const headers = signedHeaders(body, key); headers.delete(missing); refused(headers);
  }
  // No secret configured must never mean "everything is valid".
  refused(signedHeaders(body, Buffer.alloc(0)), body, '');
  // The id is part of what is signed: it cannot be swapped to replay an event as a new one.
  const swapped = signedHeaders(body, key); swapped.set('webhook-id', 'msg_2'); refused(swapped);
});

test('products map to plans, and the two providers\' ids are told apart', () => {
  assert.equal(planOfProduct(PREMIUM_MONTHLY), 'premium');
  assert.equal(planOfProduct(PRO_YEARLY), 'pro');
  assert.equal(planOfProduct('99999999-9999-4999-8999-999999999999'), null);
  assert.equal(isPolarId(SUB), true);
  for (const other of ['sub_1PxyzAbc', 'cus_1', '', null, undefined]) assert.equal(isPolarId(other), false);
});

// ── what a webhook writes ───────────────────────────────────────────────────
const { applyPolarEvent } = loadSource('src/lib/billing/polarWebhook.ts');

function ledger({ processed = false } = {}) {
  const calls = [];
  const admin = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'claim_billing_reconciliation') return { data: processed ? { processed: true } : { token: 'lease-1' }, error: null };
    return { data: null, error: null };
  } };
  return { admin, calls, commit: () => calls.find((call) => call.name === 'commit_billing_reconciliation')?.args };
}
const polarSubscription = (overrides = {}) => ({
  id: SUB, status: 'active', customer_id: CUSTOMER, product_id: PREMIUM_MONTHLY, created_at: '2026-12-28T10:00:00Z',
  metadata: { userId: USER, plan: 'premium', billing: 'monthly' }, customer: { external_id: USER }, ...overrides,
});
const event = (type = 'subscription.active') => ({ type, timestamp: '2026-12-28T10:00:05Z', data: { id: SUB, status: 'canceled', product_id: PRO_YEARLY } });

test('a subscription event stores the state read from Polar, not the one in the event', async () => {
  const l = ledger();
  await applyPolarEvent(l.admin, event(), 'polar:msg_1', async (id) => { assert.equal(id, SUB); return polarSubscription(); });
  assert.deepEqual(l.commit(), {
    p_event_id: 'polar:msg_1', p_created: Date.parse('2026-12-28T10:00:05Z') / 1000, p_user_id: USER, p_plan: 'premium',
    p_customer_id: CUSTOMER, p_subscription_id: SUB, p_status: 'active', p_token: 'lease-1',
    p_subscription_created: Date.parse('2026-12-28T10:00:00Z') / 1000,
  });
  assert.equal(l.calls.at(-1).name, 'release_billing_reconciliation');
});

test('the plan follows the product that is paid for, also after a change in Polar\'s portal', async () => {
  const l = ledger();
  // Bought as Premium (the label still says so), changed to Pro in the portal.
  await applyPolarEvent(l.admin, event('subscription.updated'), 'polar:msg_2', async () => polarSubscription({ product_id: PRO_YEARLY }));
  assert.equal(l.commit().p_plan, 'pro');
});

test('ended and unpaid states are passed on in the database\'s words', async () => {
  for (const [polar, stored] of [['canceled', 'canceled'], ['past_due', 'past_due'], ['unpaid', 'unpaid'], ['incomplete', 'incomplete'], ['trial_ended', 'unpaid']]) {
    const l = ledger();
    await applyPolarEvent(l.admin, event('subscription.updated'), `polar:${polar}`, async () => polarSubscription({ status: polar }));
    assert.equal(l.commit().p_status, stored, polar);
  }
});

test('a repeated delivery and an unrelated event change nothing', async () => {
  const repeated = ledger({ processed: true });
  await applyPolarEvent(repeated.admin, event(), 'polar:msg_1', async () => assert.fail('already applied: Polar is not asked again'));
  assert.deepEqual(repeated.calls.map((call) => call.name), ['claim_billing_reconciliation']);
  const other = ledger();
  for (const type of ['order.paid', 'checkout.updated', 'customer.state_changed', undefined]) {
    await applyPolarEvent(other.admin, { type, timestamp: '2026-12-28T10:00:05Z', data: { id: SUB } }, 'polar:x', async () => assert.fail('not a subscription event'));
  }
  assert.deepEqual(other.calls, []);
});

test('events that arrive together wait for each other instead of failing', async () => {
  let busy = 2; const names = [];
  const admin = { rpc: async (name) => {
    names.push(name);
    if (name === 'claim_billing_reconciliation' && busy-- > 0) return { data: null, error: { message: 'Billing reconciliation busy; retry' } };
    return { data: name === 'claim_billing_reconciliation' ? { token: 'lease-2' } : null, error: null };
  } };
  await applyPolarEvent(admin, event(), 'polar:burst', async () => polarSubscription(), 0);
  assert.deepEqual(names, ['claim_billing_reconciliation', 'claim_billing_reconciliation', 'claim_billing_reconciliation', 'commit_billing_reconciliation', 'release_billing_reconciliation']);
  // Still busy after the waits, or any other failure: an error, so Polar delivers again.
  const stuck = { rpc: async () => ({ data: null, error: { message: 'Billing reconciliation busy; retry' } }) };
  await assert.rejects(applyPolarEvent(stuck, event(), 'polar:stuck', async () => assert.fail('no lease'), 0), /busy/);
  let asked = 0;
  const broken = { rpc: async () => { asked += 1; return { data: null, error: { message: 'connection refused' } }; } };
  await assert.rejects(applyPolarEvent(broken, event(), 'polar:broken', async () => assert.fail('no lease'), 0), /connection refused/);
  assert.equal(asked, 1, 'only "busy" is waited for');
});

test('a subscription that does not fit is refused and the lease is given back', async () => {
  const cases = [
    [polarSubscription({ product_id: '99999999-9999-4999-8999-999999999999' }), /unknown product/],
    [polarSubscription({ status: 'something_new' }), /Unknown subscription status/],
    [polarSubscription({ customer: { external_id: '44444444-4444-4444-8444-444444444444' } }), /owner mismatch/],
    [polarSubscription({ metadata: { userId: 'not-an-account' }, customer: null }), /not an account id/],
    [polarSubscription({ id: '55555555-5555-4555-8555-555555555555' }), /identity mismatch/],
    [polarSubscription({ created_at: undefined }), /creation time missing/],
  ];
  for (const [subscription, message] of cases) {
    const l = ledger();
    await assert.rejects(applyPolarEvent(l.admin, event(), 'polar:bad', async () => subscription), message);
    assert.equal(l.commit(), undefined, 'nothing is written');
    assert.equal(l.calls.at(-1).name, 'release_billing_reconciliation');
  }
  // Polar unreachable: the error reaches the route (which answers 500, so Polar delivers again).
  const down = ledger();
  await assert.rejects(applyPolarEvent(down.admin, event(), 'polar:down', async () => { throw new Error('timeout'); }), /timeout/);
  assert.equal(down.calls.at(-1).name, 'release_billing_reconciliation');
});

// ── the checkout button ─────────────────────────────────────────────────────
const { openPolarCheckout } = loadSource('src/lib/billing/polarCheckout.ts');
// Each loadSource call makes its own copy of a class, so the kind of error is told by its name.
const unavailable = (error) => error.constructor.name === 'CheckoutUnavailableError';
const buyer = { id: USER, email: 'student@example.test' };
const accounts = (subscription) => ({ from: (name) => ({ select: () => ({ eq: (column, value) => ({ maybeSingle: async () => {
  assert.equal(name, 'subscriptions'); assert.equal(column, 'user_id'); assert.equal(value, USER);
  return { data: subscription, error: null };
} }) }) }) });
const POLAR_ON = { POLAR_ACCESS_TOKEN: 'placeholder-never-sent-anywhere', POLAR_SERVER: undefined, POLAR_SANDBOX_PRODUCTS: undefined };

test('a first purchase opens Polar\'s checkout for exactly the chosen product', async () => {
  await withEnv(POLAR_ON, () => withPolarApi(() => ({ body: { url: 'https://polar.test/checkout/1' } }), async (calls) => {
    const result = await openPolarCheckout(accounts(null), buyer, 'pro', 'yearly', 'https://app.test');
    assert.deepEqual(result, { url: 'https://polar.test/checkout/1' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'POST'); assert.equal(calls[0].url, 'https://api.polar.sh/v1/checkouts/');
    assert.equal(calls[0].authorization, 'Bearer placeholder-never-sent-anywhere');
    assert.deepEqual(calls[0].body, {
      products: [PRO_YEARLY], external_customer_id: USER, customer_email: 'student@example.test',
      metadata: { userId: USER, plan: 'pro', billing: 'yearly' },
      success_url: 'https://app.test/pricing?success=true&checkout_id={CHECKOUT_ID}',
      return_url: 'https://app.test/pricing?canceled=true',
    });
  }));
});

test('an account that already pays goes to the portal, never to a second checkout', async () => {
  await withEnv(POLAR_ON, () => withPolarApi((call) => call.method === 'GET'
    ? { body: { id: SUB, status: 'active', customer_id: CUSTOMER } }
    : { body: { customer_portal_url: 'https://polar.test/portal' } }, async (calls) => {
    const row = { stripe_subscription_id: SUB, stripe_customer_id: CUSTOMER, status: 'active' };
    assert.deepEqual(await openPolarCheckout(accounts(row), buyer, 'pro', 'yearly', 'https://app.test'), { url: 'https://polar.test/portal' });
    assert.deepEqual(calls.map((call) => `${call.method} ${call.url}`), [
      `GET https://api.polar.sh/v1/subscriptions/${SUB}`, 'POST https://api.polar.sh/v1/customer-sessions/',
    ]);
    assert.deepEqual(calls[1].body, { customer_id: CUSTOMER, return_url: 'https://app.test/pricing' });
  }));
});

test('after a subscription has ended, a new one can be bought', async () => {
  await withEnv(POLAR_ON, () => withPolarApi((call) => call.method === 'GET'
    ? { body: { id: SUB, status: 'canceled', customer_id: CUSTOMER } }
    : { body: { url: 'https://polar.test/checkout/2' } }, async (calls) => {
    const row = { stripe_subscription_id: SUB, stripe_customer_id: CUSTOMER, status: 'canceled' };
    assert.deepEqual(await openPolarCheckout(accounts(row), buyer, 'premium', 'monthly', 'https://app.test'), { url: 'https://polar.test/checkout/2' });
    assert.equal(calls[1].url, 'https://api.polar.sh/v1/checkouts/'); assert.deepEqual(calls[1].body.products, [PREMIUM_MONTHLY]);
  }));
});

test('a running subscription from the earlier provider blocks a second purchase with a message', async () => {
  await withEnv(POLAR_ON, () => withPolarApi(() => assert.fail('Polar is not asked'), async () => {
    const row = { stripe_subscription_id: 'sub_1Old', stripe_customer_id: 'cus_1', status: 'active' };
    await assert.rejects(openPolarCheckout(accounts(row), buyer, 'pro', 'monthly', 'https://app.test'),
      (error) => unavailable(error) && /earlier payment system/.test(error.message));
  }));
});

test('a purchase Polar refuses is explained; a broken connection is not dressed up', async () => {
  await withEnv(POLAR_ON, async () => {
    await withPolarApi(() => ({ status: 422, body: { error: 'RequestValidationError', detail: 'private detail' } }), async () => {
      await assert.rejects(openPolarCheckout(accounts(null), buyer, 'pro', 'monthly', 'https://app.test'),
        (error) => unavailable(error) && !/private detail/.test(error.message));
    });
    await withPolarApi(() => ({ status: 401, body: { error: 'Unauthorized' } }), async () => {
      await assert.rejects(openPolarCheckout(accounts(null), buyer, 'pro', 'monthly', 'https://app.test'),
        (error) => !unavailable(error) && /401/.test(error.message) && !/placeholder/.test(error.message));
    });
  });
});

test('the sandbox uses its own address and its own products, never the real ones', async () => {
  const sandboxProducts = { premium: { monthly: '0a000000-0000-4000-8000-000000000001', yearly: '0a000000-0000-4000-8000-000000000002' }, pro: { monthly: '0a000000-0000-4000-8000-000000000003', yearly: '0a000000-0000-4000-8000-000000000004' } };
  await withEnv({ ...POLAR_ON, POLAR_SERVER: 'sandbox', POLAR_SANDBOX_PRODUCTS: JSON.stringify(sandboxProducts) }, () => withPolarApi(() => ({ body: { url: 'https://sandbox.polar.test/c' } }), async (calls) => {
    await openPolarCheckout(accounts(null), buyer, 'pro', 'monthly', 'https://app.test');
    assert.equal(calls[0].url, 'https://sandbox-api.polar.sh/v1/checkouts/');
    assert.deepEqual(calls[0].body.products, ['0a000000-0000-4000-8000-000000000003']);
  }));
  await withEnv({ ...POLAR_ON, POLAR_SERVER: 'sandbox' }, () => withPolarApi(() => assert.fail('no products: nothing is sent'), async () => {
    await assert.rejects(openPolarCheckout(accounts(null), buyer, 'pro', 'monthly', 'https://app.test'), /POLAR_SANDBOX_PRODUCTS/);
  }));
});

// ── the routes ──────────────────────────────────────────────────────────────
const SUPABASE_ENV = { NEXT_PUBLIC_SUPABASE_URL: 'http://localhost', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'placeholder', SUPABASE_SERVICE_ROLE_KEY: 'placeholder', NEXT_PUBLIC_APP_URL: undefined };
const signedIn = (row) => ({ ...accounts(row), auth: { getUser: async () => ({ data: { user: { id: USER, email: 'student@example.test' } } }) } });
const routeMocks = (admin, stripe = class { constructor() { assert.fail('the earlier provider is not used'); } }) => ({
  'next/server': { NextResponse: { json } }, stripe: { __esModule: true, default: stripe },
  '@supabase/supabase-js': { createClient: () => admin }, '@supabase/ssr': { createServerClient: () => admin },
  'next/headers': { cookies: async () => ({ getAll: () => [] }) }, '@sentry/nextjs': { captureException() {} },
});
const post = (path, body) => { const req = new Request(`https://app.test${path}`, { method: 'POST', headers: { authorization: 'Bearer token' }, body: JSON.stringify(body) }); req.nextUrl = new URL(req.url); return req; };

test('the checkout route uses Polar once its token is set, and the earlier provider until then', async () => {
  await withEnv({ ...SUPABASE_ENV, ...POLAR_ON }, () => withPolarApi(() => ({ body: { url: 'https://polar.test/checkout/3' } }), async (calls) => {
    const { POST } = loadSource('src/app/api/stripe/checkout/route.ts', routeMocks(signedIn(null)));
    const answer = await POST(post('/api/stripe/checkout', { plan: 'premium', billing: 'yearly', userId: 'victim', email: 'victim@example.test' }));
    assert.deepEqual(answer, { body: { url: 'https://polar.test/checkout/3' }, status: 200 });
    // The buyer is the signed-in account, whatever the request claims.
    assert.equal(calls[0].body.external_customer_id, USER); assert.equal(calls[0].body.customer_email, 'student@example.test');
    assert.equal((await POST(post('/api/stripe/checkout', { plan: 'enterprise', billing: 'yearly' }))).status, 400);
    assert.equal(calls.length, 1);
  }));
  await withEnv({ ...SUPABASE_ENV, POLAR_ACCESS_TOKEN: undefined }, () => withPolarApi(() => assert.fail('Polar is not configured'), async () => {
    let asked = false;
    const { POST } = loadSource('src/app/api/stripe/checkout/route.ts', { ...routeMocks(signedIn(null), class {}),
      '@/lib/billing/checkout': { prepareCheckout: async () => { asked = true; return { url: 'https://checkout.stripe.test/x' }; } } });
    assert.deepEqual((await POST(post('/api/stripe/checkout', { plan: 'premium', billing: 'yearly' }))).body, { url: 'https://checkout.stripe.test/x' });
    assert.equal(asked, true);
  }));
});

test('"Manage subscription" opens Polar\'s portal for a Polar customer', async () => {
  await withEnv({ ...SUPABASE_ENV, ...POLAR_ON }, () => withPolarApi(() => ({ body: { customer_portal_url: 'https://polar.test/portal/9' } }), async (calls) => {
    const { POST } = loadSource('src/app/api/stripe/portal/route.ts', routeMocks(signedIn({ stripe_customer_id: CUSTOMER })));
    assert.deepEqual((await POST(post('/api/stripe/portal', { returnTo: 'settings' }))).body, { url: 'https://polar.test/portal/9' });
    await POST(post('/api/stripe/portal', { returnTo: 'https://evil.example/steal' }));
    assert.deepEqual(calls.map((call) => call.body), [
      { customer_id: CUSTOMER, return_url: 'https://app.test/settings' },
      { customer_id: CUSTOMER, return_url: 'https://app.test/pricing' },
    ]);
  }));
});

test('deleting an account ends its Polar subscription first, and stops if that fails', async () => {
  const operations = [];
  const admin = {
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from(table) {
      const result = { data: table === 'subscriptions' ? { stripe_subscription_id: SUB, status: 'active' } : [], error: null };
      return { select() { return this; }, eq() { return { ...result, maybeSingle: async () => result }; } };
    },
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => assert.fail('no files to remove') }) },
    rpc: async (name) => { operations.push(name); return { error: null }; },
  };
  let polarDown = true;
  await withEnv({ ...SUPABASE_ENV, ...POLAR_ON }, () => withPolarApi((call) => {
    operations.push(`${call.method} ${call.url}`);
    return polarDown ? { status: 500, body: { error: 'InternalServerError' } } : { status: 403, body: { error: 'AlreadyCanceledSubscription' } };
  }, async () => {
    const { POST } = loadSource('src/app/api/account/delete/route.ts', routeMocks(admin));
    assert.equal((await POST(post('/api/account/delete', {}))).status, 500);
    assert.deepEqual(operations, [`DELETE https://api.polar.sh/v1/subscriptions/${SUB}`], 'nothing is deleted while the subscription may still bill');
    // Already ended at Polar counts as done.
    polarDown = false; operations.length = 0;
    assert.equal((await POST(post('/api/account/delete', {}))).status, 200);
    assert.equal(operations[0], `DELETE https://api.polar.sh/v1/subscriptions/${SUB}`);
    assert.equal(operations.at(-1), 'delete_user_account');
  }));
});

test('the Polar webhook route refuses what is not signed and applies what is', async () => {
  const secret = 'whsec_dGVzdC1rZXktdGVzdC1rZXktdGVzdC1rZXk=';
  const applied = [];
  const mocks = { ...routeMocks({}), '@/lib/billing/polarWebhook': { applyPolarEvent: async (_admin, event, id) => { if (event.type === 'boom') throw new Error('PRIVATE'); applied.push({ type: event.type, id }); } } };
  const send = (body, headers) => new Request('https://app.test/api/polar/webhook', { method: 'POST', headers, body });
  await withEnv({ ...SUPABASE_ENV, POLAR_WEBHOOK_SECRET: secret }, async () => {
    const { POST } = loadSource('src/app/api/polar/webhook/route.ts', mocks);
    const body = JSON.stringify({ type: 'subscription.active', timestamp: '2026-12-28T10:00:05Z', data: { id: SUB } });
    assert.equal((await POST(send(body, {}))).status, 400);
    assert.equal((await POST(send(body, signedHeaders(body, Buffer.from('wrong-key'))))).status, 403);
    assert.deepEqual(applied, []);
    assert.deepEqual(await POST(send(body, signedHeaders(body, Buffer.from(secret, 'utf8'), { id: 'msg_7' }))), { body: { received: true }, status: 200 });
    assert.deepEqual(applied, [{ type: 'subscription.active', id: 'polar:msg_7' }]);
    // A failure answers 500 without details, so Polar delivers again.
    const failing = JSON.stringify({ type: 'boom' });
    assert.deepEqual(await POST(send(failing, signedHeaders(failing, Buffer.from(secret, 'utf8')))), { body: { error: 'Handler error' }, status: 500 });
    const notJson = 'not json';
    assert.equal((await POST(send(notJson, signedHeaders(notJson, Buffer.from(secret, 'utf8'))))).status, 400);
    const big = 'x'.repeat(1024 * 1024 + 1);
    assert.equal((await POST(send(big, signedHeaders('', Buffer.from(secret, 'utf8'))))).status, 413);
  });
  // Without a configured secret nothing is accepted.
  await withEnv({ ...SUPABASE_ENV, POLAR_WEBHOOK_SECRET: undefined }, async () => {
    const { POST } = loadSource('src/app/api/polar/webhook/route.ts', mocks);
    const body = '{"type":"subscription.active"}';
    assert.equal((await POST(send(body, signedHeaders(body, Buffer.alloc(0))))).status, 403);
  });
});

// ── preview builds ──────────────────────────────────────────────────────────
test('a preview build never carries a Polar token that could reach real customers', () => {
  const staging = { VERCEL_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: 'https://xokiiepdpjvqnpzwmbtb.supabase.co' };
  assert.throws(() => validatePreviewEnvironment({ ...staging, POLAR_ACCESS_TOKEN: 'placeholder' }), /sandbox/);
  assert.doesNotThrow(() => validatePreviewEnvironment({ ...staging, POLAR_ACCESS_TOKEN: 'placeholder', POLAR_SERVER: 'sandbox' }));
  assert.doesNotThrow(() => validatePreviewEnvironment(staging));
});
