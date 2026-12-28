import { sign, siteUrl } from '@/core/render';
import { isHard } from './issues';
import { EMAIL } from './people';

/** Reads reports of Brevo, Mailgun, Postmark, Resend, SendGrid, Mailjet and Amazon SES. */
export function readReports(data: any): { email: string; kind: 'hard' | 'soft' | 'spam' }[] {
  const found: { email: string; kind: 'hard' | 'soft' | 'spam' }[] = [];
  const add = (email: unknown, kind: 'hard' | 'soft' | 'spam' | ''): void => {
    if (typeof email === 'string' && EMAIL.test(email) && kind && found.length < 5000) found.push({ email, kind });
  };
  for (const one of Array.isArray(data) ? data : [data]) {
    if (!one || typeof one !== 'object') continue;
    if (one.notificationType || one.eventType) {
      const type = one.notificationType ?? one.eventType;
      for (const person of one.bounce?.bouncedRecipients ?? [])
        add(person.emailAddress, one.bounce.bounceType === 'Permanent' ? 'hard' : 'soft');
      if (type === 'Complaint') for (const person of one.complaint?.complainedRecipients ?? []) add(person.emailAddress, 'spam');
      continue;
    }
    if (one['event-data']) {
      const event = one['event-data'];
      add(
        event.recipient,
        event.event === 'complained' ? 'spam' : event.event === 'failed' ? (event.severity === 'permanent' ? 'hard' : 'soft') : '',
      );
      continue;
    }
    if (one.RecordType) {
      add(
        one.Email,
        one.RecordType === 'SpamComplaint' ? 'spam' : one.RecordType === 'Bounce' ? (one.Type === 'HardBounce' ? 'hard' : 'soft') : '',
      );
      continue;
    }
    if (typeof one.type === 'string' && one.data?.to) {
      for (const email of [one.data.to].flat())
        add(
          email,
          one.type === 'email.complained'
            ? 'spam'
            : one.type === 'email.bounced'
              ? /transient|soft/i.test(one.data.bounce?.type ?? '')
                ? 'soft'
                : 'hard'
              : '',
        );
      continue;
    }
    const event = String(one.event ?? '')
      .toLowerCase()
      .replace(/[_-]/g, '');
    if (event)
      add(
        one.email,
        /^(spam|spamreport|complaint)$/.test(event)
          ? 'spam'
          : event === 'hardbounce' ||
              event === 'invalidemail' ||
              (event === 'bounce' && one.hard_bounce !== false && !/block|temporary/i.test(`${one.type ?? ''}`)) ||
              (event === 'dropped' && isHard(String(one.reason ?? '')))
            ? 'hard'
            : /^(softbounce|bounce|deferred|blocked)$/.test(event) && event !== 'deferred'
              ? 'soft'
              : '',
      );
  }
  return found;
}
export const reportsUrl = (): string => siteUrl(`/pressa/newsletter/reports?key=${sign('newsletter-reports')}`);
