import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';

/**
 * Calendar clients (Google, Apple, Outlook) subscribe to a plain URL and cannot
 * send an Authorization header, so the feed is authenticated by a token derived
 * from the server secret and the concierge id. Rotating `JWT_ACCESS_SECRET` invalidates
 * every feed at once — the only revocation mechanism, which is enough for a feed
 * that exposes busy slots and nothing else.
 */
export function calendarToken(conciergeId: string): string {
  return createHmac('sha256', env.jwtAccessSecret).update(`ical:${conciergeId}`).digest('hex');
}

export function verifyCalendarToken(conciergeId: string, presented: string): boolean {
  const expected = Buffer.from(calendarToken(conciergeId));
  const given = Buffer.from(presented ?? '');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** RFC 5545 escaping: backslash, semicolon, comma and newlines. */
function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function stamp(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, '').split('.')[0]}Z`;
}

/** Folds a line at 75 octets as required by RFC 5545. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest) parts.push(` ${rest}`);
  return parts.join('\r\n');
}

export interface CalendarEvent {
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  description?: string;
}

/**
 * Builds the iCalendar document. Deliberately free of personal data: an event
 * says a slot is taken, never who booked it — the feed URL is a bearer secret
 * that may end up in a third-party calendar service.
 */
export function buildCalendar(name: string, events: CalendarEvent[]): string {
  const now = stamp(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BikeConciergerie//Agenda//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    fold(`X-WR-CALNAME:${escapeText(name)}`),
  ];
  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}@bikeconciergerie`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(event.start)}`,
      `DTEND:${stamp(event.end)}`,
      fold(`SUMMARY:${escapeText(event.summary)}`),
    );
    if (event.description) {
      lines.push(fold(`DESCRIPTION:${escapeText(event.description)}`));
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
