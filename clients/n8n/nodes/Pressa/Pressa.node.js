'use strict';

const shown = (...operation) => ({ show: { operation } });
const field = (displayName, name, more = {}) => ({ displayName, name, type: 'string', default: '', ...more });

/** Reads, adds and changes entries. */
class Pressa {
  constructor() {
    this.description = {
      displayName: 'Pressa',
      name: 'pressa',
      icon: 'file:pressa.svg',
      group: ['transform'],
      version: 1,
      subtitle: '={{$parameter["operation"]}}',
      description: 'Read, add and change entries of a Pressa site',
      defaults: { name: 'Pressa' },
      inputs: ['main'],
      outputs: ['main'],
      credentials: [{ name: 'pressaApi', required: true }],
      properties: [
        {
          displayName: 'Operation',
          name: 'operation',
          type: 'options',
          noDataExpression: true,
          default: 'create',
          options: [
            { name: 'Create Entry', value: 'create', action: 'Create an entry' },
            { name: 'Delete Entry', value: 'delete', action: 'Move an entry to the trash' },
            { name: 'Get Entry', value: 'get', action: 'Get an entry' },
            { name: 'List Entries', value: 'list', action: 'List entries' },
            { name: 'Update Entry', value: 'update', action: 'Update an entry' },
          ],
        },
        field('Type of Content', 'type', { default: 'post', required: true, description: 'Name used in addresses, such as post or page' }),
        field('Number of the Entry', 'id', { required: true, displayOptions: shown('get', 'update', 'delete') }),
        field('Title', 'title', { displayOptions: shown('create'), required: true }),
        field('Words to Look For', 'search', { displayOptions: shown('list') }),
        {
          displayName: 'Limit',
          name: 'limit',
          type: 'number',
          typeOptions: { minValue: 1 },
          default: 50,
          description: 'Max number of results to return',
          displayOptions: shown('list'),
        },
        {
          displayName: 'Properties',
          name: 'properties',
          type: 'collection',
          placeholder: 'Add Property',
          default: {},
          displayOptions: shown('create', 'update'),
          options: [
            field('Address', 'slug'),
            { displayName: 'Date of Publication', name: 'published_at', type: 'dateTime', default: '' },
            field('Status', 'status', {
              type: 'options',
              default: 'draft',
              options: [
                { name: 'Draft', value: 'draft' },
                { name: 'Published', value: 'publish' },
                { name: 'Waiting for Approval', value: 'pending' },
              ],
            }),
            field('Summary', 'excerpt', { typeOptions: { rows: 3 } }),
            field('Text', 'content', { typeOptions: { rows: 6 }, description: 'HTML' }),
            field('Title', 'title'),
            { displayName: 'Own Fields (JSON)', name: 'fields', type: 'json', default: '{}' },
          ],
        },
      ],
    };
  }

  async execute() {
    const items = this.getInputData();
    const { site } = await this.getCredentials('pressaApi');
    const base = `${String(site).replace(/\/+$/, '')}/api/v1`;
    const ask = (method, path, more = {}) =>
      this.helpers.httpRequestWithAuthentication.call(this, 'pressaApi', { method, url: base + path, json: true, ...more });
    const results = [];
    for (let index = 0; index < items.length; index++) {
      const read = (name, otherwise) => this.getNodeParameter(name, index, otherwise);
      try {
        const operation = read('operation');
        const place = `/content/${encodeURIComponent(read('type'))}`;
        const properties = { ...read('properties', {}) };
        if (typeof properties.fields === 'string') properties.fields = JSON.parse(properties.fields || '{}');
        let data;
        if (operation === 'list') {
          const limit = read('limit');
          data = [];
          for (let page = 1; data.length < limit; page++) {
            const answer = await ask('GET', place, {
              qs: { page, per_page: Math.min(100, limit), ...(read('search', '') ? { search: read('search') } : {}) },
            });
            data.push(...answer.items);
            if (page >= answer.pages) break;
          }
          data = data.slice(0, limit);
        } else if (operation === 'create') data = await ask('POST', place, { body: { title: read('title'), ...properties } });
        else {
          const one = `${place}/${encodeURIComponent(read('id'))}`;
          if (operation === 'get') data = await ask('GET', one);
          else if (operation === 'update') data = await ask('PATCH', one, { body: properties });
          else {
            await ask('DELETE', one);
            data = { deleted: true, id: read('id') };
          }
        }
        for (const json of [data].flat()) results.push({ json, pairedItem: { item: index } });
      } catch (error) {
        if (!this.continueOnFail()) throw error;
        results.push({ json: { error: error.message }, pairedItem: { item: index } });
      }
    }
    return [results];
  }
}
module.exports = { Pressa };
