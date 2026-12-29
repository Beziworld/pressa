import { connect } from 'node:tls';
import { now } from '@/core/db';
import { tableApi } from '@/core/own-tables';
import type { TableDefinition } from '@/box/package';

/** What the panel remembers of each site between looks: breaks, how fast it answers and how long its certificate lasts. */
export const TABLES: Record<string, TableDefinition> = {
  outages: { columns: { site: 'int', problem: 'text', started: 'date', ended: 'date' }, index: ['site'] },
  days: { columns: { site: 'int', day: 'date', looks: 'int', failed: 'int', total: 'int', slowest: 'int' }, index: ['site', 'day'] },
  certs: { columns: { site: 'int', since: 'date', until: 'date', issuer: 'text', read_at: 'date' }, index: ['site'] },
};
const outages = () => tableApi('sites', 'outages');
const days = () => tableApi('sites', 'days');
const certs = () => tableApi('sites', 'certs');
const DAY = 864e5;

export interface Outage {
  problem: string;
  started: string;
  ended: string | null;
}
export async function beginOutage(site: number, problem: string, started = now()): Promise<void> {
  if (!(await outages().count({ site, ended: null }))) await outages().insert({ site, problem, started, ended: null });
}
/** Closes the open break. One that began before breaks were written down gets a row of its own. */
export async function endOutage(site: number, problem: string, started: string): Promise<void> {
  if (!(await outages().update({ site, ended: null }, { ended: now() }))) await outages().insert({ site, problem, started, ended: now() });
}
export const outagesOf = (site: number, limit = 30): Promise<Outage[]> =>
  outages().find({ site }, { order: 'id', down: true, limit }) as Promise<any>;

/** Adds one look to the sums of a day. Failed looks count, but their time does not. */
export async function noteLook(site: number, problem: string, ms: number): Promise<void> {
  const day = now().slice(0, 10);
  const row = (await days().find({ site, day }, { limit: 1 }))[0];
  const took = problem ? 0 : Math.round(ms);
  if (!row) await days().insert({ site, day, looks: 1, failed: Number(!!problem), total: took, slowest: took });
  else
    await days().update(
      { id: row.id },
      {
        looks: row.looks + 1,
        failed: row.failed + Number(!!problem),
        total: row.total + took,
        slowest: Math.max(row.slowest, took),
      },
    );
}
export interface Pace {
  looks: number;
  /** Share of looks at which the site worked, from 0 to 1. */ up: number;
  /** Average and longest time of an answer in milliseconds. */ average: number;
  slowest: number;
}
export async function paceOf(site: number, back: number): Promise<Pace | null> {
  const rows = await days().find({ site, day: { '>': new Date(Date.now() - back * DAY).toISOString().slice(0, 10) } }, { limit: 400 });
  const sum = (name: string): number => rows.reduce((all, row) => all + row[name], 0);
  const [looks, failed] = [sum('looks'), sum('failed')];
  if (!looks) return null;
  return {
    looks,
    up: (looks - failed) / looks,
    average: looks > failed ? Math.round(sum('total') / (looks - failed)) : 0,
    slowest: Math.max(0, ...rows.map((row) => row.slowest)),
  };
}

export interface Certificate {
  since: string;
  until: string;
  issuer: string;
}
/** Reads the certificate a site shows, also one that is no longer valid. */
export const readCertificate = (address: string): Promise<Certificate | null> =>
  new Promise((resolve) => {
    const url = new URL(address);
    if (url.protocol !== 'https:') return resolve(null);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const socket = connect({
      host,
      port: Number(url.port) || 443,
      // An address made of numbers has no name to send.
      ...(/^[\d.]+$|:/.test(host) ? {} : { servername: host }),
      // The certificate is only read here; whether it is good is what the panel wants to find out.
      rejectUnauthorized: false,
    });
    const end = (found: Certificate | null): void => {
      socket.destroy();
      resolve(found);
    };
    socket.setTimeout(15_000, () => end(null));
    socket.once('error', () => end(null));
    socket.once('secureConnect', () => {
      const { valid_from, valid_to, issuer } = socket.getPeerCertificate();
      const [since, until] = [new Date(valid_from), new Date(valid_to)];
      end(
        Number.isNaN(until.getTime()) || Number.isNaN(since.getTime())
          ? null
          : { since: since.toISOString(), until: until.toISOString(), issuer: [issuer?.O ?? issuer?.CN ?? ''].flat().join(', ') },
      );
    });
  });
/** Tests put a stand-in here. */
export const reader = { read: readCertificate };
export async function noteCertificate(site: number, address: string): Promise<Certificate | null> {
  const found = await reader.read(address);
  if (!found) return (await certificates([site])).get(site) ?? null;
  const values = { ...found, read_at: now() };
  if (!(await certs().update({ site }, values))) await certs().insert({ site, ...values });
  return found;
}
export async function certificates(sites?: number[]): Promise<Map<number, Certificate>> {
  const rows = await certs().find(sites ? { site: sites } : {}, { limit: 1000 });
  return new Map(rows.map((row) => [Number(row.site), { since: row.since, until: row.until, issuer: row.issuer ?? '' }]));
}
/** Whole days a certificate still lasts, when it is time to worry; most programs renew it long before that. */
export function daysLeft(certificate: Certificate | undefined, at = Date.now()): number | null {
  if (!certificate) return null;
  const [since, until] = [Date.parse(certificate.since), Date.parse(certificate.until)];
  return until - at < Math.min(14 * DAY, (until - since) / 4) ? Math.floor((until - at) / DAY) : null;
}

export async function forgetHealth(site: number): Promise<void> {
  for (const table of [outages(), days(), certs()]) await table.remove({ site });
}
/** Days are kept for a year and breaks for three. */
export async function pruneHealth(): Promise<void> {
  await days().remove({ day: { '<': new Date(Date.now() - 366 * DAY).toISOString().slice(0, 10) } });
  await outages().remove({ ended: { '<': new Date(Date.now() - 3 * 366 * DAY).toISOString() } });
}
