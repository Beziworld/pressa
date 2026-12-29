import { secret } from '@/core/fields';
import { t } from '@/core/i18n';
import { isTest } from '@/core/options';
import { Refused } from './gateways';
import { attributes, el, list, soap } from './soap';

type Settings = Record<string, any>;
export interface Party {
  name: string;
  company: string;
  street: string;
  house: string;
  flat: string;
  postcode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
}
export type Size = 'S' | 'M' | 'L';
export interface Sending {
  sender: Party;
  receiver: Party;
  /** Code of the point; empty for a courier. */ point: string;
  weight: number;
  size: Size;
  /** Centimetres, the longest side first. */ sides: [number, number, number];
  /** Amounts in the smallest unit; zero when there is none. */ cod: number;
  insurance: number;
  reference: string;
  account: string;
}
export type ParcelState = 'ready' | 'moving' | 'waiting' | 'delivered' | 'returned' | 'cancelled';
export interface Made {
  outside: string;
  tracking: string;
  label?: Buffer;
}
export interface Heard {
  state: ParcelState | null;
  text: string;
  tracking?: string;
}
export interface Pickup {
  day: string;
  from: string;
  to: string;
  parcels: { outside: string; tracking: string; weight: number; abroad?: boolean }[];
  sender: Party;
}
export interface Carrier {
  id: string;
  name: string;
  /** Whether its connection also takes parcels to other countries of the Union. */ abroad?: boolean;
  /** What it takes: to a door, to a point or both. */
  kinds: ('door' | 'point')[];
  ready: (settings: Settings) => boolean;
  create: (settings: Settings, sending: Sending) => Promise<Made>;
  label?: (settings: Settings, made: { outside: string; tracking: string; abroad?: boolean }) => Promise<Buffer>;
  hear?: (settings: Settings, made: { outside: string; tracking: string }) => Promise<Heard>;
  /** Asks a courier to come. Gives the number of the order. */
  collect?: (settings: Settings, pickup: Pickup) => Promise<string>;
  link: (tracking: string) => string;
}
/** Takes "Długa 5/7" apart, as carriers want the number of the house on its own. */
export function splitStreet(value: string): { street: string; house: string; flat: string } {
  const found = /^(.*?\D)\s*(\d+\s?[a-z]?(?:-\d+[a-z]?)?)(?:\s*(?:\/|m\.?|lok\.?)\s*(\w+))?$/i.exec(value.trim());
  return found
    ? { street: found[1].trim().replace(/,$/, ''), house: found[2].replace(/\s/g, ''), flat: found[3] ?? '' }
    : { street: value.trim(), house: '', flat: '' };
}
/** Nine digits for Polish numbers, which is the form all of them accept. */
export const phoneOf = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  return digits.length > 9 && /^(00)?48/.test(digits) ? digits.replace(/^(00)?48/, '') : digits;
};
/** A number with its country in front of it when the parcel leaves Poland. */
const phoneTo = (one: Party): string =>
  one.country === 'PL'
    ? phoneOf(one.phone)
    : one.phone
        .replace(/[^\d+]/g, '')
        .replace(/^00/, '+')
        .replace(/(?!^)\+/g, '');
/** Polish codes go without the dash; elsewhere letters are a part of them. */
const zipOf = (one: Party): string => one.postcode.replace(one.country === 'PL' ? /\D/g : /[^\dA-Z]/gi, '');
const decimal = (cents: number): string => (cents / 100).toFixed(2);
const live = (settings: Settings, name: string): boolean => settings[`${name}_mode`] === 'live';
/** A test copy of a site must never order a real parcel. */
const allowed = (settings: Settings, name: string): boolean => !live(settings, name) || !isTest();
const first = (one: Party): { first_name: string; last_name: string } => {
  const [head, ...rest] = one.name.trim().split(/\s+/);
  return { first_name: head || '-', last_name: rest.join(' ') || '-' };
};
const box = (value: string, most: number): string => value.trim().slice(0, most);
const pdf = (value: unknown, name: string): Buffer => {
  const data = Buffer.from(String(value ?? ''), 'base64');
  if (data.length < 50) throw new Error(t('{name} nie oddaje etykiety. Spróbuj za chwilę.', { name }));
  return data;
};

const shipx = async (settings: Settings, path: string, body?: unknown): Promise<Response> => {
  let response: Response;
  const host = live(settings, 'inpost') ? 'api-shipx-pl.easypack24.net' : 'sandbox-api-shipx-pl.easypack24.net';
  try {
    response = await fetch(`https://${host}/v1${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${secret(settings.inpost_token).trim()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new Error(t('{name} nie odpowiada.', { name: 'InPost' }), { cause: error });
  }
  if (response.ok) return response;
  const said: any = await response.json().catch(() => null);
  // Details come as nested objects with names of fields, which tell the owner what to correct.
  const reason =
    [
      said?.description ?? said?.message ?? said?.error,
      said?.details && Object.keys(said.details).length ? JSON.stringify(said.details) : '',
    ]
      .filter(Boolean)
      .join(' ') || String(response.status);
  const text = t('{name} odmawia: {reason}', { name: 'InPost', reason: reason.slice(0, 600) });
  throw response.status < 500 && ![408, 429].includes(response.status) ? new Refused(text) : new Error(text);
};
const INPOST: Record<string, ParcelState> = {
  created: 'ready',
  offers_prepared: 'ready',
  offer_selected: 'ready',
  confirmed: 'ready',
  ready_to_pickup: 'waiting',
  pickup_reminder_sent: 'waiting',
  ready_to_pickup_from_pok: 'waiting',
  ready_to_pickup_from_branch: 'waiting',
  stack_in_box_machine: 'waiting',
  stack_in_customer_service_point: 'waiting',
  delivered: 'delivered',
  returned_to_sender: 'returned',
  canceled: 'cancelled',
};
const peer = (one: Party): object => ({
  ...(one.company ? { company_name: one.company } : {}),
  ...first(one),
  email: one.email,
  phone: phoneOf(one.phone),
  address: {
    street: one.street || one.city,
    building_number: [one.house || '-', one.flat].filter(Boolean).join('/'),
    city: one.city,
    post_code: one.postcode,
    country_code: one.country,
  },
});
const inpost: Carrier = {
  id: 'inpost',
  name: 'InPost',
  kinds: ['point', 'door'],
  ready: (settings) => !!(settings.inpost_org && secret(settings.inpost_token)) && allowed(settings, 'inpost'),
  create: async (settings, { sender, receiver, point, weight, size, sides, cod, insurance, reference }) => {
    const { address, ...person } = peer(receiver) as any;
    const how = String(settings.inpost_sending || 'dispatch_order');
    const cover = Math.max(insurance, cod);
    const response = await shipx(settings, `/organizations/${encodeURIComponent(String(settings.inpost_org).trim())}/shipments`, {
      sender: peer(sender),
      receiver: point ? person : { ...person, address },
      parcels: [
        point
          ? { template: { S: 'small', M: 'medium', L: 'large' }[size] }
          : {
              dimensions: { length: String(sides[0] * 10), width: String(sides[1] * 10), height: String(sides[2] * 10), unit: 'mm' },
              weight: { amount: (weight / 1000).toFixed(2), unit: 'kg' },
              is_non_standard: false,
            },
      ],
      ...(cover ? { insurance: { amount: cover / 100, currency: 'PLN' } } : {}),
      ...(cod ? { cod: { amount: cod / 100, currency: 'PLN' } } : {}),
      service: point ? 'inpost_locker_standard' : 'inpost_courier_standard',
      reference: reference.slice(0, 100),
      custom_attributes: {
        sending_method: point || how === 'dispatch_order' ? how : 'dispatch_order',
        ...(point ? { target_point: point } : {}),
        ...(point && how !== 'dispatch_order' && settings.inpost_dropoff
          ? { dropoff_point: String(settings.inpost_dropoff).trim().toUpperCase() }
          : {}),
      },
    });
    const { id, tracking_number: tracking } = (await response.json()) as { id: number; tracking_number: string | null };
    return { outside: String(id), tracking: tracking ?? '' };
  },
  label: async (settings, { outside }) =>
    Buffer.from(
      await (
        await shipx(
          settings,
          `/shipments/${encodeURIComponent(outside)}/label?format=Pdf&type=${settings.label_size === 'A4' ? 'normal' : 'A6'}`,
        )
      ).arrayBuffer(),
    ),
  hear: async (settings, { outside }) => {
    const { status, tracking_number: tracking } = (await (await shipx(settings, `/shipments/${encodeURIComponent(outside)}`)).json()) as {
      status: string;
      tracking_number: string | null;
    };
    return { state: INPOST[status] ?? 'moving', text: status, tracking: tracking ?? '' };
  },
  collect: async (settings, { parcels, sender }) => {
    const { address, phone, email } = peer(sender) as any;
    const { id } = (await (
      await shipx(settings, `/organizations/${encodeURIComponent(String(settings.inpost_org).trim())}/dispatch_orders`, {
        shipments: parcels.map((one) => one.outside),
        name: sender.company || sender.name,
        phone,
        email,
        address,
      })
    ).json()) as { id: number };
    return String(id);
  },
  link: (tracking) => `https://inpost.pl/sledzenie-przesylek?number=${encodeURIComponent(tracking)}`,
};

const DPD = 'http://dpdservices.dpd.com.pl/';
const dpdCall = (settings: Settings, method: string, inside: string[]): Promise<any> =>
  soap({
    name: 'DPD',
    url: `https://${live(settings, 'dpd') ? 'dpdservices' : 'dpdservicesdemo'}.dpd.com.pl/DPDPackageObjServicesService/DPDPackageObjServices`,
    body: `<d:${method} xmlns:d="${DPD}">${inside.join('')}${el('authDataV1', [el('login', settings.dpd_login), el('masterFid', settings.dpd_fid), el('password', secret(settings.dpd_password))])}</d:${method}>`,
  });
const dpdParty = (one: Party, fid?: unknown): string[] => [
  el('address', box([one.street, [one.house, one.flat].filter(Boolean).join('/')].filter(Boolean).join(' '), 100)),
  el('city', box(one.city, 50)),
  el('company', box(one.company, 100)),
  el('countryCode', one.country),
  el('email', box(one.email, 100)),
  el('fid', fid as string),
  el('name', box(one.name, 100)),
  el('phone', phoneTo(one)),
  el('postalCode', zipOf(one)),
];
const dpdSaid = (one: any): string =>
  [one, ...list(one?.Parcels?.Parcel)]
    .flatMap((part) => list(part?.ValidationDetails?.ValidationInfo))
    .map((info) => [info.FieldNames, info.Info].filter(Boolean).join(': '))
    .join('; ');
/** Codes of the events that DPD describes as the end of the way, a wait for the receiver or a way back. */
const DPD_DONE = /^(1901\d\d|1902\d\d|5013(00|04|40)|51190[123]|60010[34]|70190[12])$/;
const DPD_BACK = /^(23040[38]|5006(1[0-7]|24|29|3[03579]|4[279]|61|8[45]))$/;
const DPD_NOTE = /^(1703|5117|2403|2503)/;
/** The state after everything that has happened. A parcel that turned back stays so, also when the shop has got it. */
function stateOf<T>(
  events: T[],
  code: (one: T) => string,
  { back, done, waits, ready }: { back: RegExp; done: RegExp; waits: RegExp; ready: RegExp },
): ParcelState {
  if (events.some((one) => back.test(code(one)))) return 'returned';
  if (events.some((one) => done.test(code(one)))) return 'delivered';
  const last = code(events.at(-1)!);
  return waits.test(last) ? 'waiting' : ready.test(last) ? 'ready' : 'moving';
}
const dpd: Carrier = {
  id: 'dpd',
  name: 'DPD',
  abroad: true,
  kinds: ['door', 'point'],
  ready: (settings) => !!(settings.dpd_login && settings.dpd_fid && secret(settings.dpd_password)) && allowed(settings, 'dpd'),
  create: async (settings, { sender, receiver, point, weight, sides, cod, insurance, reference }) => {
    const answer = await dpdCall(settings, 'generatePackagesNumbersV9', [
      el('openUMLFeV11', [
        el('packages', [
          el('parcels', [
            el('weight', (weight / 1000).toFixed(2)),
            el('sizeX', sides[0]),
            el('sizeY', sides[1]),
            el('sizeZ', sides[2]),
            el('content', reference),
          ]),
          el('payerType', 'SENDER'),
          el('receiver', dpdParty(receiver)),
          el('ref1', box(reference, 27)),
          el('sender', dpdParty(sender, settings.dpd_fid)),
          el('services', [
            ...(cod ? [el('cod', [el('amount', decimal(cod)), el('currency', 'PLN')])] : []),
            ...(insurance ? [el('declaredValue', [el('amount', decimal(insurance)), el('currency', 'PLN')])] : []),
            ...(point ? [el('dpdPickup', [el('pudo', point)])] : []),
          ]),
        ]),
      ]),
      el('pkgNumsGenerationPolicyV1', 'ALL_OR_NOTHING'),
      el('langCode', 'PL'),
    ]);
    const [parcel] = list(answer.return?.Packages?.Package);
    const waybill = list(parcel?.Parcels?.Parcel)[0]?.Waybill;
    if (answer.return?.Status !== 'OK' || !waybill)
      throw new Refused(t('{name} odmawia: {reason}', { name: 'DPD', reason: dpdSaid(parcel) || String(answer.return?.Status ?? '') }));
    return { outside: String(answer.return.SessionId), tracking: String(waybill) };
  },
  label: async (settings, { outside, abroad }) => {
    const answer = await dpdCall(settings, 'generateSpedLabelsV4', [
      el('dpdServicesParamsV1', [
        el('policy', 'STOP_ON_FIRST_ERROR'),
        el('session', [el('sessionId', outside), el('sessionType', abroad ? 'INTERNATIONAL' : 'DOMESTIC')]),
      ]),
      el('outputDocFormatV1', 'PDF'),
      el('outputDocPageFormatV1', settings.label_size === 'A4' ? 'A4' : 'LBL_PRINTER'),
      el('outputLabelType', 'BIC3'),
    ]);
    return pdf(answer.return?.documentData, 'DPD');
  },
  hear: async (settings, { tracking }) => {
    const answer = await soap({
      name: 'DPD',
      url: 'https://dpdinfoservices.dpd.com.pl/DPDInfoServicesObjEventsService/DPDInfoServicesObjEvents',
      body: `<e:getEventsForWaybillV1 xmlns:e="http://events.dpdinfoservices.dpd.com.pl/">${[el('waybill', tracking), el('eventsSelectType', 'ALL'), el('language', 'PL'), el('authDataV1', [el('login', settings.dpd_login), el('password', secret(settings.dpd_password))])].join('')}</e:getEventsForWaybillV1>`,
    });
    const events = list(answer.return?.eventsList)
      .filter((one) => one.businessCode && !DPD_NOTE.test(one.businessCode))
      .sort((a, b) => String(a.eventTime).localeCompare(String(b.eventTime)));
    return events.length
      ? {
          state: stateOf(events, (one) => String(one.businessCode), {
            back: DPD_BACK,
            done: DPD_DONE,
            waits: /^(511201|502300)$/,
            ready: /^030103$/,
          }),
          text: String(events.at(-1).description ?? ''),
        }
      : { state: null, text: '' };
  },
  collect: async (settings, { day, from, to, parcels, sender }) => {
    const weights = parcels.map((one) => one.weight / 1000);
    const who = [
      el('customerFullName', sender.company || sender.name),
      el('customerName', sender.name),
      el('customerPhone', phoneOf(sender.phone)),
    ];
    const answer = await dpdCall(settings, 'packagesPickupCallV4', [
      el('dpdPickupParamsV3', [
        el('operationType', 'INSERT'),
        // One courier takes everything, so a single Polish parcel makes it an ordinary call.
        el('orderType', parcels.every((one) => one.abroad) ? 'INTERNATIONAL' : 'DOMESTIC'),
        el('pickupCallSimplifiedDetails', [
          el('packagesParams', [
            el('dox', false),
            el('pallet', false),
            el('parcelMaxDepth', 60),
            el('parcelMaxHeight', 60),
            el('parcelMaxWeight', Math.max(...weights)),
            el('parcelMaxWidth', 60),
            el('parcelsCount', parcels.length),
            el('parcelsWeight', Number(weights.reduce((sum, one) => sum + one, 0).toFixed(2))),
            el('standardParcel', true),
          ]),
          el('pickupCustomer', who),
          el('pickupPayer', [el('payerName', sender.company || sender.name), el('payerNumber', settings.dpd_fid)]),
          el('pickupSender', [
            el('senderAddress', `${sender.street} ${sender.house}`),
            el('senderCity', sender.city),
            el('senderFullName', sender.company || sender.name),
            el('senderName', sender.name),
            el('senderPhone', phoneOf(sender.phone)),
            el('senderPostalCode', sender.postcode.replace(/\D/g, '')),
          ]),
        ]),
        el('pickupDate', day),
        el('pickupTimeFrom', from),
        el('pickupTimeTo', to),
        el('waybillsReady', true),
      ]),
    ]);
    const number = answer.return?.orderNumber;
    if (!number)
      throw new Refused(
        t('{name} odmawia: {reason}', { name: 'DPD', reason: JSON.stringify(answer.return?.statusInfo ?? '').slice(0, 300) }),
      );
    return String(number);
  },
  link: (tracking) => `https://tracktrace.dpd.com.pl/parcelDetails?typ=1&p1=${encodeURIComponent(tracking)}`,
};

const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
/** The description of DHL makes every field obligatory, so those with nothing in them are sent as openly empty. */
const whole = (names: string, parts: string[]): string[] => [
  ...parts,
  ...names
    .split(' ')
    .filter((name) => !parts.some((part) => part.startsWith(`<${name}>`)))
    .map((name) => `<${name} xsi:nil="true"/>`),
];
const dhlCall = (settings: Settings, method: string, inside: string[]): Promise<any> => {
  // The address is the namespace as well.
  const url = `https://${live(settings, 'dhl') ? '' : 'sandbox.'}dhl24.com.pl/webapi2/provider/service.html?ws=1`;
  return soap({
    name: 'DHL',
    url,
    action: `${url}#${method}`,
    body: `<d:${method} xmlns:d="${url}" xmlns:xsi="${XSI}">${el('authData', [el('username', settings.dhl_login), el('password', secret(settings.dhl_password))])}${inside.join('')}</d:${method}>`,
  });
};
const dhlPlace = (one: Party): string[] => [
  el('name', box(one.company || one.name, 60)),
  el('postalCode', zipOf(one)),
  el('city', box(one.city, 17)),
  el('street', box(one.street || one.city, 35)),
  el('houseNumber', box(one.house || '-', 10)),
  el('apartmentNumber', box(one.flat, 10)),
  el('contactPerson', box(one.name, 50)),
  el('contactPhone', phoneTo(one)),
  el('contactEmail', one.email),
];
const PLACE = 'apartmentNumber contactPerson contactPhone contactEmail';
const DHL: Record<string, ParcelState> = {
  DOR: 'delivered',
  AWI: 'moving',
  LP: 'moving',
  LK: 'moving',
  SORT: 'moving',
  DWP: 'moving',
  EDWP: 'ready',
  ZWN: 'returned',
};
/** Points near a postcode. DHL has no list of all of them. */
export const dhlPoints = async (settings: Settings, postcode: string): Promise<any[]> =>
  list(
    (
      await dhlCall(settings, 'getNearestServicepointsAll', [
        el('structure', [el('postcode', postcode.replace(/\D/g, '')), '<city xsi:nil="true"/>', el('radius', 15)]),
      ])
    ).getNearestServicepointsAllResult?.points?.item,
  ).filter((one) => typeof one === 'object');
const dhl: Carrier = {
  id: 'dhl',
  name: 'DHL',
  abroad: true,
  kinds: ['door', 'point'],
  ready: (settings) => !!(settings.dhl_login && settings.dhl_account && secret(settings.dhl_password)) && allowed(settings, 'dhl'),
  create: async (settings, { sender, receiver, point, weight, sides, cod, insurance, reference }) => {
    // Cash on delivery is only taken together with insurance of at least the same amount.
    const cover = Math.max(insurance, cod);
    const answer = await dhlCall(settings, 'createShipments', [
      el('shipments', [
        el(
          'item',
          whole('neighbour comment shipmentId created orderStatus customs wayBill servicePointAccountNumber additionalInfo', [
            el('shipper', whole(`nip ${PLACE}`, dhlPlace(sender))),
            el(
              'receiver',
              whole(`isPackstation isPostfiliale postnummer ${PLACE}`, [
                el('addressType', receiver.company ? 'B' : 'C'),
                el('country', receiver.country),
                ...dhlPlace(receiver),
              ]),
            ),
            el('pieceList', [
              el(
                'item',
                whole('blpPieceId euroReturn', [
                  el('type', 'PACKAGE'),
                  el('width', sides[1]),
                  el('height', sides[2]),
                  el('length', sides[0]),
                  el('weight', Math.max(1, Math.ceil(weight / 1000))),
                  el('quantity', 1),
                  el('nonStandard', false),
                ]),
              ),
            ]),
            el(
              'payment',
              whole('costsCenter', [
                el('paymentMethod', 'BANK_TRANSFER'),
                el('payerType', 'SHIPPER'),
                el('accountNumber', settings.dhl_account),
              ]),
            ),
            el(
              'service',
              whole(
                'deliveryEvening deliveryOnSaturday pickupOnSaturday collectOnDelivery collectOnDeliveryValue collectOnDeliveryForm collectOnDeliveryReference insurance insuranceValue returnOnDelivery returnOnDeliveryReference proofOfDelivery selfCollect predeliveryInformation deliveryToNeighbour preaviso additionalService eRodemail ageVer vip',
                [
                  // Connect is the service for other countries of the Union.
                  el('product', point ? 'SP' : receiver.country === 'PL' ? 'AH' : 'EK'),
                  ...(cod
                    ? [
                        el('collectOnDelivery', true),
                        el('collectOnDeliveryValue', decimal(cod)),
                        el('collectOnDeliveryForm', 'BANK_TRANSFER'),
                      ]
                    : []),
                  ...(cover ? [el('insurance', true), el('insuranceValue', decimal(cover))] : []),
                ],
              ),
            ),
            el('shipmentDate', new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' })),
            el('skipRestrictionCheck', true),
            el('content', box(reference, 30)),
            el('reference', box(reference, 200)),
            ...(point ? [el('servicePointAccountNumber', point)] : []),
          ]),
        ),
      ]),
    ]);
    const [made] = list(answer.createShipmentsResult?.item);
    if (!made?.shipmentId) throw new Refused(t('{name} odmawia: {reason}', { name: 'DHL', reason: '-' }));
    return { outside: String(made.shipmentId), tracking: String(made.shipmentId) };
  },
  label: async (settings, { outside }) =>
    pdf(
      list(
        (
          await dhlCall(settings, 'getLabels', [
            el('itemsToPrint', [el('item', [el('labelType', settings.label_size === 'A4' ? 'LP' : 'BLP'), el('shipmentId', outside)])]),
          ])
        ).getLabelsResult?.item,
      )[0]?.labelData,
      'DHL',
    ),
  hear: async (settings, { outside }) => {
    const events = list(
      (await dhlCall(settings, 'getTrackAndTraceInfo', [el('shipmentId', outside)])).getTrackAndTraceInfoResult?.events?.item,
    ).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    const last = events.at(-1);
    return last ? { state: DHL[last.status] ?? 'moving', text: String(last.description || last.status) } : { state: null, text: '' };
  },
  collect: async (settings, { day, from, to, parcels }) => {
    const answer = await dhlCall(settings, 'bookCourier', [
      el('pickupDate', day),
      el('pickupTimeFrom', from),
      el('pickupTimeTo', to),
      '<additionalInfo xsi:nil="true"/>',
      el(
        'shipmentIdList',
        parcels.map((one) => el('item', one.outside)),
      ),
      '<shipmentOrderInfo xsi:nil="true"/><courierWithLabel xsi:nil="true"/>',
    ]);
    const [number] = list(answer.bookCourierResult?.item);
    if (!number) throw new Refused(t('{name} odmawia: {reason}', { name: 'DHL', reason: '-' }));
    return String(number['#text'] ?? number);
  },
  link: (tracking) => `https://www.dhl.com/pl-pl/home/tracking/tracking-parcel.html?submit=1&tracking-id=${encodeURIComponent(tracking)}`,
};

/** Name of the namespace, which looks like an address but is not one that is called. */
const RUCH = 'https://91.242.220.103/WebServicePwR';
const orlenCall = (settings: Settings, method: string, inside: string[]): Promise<any> =>
  soap({
    name: 'ORLEN Paczka',
    url: live(settings, 'orlen')
      ? 'https://api.orlenpaczka.pl/WebServicePwRProd/WebServicePwR.asmx'
      : 'https://api-test.orlenpaczka.pl/WebServicePwR/WebServicePwR.asmx',
    action: `${RUCH}/${method}`,
    body: `<${method} xmlns="${RUCH}">${inside.join('')}</${method}>`,
  });
/** Rows of a .NET data set, wherever it is in the answer. */
function rows(value: any): any[] {
  if (!value || typeof value !== 'object') return [];
  if ('NewDataSet' in value)
    return Object.entries(value.NewDataSet || {})
      .flatMap(([, one]) => list(one))
      .filter((one) => typeof one === 'object');
  return Object.values(value).flatMap((one) => rows(one));
}
const ORLEN: Record<string, ParcelState> = {
  200: 'ready',
  201: 'cancelled',
  690: 'waiting',
  691: 'waiting',
  695: 'waiting',
  696: 'waiting',
  709: 'returned',
  790: 'returned',
  900: 'returned',
  1220: 'returned',
  1000: 'delivered',
  1100: 'delivered',
};
const orlen: Carrier = {
  id: 'orlen',
  name: 'ORLEN Paczka',
  kinds: ['point'],
  ready: (settings) => !!(settings.orlen_partner && secret(settings.orlen_key)) && allowed(settings, 'orlen'),
  create: async (settings, { sender, receiver, point, size, cod, insurance, reference }) => {
    const [to, from] = [first(receiver), first(sender)];
    const answer = await orlenCall(settings, 'GenerateLabelBusinessPackTwo', [
      el('PartnerID', settings.orlen_partner),
      el('PartnerKey', secret(settings.orlen_key)),
      el('DestinationCode', point),
      el('BoxSize', size),
      el('PackValue', insurance || cod || ''),
      el('CashOnDelivery', cod > 0),
      ...(cod ? [el('AmountCashOnDelivery', cod)] : []),
      el('Insurance', insurance > 0),
      el('EMail', receiver.email),
      el('FirstName', box(to.first_name, 30)),
      el('LastName', box(to.last_name, 30)),
      el('CompanyName', box(receiver.company, 70)),
      el('PhoneNumber', phoneOf(receiver.phone)),
      el('SenderEMail', sender.email),
      el('SenderFirstName', box(from.first_name, 30)),
      el('SenderLastName', box(from.last_name, 30)),
      el('SenderCompanyName', box(sender.company, 70)),
      el('SenderStreetName', box(sender.street, 30)),
      el('SenderBuildingNumber', box(sender.house || '-', 10)),
      el('SenderFlatNumber', sender.flat),
      el('SenderCity', box(sender.city, 30)),
      el('SenderPostCode', sender.postcode),
      el('SenderPhoneNumber', phoneOf(sender.phone)),
      el('SenderOrders', box(reference, 30)),
      ...(cod ? [el('TransferDescription', box(reference.replace(/[^\w ]/g, ' '), 70))] : []),
      el('PrintAdress', 1),
      el('PrintType', 1),
    ]);
    const [row] = rows(answer.GenerateLabelBusinessPackTwoResult);
    // The first few numbers only warn that the point has got a new code.
    if (!row?.PackCode_RUCH || !['000', '0', '006', '007', '008', '6', '7', '8'].includes(String(row.Err)))
      throw new Refused(t('{name} odmawia: {reason}', { name: 'ORLEN Paczka', reason: String(row?.ErrDes ?? '-') }));
    return { outside: String(row.PackCode_RUCH), tracking: String(row.PackCode_RUCH), label: pdf(answer.LabelData, 'ORLEN Paczka') };
  },
  hear: async (settings, { tracking }) => {
    const [row] = rows(
      (
        await orlenCall(settings, 'GiveMePackStatus', [
          el('PackCode', tracking),
          el('PartnerID', settings.orlen_partner),
          el('PartnerKey', secret(settings.orlen_key)),
        ])
      ).GiveMePackStatusResult,
    );
    return row?.Trans
      ? { state: ORLEN[Number(row.Trans)] ?? 'moving', text: String(row.Trans_Des ?? row.Trans) }
      : { state: null, text: '' };
  },
  link: (tracking) => `https://www.orlenpaczka.pl/sledz-paczke/?numer=${encodeURIComponent(tracking)}`,
};

const POST = 'http://e-nadawca.poczta-polska.pl';
const postCall = (settings: Settings, method: string, inside: string): Promise<any> =>
  soap({
    name: 'Poczta Polska',
    url: live(settings, 'post') ? 'https://e-nadawca.api.poczta-polska.pl/websrv/' : 'https://int-e-nadawca.api.poczta-polska.pl/websrv/',
    action: `https://e-nadawca.poczta-polska.pl/${method}`,
    basic: `${settings.post_login}:${secret(settings.post_password)}`,
    body: `<p:${method} xmlns:p="${POST}" xmlns:xsi="${XSI}">${inside}</p:${method}>`,
  });
const postPlace = (name: string, one: Party): string =>
  `<${name}${attributes({ nazwa: box(one.company || one.name, 60), nazwa2: one.company ? box(one.name, 60) : undefined, ulica: box(one.street || one.city, 35), numerDomu: box(one.house || '-', 11), numerLokalu: box(one.flat, 11), miejscowosc: box(one.city, 63), kodPocztowy: one.postcode.replace(/\D/g, ''), kraj: 'Polska', email: box(one.email, 50), mobile: phoneOf(one.phone) })}/>`;
/** Post offices, shops and lockers of one voivodeship that give parcels out. */
export const postPoints = async (settings: Settings, region: string): Promise<any[]> =>
  list((await postCall(settings, 'getPlacowkiPocztowe', el('idWojewodztwo', region))).placowka).filter((one) => typeof one === 'object');
const WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss';
const post: Carrier = {
  id: 'post',
  name: 'Pocztex',
  kinds: ['door', 'point'],
  ready: (settings) => !!(settings.post_login && secret(settings.post_password)) && allowed(settings, 'post'),
  create: async (settings, { sender, receiver, point, weight, size, cod, insurance, reference, account }) => {
    const guid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
    if (cod && account.length !== 26) throw new Refused(t('Do pobrania przez Pocztę wpisz w ustawieniach dostawy numer konta, 26 cyfr.'));
    const answer = await postCall(
      settings,
      'addShipment',
      `<przesylki xsi:type="p:pocztex2021KurierType"${attributes({ guid, opis: box(reference, 100) })}>${postPlace('adres', receiver)}${postPlace('nadawca', sender)}${cod ? `<pobranie${attributes({ sposobPobrania: 'RACHUNEK_BANKOWY', kwotaPobrania: cod, nrb: account, tytulem: box(reference, 30) })}/>` : ''}${insurance ? `<ubezpieczenie${attributes({ rodzaj: 'STANDARD', kwota: insurance, akceptacjaOWU: 'true' })}/>` : ''}${el('masa', Math.max(1, Math.round(weight)))}${el('format', size)}${el('numerPrzesylkiKlienta', box(reference, 25))}${point ? `<punktOdbioru${attributes({ id: point })}/>` : ''}</przesylki>`,
    );
    const [said] = list(answer.retval);
    const wrong = list(said?.error)
      .map((one) => one.errorDesc)
      .filter(Boolean)
      .join('; ');
    if (wrong || !said?.numerNadania) throw new Refused(t('{name} odmawia: {reason}', { name: 'Poczta Polska', reason: wrong || '-' }));
    return { outside: String(said.guid ?? guid), tracking: String(said.numerNadania) };
  },
  label: async (settings, { outside }) =>
    pdf(
      list(
        (
          await postCall(
            settings,
            'getPrintForParcel',
            `${el('guid', outside)}${el('type', [el('kind', 'ADDRESS_LABEL'), el('method', 'ALL_PARCELS_IN_ONE_FILE'), el('format', 'PDF_FORMAT')])}`,
          )
        ).printResult,
      )[0]?.print,
      'Poczta Polska',
    ),
  hear: async (_settings, { tracking }) => {
    // The Post gives this login in its documentation to everybody who asks about single parcels.
    const answer = await soap({
      name: 'Poczta Polska',
      url: 'https://tt.poczta-polska.pl/Sledzenie/services/Sledzenie',
      action: 'urn:sprawdzPrzesylke',
      head: `<w:Security soapenv:mustUnderstand="1" xmlns:w="${WSSE}-wssecurity-secext-1.0.xsd"><w:UsernameToken><w:Username>sledzeniepp</w:Username><w:Password Type="${WSSE}-username-token-profile-1.0#PasswordText">PPSA</w:Password></w:UsernameToken></w:Security>`,
      body: `<t:sprawdzPrzesylke xmlns:t="http://sledzenie.pocztapolska.pl">${el('t:numer', tracking)}</t:sprawdzPrzesylke>`,
    });
    const events = list(answer.return?.danePrzesylki?.zdarzenia?.zdarzenie)
      .filter((one) => typeof one.kod === 'string' && !/^P_(W(EMAIL|SMS|PUSH|VOICE|FAX|SEM|SSMS)|PO[OZ][ES]|UKEPO)/.test(one.kod))
      .sort((a, b) => String(a.czas).localeCompare(String(b.czas)));
    return events.length
      ? {
          state: stateOf(events, (one) => one.kod, {
            back: /^(E|P_NDZK?|P_ZDUN|P_ZZPZ|P_CZDKN)$/,
            done: /^P_(D|DS|OWP|OWU|OWUK|S|WUPD)$/,
            waits: /^P_(A|PA|DDP|POW[ES])$/,
            ready: /^(EN_PP|P_REJ_KN1?)$/,
          }),
          text: String(events.at(-1).nazwa ?? ''),
        }
      : { state: null, text: '' };
  },
  // Parcels wait in a buffer until they are handed over, which is what makes the Post expect them.
  collect: async (settings) => {
    const answer = await postCall(settings, 'sendEnvelope', settings.post_office ? el('urzadNadania', settings.post_office) : '');
    const wrong = list(answer.error)
      .map((one) => one.errorDesc)
      .filter(Boolean)
      .join('; ');
    if (wrong || !answer.idEnvelope) throw new Refused(t('{name} odmawia: {reason}', { name: 'Poczta Polska', reason: wrong || '-' }));
    return String(answer.idEnvelope);
  },
  link: (tracking) => `https://emonitoring.poczta-polska.pl/?numer=${encodeURIComponent(tracking)}`,
};
export const CARRIERS: Carrier[] = [inpost, dpd, dhl, orlen, post];
export const carrierOf = (id: string): Carrier | undefined => CARRIERS.find((one) => one.id === id);
