'use strict';

/**
 * Application for Zapier. Triggers are instant: Pressa itself sends every event to the address
 * Zapier gives, and takes the address off its list when a Zap is switched off.
 */
const base = (bundle) => `${String(bundle.authData.site).replace(/\/+$/, '')}/api/v1`;

const authentication = {
  type: 'custom',
  fields: [
    { key: 'site', label: 'Address of the site', required: true, helpText: 'For example https://example.com' },
    {
      key: 'key',
      label: 'API key',
      required: true,
      type: 'password',
      helpText: 'Make it in the panel, under your account, API keys. For triggers the account has to be allowed to change settings.',
    },
  ],
  test: async (z, bundle) => {
    // Needs the key, so a wrong one is noticed at once.
    await z.request({ url: `${base(bundle)}/folders` });
    return (await z.request({ url: `${base(bundle)}/` })).data;
  },
  connectionLabel: '{{title}}',
};
const withKey = (request, z, bundle) => {
  if (bundle.authData && bundle.authData.key) request.headers.Authorization = `Bearer ${bundle.authData.key}`;
  return request;
};
const readable = (response, z) => {
  if (response.status >= 400 && response.status !== 410) {
    const message = response.data && response.data.error ? response.data.error : `The site answered ${response.status}`;
    throw response.status === 401
      ? new z.errors.Error(message, 'AuthenticationError', 401)
      : new z.errors.Error(message, 'Error', response.status);
  }
  return response;
};

/** A trigger for one event. Every item needs an `id`, by which Zapier tells whether it has seen it. */
const trigger = (event, noun, label, description, sample, idOf = (data) => data.id) => {
  const key = event.replace('.', '_');
  return [
    key,
    {
      key,
      noun,
      display: { label, description },
      operation: {
        type: 'hook',
        performSubscribe: async (z, bundle) =>
          (await z.request({ method: 'POST', url: `${base(bundle)}/hooks`, body: { url: bundle.targetUrl, event } })).data,
        performUnsubscribe: async (z, bundle) => {
          await z.request({ method: 'DELETE', url: `${base(bundle)}/hooks/${bundle.subscribeData.id}`, skipThrowForStatus: true });
          return {};
        },
        perform: (z, bundle) => {
          const { data } = bundle.cleanedRequest;
          return [{ ...data, id: String(idOf(data)) }];
        },
        // Entries can be listed while a Zap is being made; for the rest the sample has to do.
        performList: async (z, bundle) =>
          event.startsWith('post.')
            ? (await z.request({ url: `${base(bundle)}/content/post`, params: { per_page: 3 } })).data.items.map((item) => ({
                ...item,
                id: String(item.id),
              }))
            : [sample],
        sample,
      },
    },
  ];
};
const entry = {
  id: '12',
  type: 'post',
  title: 'A new entry',
  slug: 'a-new-entry',
  status: 'publish',
  language: 'en',
  url: 'https://example.com/a-new-entry/',
  published_at: '2026-01-01T10:00:00.000Z',
  updated_at: '2026-01-01T10:00:00.000Z',
  version: 1,
};
const order = {
  id: '7',
  number: '2026/7',
  status: 'paid',
  email: 'ann@example.com',
  total: 129.9,
  currency: 'PLN',
  payment: 'transfer',
  shipping: 'parcel',
  customer: { name: 'Ann Example', phone: '', company: '' },
  paid_at: null,
  created_at: '2026-01-01T10:00:00.000Z',
};
const triggers = Object.fromEntries([
  trigger('post.published', 'Entry', 'New Published Entry', 'Triggers when an entry goes live.', entry),
  trigger(
    'post.updated',
    'Entry',
    'Updated Entry',
    'Triggers when a published entry is changed.',
    entry,
    (data) => `${data.id}-${data.version}`,
  ),
  trigger('comment.created', 'Comment', 'New Comment', 'Triggers when somebody comments.', {
    id: '3',
    post_id: 12,
    author: 'Ann',
    email: 'ann@example.com',
    status: 'pending',
    content: 'Hello',
    created_at: '2026-01-01T10:00:00.000Z',
  }),
  trigger(
    'form.sent',
    'Form Entry',
    'New Form Entry',
    'Triggers when somebody sends a form.',
    {
      id: 'Contact-2026-01-01T10:00:00.000Z',
      form: 'Contact',
      email: 'ann@example.com',
      fields: { Name: 'Ann', Message: 'Hello' },
      sent_at: '2026-01-01T10:00:00.000Z',
    },
    (data) => `${data.form}-${data.sent_at}`,
  ),
  trigger('order.created', 'Order', 'New Order', 'Triggers when somebody buys something.', order),
  trigger(
    'order.status',
    'Order',
    'Changed Order Status',
    'Triggers when an order is paid, sent or cancelled.',
    { ...order, before: 'new' },
    (data) => `${data.id}-${data.status}`,
  ),
  trigger('booking.made', 'Booking', 'New Booking', 'Triggers when somebody books a time or a seat.', {
    id: '5',
    service: 'Haircut',
    starts_at: '2026-01-02T10:00:00.000Z',
    people: 1,
    name: 'Ann',
    email: 'ann@example.com',
    phone: '',
    status: 'confirmed',
  }),
]);

const TYPE = {
  key: 'type',
  label: 'Type of content',
  default: 'post',
  required: true,
  helpText: 'Name used in addresses, such as post or page.',
};
const FIELDS = [
  { key: 'title', label: 'Title', required: true },
  { key: 'content', label: 'Text', type: 'text', helpText: 'HTML.' },
  { key: 'excerpt', label: 'Summary', type: 'text' },
  { key: 'status', label: 'Status', choices: { draft: 'Draft', pending: 'Waiting for approval', publish: 'Published' }, default: 'draft' },
  { key: 'slug', label: 'Address' },
  { key: 'published_at', label: 'Date of publication', type: 'datetime' },
];
const body = (input, names) =>
  Object.fromEntries(names.filter((name) => input[name] !== undefined && input[name] !== '').map((name) => [name, input[name]]));
const NAMES = FIELDS.map((field) => field.key);
const creates = {
  create_entry: {
    key: 'create_entry',
    noun: 'Entry',
    display: { label: 'Create Entry', description: 'Adds an entry, a draft unless you say otherwise.' },
    operation: {
      inputFields: [TYPE, ...FIELDS],
      perform: async (z, bundle) =>
        (
          await z.request({
            method: 'POST',
            url: `${base(bundle)}/content/${encodeURIComponent(bundle.inputData.type)}`,
            body: body(bundle.inputData, NAMES),
          })
        ).data,
      sample: entry,
    },
  },
  update_entry: {
    key: 'update_entry',
    noun: 'Entry',
    display: { label: 'Update Entry', description: 'Changes the given properties of an entry.' },
    operation: {
      inputFields: [
        TYPE,
        { key: 'id', label: 'Number of the entry', required: true },
        ...FIELDS.map((field) => ({ ...field, required: false, default: undefined })),
      ],
      perform: async (z, bundle) =>
        (
          await z.request({
            method: 'PATCH',
            url: `${base(bundle)}/content/${encodeURIComponent(bundle.inputData.type)}/${encodeURIComponent(bundle.inputData.id)}`,
            body: body(bundle.inputData, NAMES),
          })
        ).data,
      sample: entry,
    },
  },
};
const searches = {
  find_entry: {
    key: 'find_entry',
    noun: 'Entry',
    display: { label: 'Find Entry', description: 'Looks for an entry by its words.' },
    operation: {
      inputFields: [TYPE, { key: 'search', label: 'Words', required: true }],
      perform: async (z, bundle) =>
        (
          await z.request({
            url: `${base(bundle)}/content/${encodeURIComponent(bundle.inputData.type)}`,
            params: { search: bundle.inputData.search, per_page: 5 },
          })
        ).data.items,
      sample: entry,
    },
  },
};

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('./package.json').dependencies['zapier-platform-core'],
  authentication,
  beforeRequest: [withKey],
  afterResponse: [readable],
  triggers,
  creates,
  searches,
};
