'use strict';

/** Address of a site and a key made in its panel. */
class PressaApi {
  constructor() {
    this.name = 'pressaApi';
    this.displayName = 'Pressa API';
    this.documentationUrl = 'https://github.com/Beziworld/pressa/blob/master/docs/automation.md';
    this.properties = [
      { displayName: 'Address of the Site', name: 'site', type: 'string', default: '', placeholder: 'https://example.com', required: true },
      { displayName: 'API Key', name: 'key', type: 'string', typeOptions: { password: true }, default: '', required: true },
    ];
    this.authenticate = { type: 'generic', properties: { headers: { Authorization: '=Bearer {{$credentials.key}}' } } };
    this.test = { request: { baseURL: '={{$credentials.site.replace(/\\/+$/, "")}}', url: '/api/v1/folders' } };
  }
}
module.exports = { PressaApi };
