import assert from 'node:assert/strict';
import {cleanSubjects, tagCapture, tagBacklog} from '../lib/tagging.js';
assert.deepEqual(cleanSubjects([' Fox ', 'fox', 'Sahil', 7, 'human']), ['fox', 'human']);
assert.deepEqual(cleanSubjects('fox'), []);
const env = {SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'secret', SUPABASE_PUBLISHABLE_KEY: 'public'};
const device = '11111111-1111-4111-8111-111111111111', event = '22222222-2222-4222-8222-222222222222';
const ids = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
let rows, patches, seen;
const reset = () => {
  rows = ids.map(id => ({id, device_id: device, object_path: `${device}/${id}.jpg`, trigger: 'motion', event_id: event, is_mock: false, subjects_at: null, subjects: null}));
  patches = []; seen = [];
};
const json = (body, status = 200) => ({ok: status < 300, status, json: async () => body});
global.fetch = async (url, options = {}) => {
  const {pathname, searchParams: q} = new URL(url);
  if (pathname === '/auth/v1/user') {
    assert.equal(options.headers.apikey, 'public');
    return options.headers.Authorization === 'Bearer device-jwt' ? json({id: device}) : json({}, 401);
  }
  assert.equal(options.headers.apikey, 'secret');
  const match = r => (!q.get('id') || q.get('id') === `eq.${r.id}`) && (!q.get('event_id') || q.get('event_id') === `eq.${r.event_id}`) &&
    (q.get('subjects_at') === 'is.null' ? !r.subjects_at : q.get('subjects_at') === 'not.is.null' ? !!r.subjects_at : true);
  if (options.method === 'PATCH') {
    const body = JSON.parse(options.body);
    patches.push(url);
    rows.filter(match).forEach(r => Object.assign(r, body));
    return json(null, 204);
  }
  return json(rows.filter(match));
};
const detect = async url => { seen.push(url); return ['Fox', 'unicorn']; };

reset();
assert.equal(await tagCapture(ids[0], 'device-jwt', detect, {}), 'unconfigured');
assert.equal(await tagCapture(ids[0], 'stolen', detect, env), 'forbidden');
assert.equal(await tagCapture("x'; drop", 'device-jwt', detect, env), 'forbidden');
rows[1].device_id = 'someone-else';
assert.equal(await tagCapture(ids[1], 'device-jwt', detect, env), 'forbidden');
assert.equal(seen.length, 0);

// First frame of a burst is analysed once; its labels cover every frame already uploaded.
reset();
assert.equal(await tagCapture(ids[0], 'device-jwt', detect, env), 'tagged');
assert.deepEqual(seen, [`https://example.supabase.co/storage/v1/object/public/backyard-images/${device}/${ids[0]}.jpg`]);
assert.deepEqual(rows.map(r => r.subjects), [['fox'], ['fox']]);
assert.equal(await tagCapture(ids[1], 'device-jwt', detect, env), 'already');

// A later frame of the same burst copies the labels instead of paying for another call.
reset();
Object.assign(rows[0], {subjects: ['human'], subjects_at: 'earlier'});
assert.equal(await tagCapture(ids[1], 'device-jwt', detect, env), 'copied');
assert.deepEqual(rows[1].subjects, ['human']);
assert.equal(seen.length, 0);

reset();
rows[0].trigger = 'scheduled';
assert.equal(await tagCapture(ids[0], 'device-jwt', detect, env), 'skipped');
await assert.rejects(tagCapture(ids[1], 'device-jwt', async () => { throw new Error('model down'); }, env), /model down/);
assert.equal(rows[1].subjects_at, null);

// Backlog: one call per untagged burst.
reset();
rows[0].trigger = 'motion';
assert.equal(await tagBacklog(detect, env), 1);
assert.equal(seen.length, 1);
assert(rows.every(r => r.subjects_at));
console.log('PASS: subject tagging authorises the device, calls the model once per burst, and filters labels');
