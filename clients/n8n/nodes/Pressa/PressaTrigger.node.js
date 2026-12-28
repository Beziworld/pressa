'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

const EVENTS = {
  'post.published': 'Entry Published',
  'post.updated': 'Entry Changed',
  'post.removed': 'Entry Removed',
  'comment.created': 'Comment Added',
  'form.sent': 'Form Sent',
  'order.created': 'Order Placed',
  'order.status': 'Order Status Changed',
  'booking.made': 'Booking Made',
};

/** Starts a workflow when something happens on the site. The address is given to the site, and taken back when the workflow stops. */
class PressaTrigger {
  constructor() {
    this.description = {
      displayName: 'Pressa Trigger',
      name: 'pressaTrigger',
      icon: 'file:pressa.svg',
      group: ['trigger'],
      version: 1,
      subtitle: '={{$parameter["event"]}}',
      description: 'Starts the workflow when something happens on a Pressa site',
      defaults: { name: 'Pressa Trigger' },
      inputs: [],
      outputs: ['main'],
      credentials: [{ name: 'pressaApi', required: true }],
      webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook', rawBody: true }],
      properties: [
        {
          displayName: 'Event',
          name: 'event',
          type: 'options',
          required: true,
          default: 'post.published',
          options: Object.entries(EVENTS).map(([value, name]) => ({ name, value })),
        },
      ],
    };
    const ask = async (context, method, path, body) => {
      const { site } = await context.getCredentials('pressaApi');
      return context.helpers.httpRequestWithAuthentication.call(context, 'pressaApi', {
        method,
        url: `${String(site).replace(/\/+$/, '')}/api/v1/hooks${path}`,
        json: true,
        ...(body ? { body } : {}),
      });
    };
    this.webhookMethods = {
      default: {
        async checkExists() {
          const { id } = this.getWorkflowStaticData('node');
          return (
            !!id && (await ask(this, 'GET', '')).items.some((hook) => hook.id === id && hook.url === this.getNodeWebhookUrl('default'))
          );
        },
        async create() {
          const made = await ask(this, 'POST', '', { url: this.getNodeWebhookUrl('default'), event: this.getNodeParameter('event') });
          Object.assign(this.getWorkflowStaticData('node'), made);
          return true;
        },
        async delete() {
          const data = this.getWorkflowStaticData('node');
          if (data.id) {
            try {
              await ask(this, 'DELETE', `/${data.id}`);
            } catch {
              /* it is gone already */
            }
            delete data.id;
            delete data.secret;
          }
          return true;
        },
      },
    };
  }

  async webhook() {
    const request = this.getRequestObject();
    const { secret } = this.getWorkflowStaticData('node');
    const real = Buffer.from(
      `sha256=${createHmac('sha256', String(secret))
        .update(request.rawBody ?? JSON.stringify(request.body))
        .digest('hex')}`,
    );
    const given = Buffer.from(String(request.headers['x-pressa-signature'] ?? ''));
    if (given.length !== real.length || !timingSafeEqual(given, real)) {
      this.getResponseObject().status(401).send('Wrong signature');
      return { noWebhookResponse: true };
    }
    return { workflowData: [this.helpers.returnJsonArray(this.getBodyData())] };
  }
}
module.exports = { PressaTrigger };
