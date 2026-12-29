import { createHash } from 'node:crypto';
import { call } from '@/core/outbox';

/** What is known about a person who has agreed to measuring: marks left by the scripts of these companies and the usual data of a request. */
export interface Visitor {
  ga: string;
  fbp: string;
  fbc: string;
  agent: string;
  address: string;
  page: string;
}
export interface Conversion {
  name: 'lead' | 'purchase' | 'refund';
  id: string;
  at: number;
  email: string;
  phone: string;
  value?: number;
  currency?: string;
  items?: { id: string; name: string; quantity: number; price: number }[];
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');
/** Meta compares digests, so an address has to be written the same way everywhere. */
export const mailDigest = (email: string): string => digest(email.trim().toLowerCase());
export const phoneDigest = (phone: string, country = '48'): string => {
  const digits = phone.replace(/[^\d+]/g, '');
  const whole = digits.startsWith('+')
    ? digits.slice(1)
    : digits.startsWith('00')
      ? digits.slice(2)
      : digits.length === 9
        ? country + digits
        : digits;
  return digest(whole);
};
export function metaEvent(conversion: Conversion, visitor: Visitor): Record<string, unknown> {
  return {
    event_name: conversion.name === 'purchase' ? 'Purchase' : 'Lead',
    event_time: conversion.at,
    event_id: conversion.id,
    action_source: 'website',
    event_source_url: visitor.page,
    user_data: {
      client_user_agent: visitor.agent,
      client_ip_address: visitor.address,
      ...(visitor.fbp ? { fbp: visitor.fbp } : {}),
      ...(visitor.fbc ? { fbc: visitor.fbc } : {}),
      ...(conversion.email ? { em: [mailDigest(conversion.email)] } : {}),
      ...(conversion.phone ? { ph: [phoneDigest(conversion.phone)] } : {}),
    },
    ...(conversion.value === undefined
      ? {}
      : {
          custom_data: {
            value: conversion.value,
            currency: conversion.currency,
            order_id: conversion.id,
            ...(conversion.items
              ? {
                  content_type: 'product',
                  contents: conversion.items.map((item) => ({ id: item.id, quantity: item.quantity, item_price: item.price })),
                }
              : {}),
          },
        }),
  };
}
export async function toMeta(
  conversion: Conversion,
  visitor: Visitor,
  { pixel, token, test }: { pixel: string; token: string; test: string },
): Promise<void> {
  await call(`https://graph.facebook.com/v26.0/${encodeURIComponent(pixel)}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: [metaEvent(conversion, visitor)], access_token: token, ...(test ? { test_event_code: test } : {}) }),
  });
}
/** Number of a browser from the cookie of Google Analytics, such as GA1.1.123.456. */
export const clientOf = (cookie: string): string => /^GA\d+\.\d+\.(\d+\.\d+)$/.exec(cookie)?.[1] ?? '';
const GOOGLE = { lead: 'generate_lead', purchase: 'purchase', refund: 'refund' };
/** `ads` tells whether the person has agreed to marketing too; without that Google may only count the event. */
export async function toGoogle(
  conversion: Conversion,
  visitor: Visitor,
  { id, secret }: { id: string; secret: string },
  ads = false,
): Promise<void> {
  const client = clientOf(visitor.ga);
  // Without the number the event would count as a new person.
  if (!client) return;
  await call(`https://www.google-analytics.com/mp/collect?${new URLSearchParams({ measurement_id: id, api_secret: secret })}`, {
    method: 'POST',
    body: JSON.stringify({
      client_id: client,
      timestamp_micros: conversion.at * 1e6,
      consent: { ad_user_data: ads ? 'GRANTED' : 'DENIED', ad_personalization: ads ? 'GRANTED' : 'DENIED' },
      events: [
        {
          name: GOOGLE[conversion.name],
          params: {
            engagement_time_msec: 1,
            ...(conversion.value === undefined
              ? {}
              : {
                  value: conversion.value,
                  currency: conversion.currency,
                  transaction_id: conversion.id,
                  items:
                    conversion.items?.map((item) => ({
                      item_id: item.id,
                      item_name: item.name,
                      quantity: item.quantity,
                      price: item.price,
                    })) ?? [],
                }),
          },
        },
      ],
    }),
  });
}
