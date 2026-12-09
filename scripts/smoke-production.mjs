// Live contract: the public site must expose archived, published concert data
// even after the concert date passes. This file needs only Node 22's fetch.
import assert from 'node:assert/strict';

const origin = process.env.INDIE_FLOW_PRODUCTION_URL || 'https://indie-flow-production.up.railway.app';
const base = new URL(origin);
if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/') {
  throw new Error('Production URL must be an HTTPS origin');
}
const date = '2026-11-29';
const expected = ['Fake Product vol.6', 'Best Friends Forever Festival 2026'];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function get(path) {
  const url = new URL(path, base);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'user-agent': 'indie-flow-production-smoke/1.0', accept: '*/*' },
        signal: AbortSignal.timeout(12000),
      });
      const body = await response.text();
      if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + body.slice(0, 250));
      return { response, body };
    } catch (error) {
      if (attempt === 3) throw new Error('GET ' + url.pathname + ' failed after 3 attempts: ' + error.message);
      await pause(2500 * attempt);
    }
  }
}

const health = await get('/api/health');
assert.deepEqual(JSON.parse(health.body).ok, true, 'Database health failed');

const api = await get('/api/events?date=' + date + '&walk=15');
const body = JSON.parse(api.body);
assert.ok(Array.isArray(body.events), 'API events array missing');
console.log('Archive events on ' + date + ':', body.events.length);

for (const title of expected) {
  const event = body.events.find(item => item.title === title);
  assert.ok(event, 'Missing archived performance in API: ' + title);
  assert.ok(event.poster?.url?.startsWith('https://'), 'Poster missing for: ' + title);
  assert.equal(event.venue?.name?.length > 0, true, 'Venue missing for: ' + title);
  console.log('OK event:', title, '| venue:', event.venue.name, '| poster:', Boolean(event.poster?.url));
}

const page = await get('/?date=' + date + '&walk=15&lang=ko');
for (const title of expected) {
  assert.ok(page.body.includes(title), 'Missing performance in SSR homepage: ' + title);
}
assert.ok(page.body.includes('지난 공연'), 'Historical performance indicator missing');

const cal = await get('/api/calendar?from=' + date + '&days=1');
const data = JSON.parse(cal.body);
const count = data.days?.find(entry => entry.date === date)?.count;
assert.ok(Number(count) >= expected.length, 'Calendar archive count unexpectedly low: ' + count);
console.log('OK homepage: archive and ' + expected.length + ' concert cards');
console.log('OK calendar: ' + count + ' archived performances');
console.log('Production smoke PASS:', base.origin);
