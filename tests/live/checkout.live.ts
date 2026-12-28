import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { itemsOf, offerOf } from '../../plugins/shop/catalog.ts';
import { gatewayOf } from '../../plugins/shop/gateways.ts';
import { fits, findOrder, placeOrder, type Order } from '../../plugins/shop/orders.ts';
import { onlinePayments, paymentsOf, refreshPayments, refreshWays, settle, startPayment } from '../../plugins/shop/payments.ts';
import { get, run } from '../../src/core/db.ts';
import { encrypt, option, setOption } from '../../src/core/options.ts';
import { stopPlugin, togglePlugin } from '../../src/core/plugins.ts';
import { savePost } from '../../src/core/posts.ts';
import { freshSite } from '../setup.ts';

/**
 * The checkout on the test systems of the operators. PayU publishes a test account for everybody in
 * its documentation; the others need keys of a test account, and without them their part is left out.
 */
const env = process.env;
const ACCOUNTS: Record<string, { keys: string[]; settings: () => Record<string, unknown> }> = {
  payu: {
    keys: [],
    settings: () => ({
      payu: true,
      payu_sandbox: true,
      payu_pos: '300746',
      payu_client: '300746',
      payu_secret: encrypt('2ee86a66e5d97e3fadc400c9f19b065d'),
      payu_second: encrypt('b6ca15b0d1020e8094d9b5f8d163db54'),
    }),
  },
  stripe: {
    keys: ['TEST_STRIPE_KEY'],
    settings: () => {
      if (!env.TEST_STRIPE_KEY!.includes('_test_')) throw new Error('TEST_STRIPE_KEY has to be a key of the test mode.');
      return { stripe: true, stripe_key: encrypt(env.TEST_STRIPE_KEY!) };
    },
  },
  p24: {
    keys: ['TEST_P24_MERCHANT', 'TEST_P24_CRC', 'TEST_P24_REPORTS'],
    settings: () => ({
      p24: true,
      p24_sandbox: true,
      p24_merchant: env.TEST_P24_MERCHANT,
      p24_crc: encrypt(env.TEST_P24_CRC!),
      p24_reports: encrypt(env.TEST_P24_REPORTS!),
    }),
  },
};
let turn = 0;
async function order(payment: string): Promise<Order> {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: 'Test cup',
    meta: { shop_kind: 'simple', shop_price: '500', shop_stock: '3' },
  });
  const [item] = await itemsOf(post.id);
  await run('UPDATE {shop_items} SET stock = 3 WHERE id = ?', item.id);
  const offer = (await offerOf(item.id))!;
  const way = onlinePayments(option<any>('plugin_shop', {}), async () => '/checkout/').find((one) => one.id === payment)!;
  expect(way, `the shop offers ${payment}`).toBeTruthy();
  expect(fits(way, 50_000)).toBe(true);
  return (
    await placeOrder({
      key: `live-${Date.now()}-${++turn}`,
      email: 'buyer@example.com',
      userId: null,
      visitor: '',
      lines: [{ ...offer, quantity: 1, total: 50_000, problem: '' }],
      shipping: null,
      payment: way,
      currency: 'PLN',
      data: {
        address: { name: 'Jan Testowy', street: 'Testowa 1', postcode: '00-001', city: 'Warszawa', country: 'PL' },
        phone: '',
        company: '',
        nip: '',
        note: '',
        language: 'pl',
        shippingName: '',
        paymentName: way.name,
        paymentText: '',
        extra: [],
        consents: [],
      },
    })
  ).order;
}
const stock = async (): Promise<number> => Number((await get('SELECT stock FROM {shop_items} ORDER BY id DESC LIMIT 1'))!.stock);
beforeEach(async () => {
  await freshSite();
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await togglePlugin('shop', true);
});

for (const [id, { keys, settings }] of Object.entries(ACCOUNTS)) {
  describe.skipIf(keys.some((key) => !env[key]))(id, () => {
    it('takes an order to the page of the operator and waits for the money', async () => {
      await setOption('plugin_shop', settings());
      const made = await order(id);
      const url = new URL(await startPayment(made, 'https://shop.example.com/checkout/'));
      expect(url.protocol).toBe('https:');
      expect((await fetch(url, { redirect: 'follow' })).status).toBeLessThan(400);
      await run('UPDATE {shop_payments} SET checked_at = NULL');
      await refreshPayments(made.id);
      expect([(await findOrder(made.id))!.status, (await paymentsOf(made.id))[0].status, await stock()]).toEqual(['new', 'started', 2]);
      // The operator says "paid" once; the same report again changes nothing.
      const [attempt] = await paymentsOf(made.id);
      for (let time = 0; time < 2; time++)
        await settle(id, {
          reference: attempt.reference,
          outside: attempt.outside_id,
          state: 'paid',
          amount: attempt.amount,
          currency: attempt.currency,
        });
      expect([(await findOrder(made.id))!.status, await stock()]).toEqual(['paid', 2]);
    });
    it('begins a payment in parts when the operator offers one', async () => {
      await setOption('plugin_shop', { ...settings(), pay_later: true });
      await refreshWays();
      const way = onlinePayments(option<any>('plugin_shop', {}), async () => '/').find(
        (one) => one.id.startsWith(`${id}.`) && fits(one, 50_000),
      );
      if (!way) {
        console.warn(`${id}: no way of paying later on this account.`);
        return;
      }
      expect(await startPayment(await order(way.id), 'https://shop.example.com/checkout/')).toMatch(/^https:\/\//);
    });
  });
}
it('refuses a forged report of PayU', async () => {
  await setOption('plugin_shop', ACCOUNTS.payu.settings());
  const body = '{"order":{"status":"COMPLETED"}}';
  const signed = (key: string): Headers =>
    new Headers({
      'openpayu-signature': `sender=checkout;signature=${createHash('md5')
        .update(body + key)
        .digest('hex')};algorithm=MD5;content=DOCUMENT`,
    });
  expect(await gatewayOf('payu')!.read(option<any>('plugin_shop', {}), body, signed('wrong'))).toBeNull();
});
