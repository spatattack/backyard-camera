// Subject labels for motion captures. One vision call per motion burst; the rest of the burst copies it.
export const LABELS = ['human', 'fox', 'cat', 'dog', 'bird', 'squirrel', 'hedgehog', 'rodent', 'insect', 'other animal'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function cleanSubjects(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(v => typeof v === 'string').map(v => v.trim().toLowerCase()))].filter(v => LABELS.includes(v)).slice(0, 5);
}

function cloud(env) {
  const base = env.SUPABASE_URL, secret = env.SUPABASE_SECRET_KEY;
  if (!base || !secret) return null;
  const call = async (path, options = {}) => {
    const response = await fetch(`${base}${path}`, {...options, headers: {apikey: secret, 'Content-Type': 'application/json', ...options.headers}, cache: 'no-store', signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error(`Supabase returned ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
  const save = (filter, subjects) => call(`/rest/v1/captures?${filter}&subjects_at=is.null`, {method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify({subjects, subjects_at: new Date().toISOString()})});
  return {base, call, save};
}

async function tagRow(db, row, detect) {
  if (row.trigger !== 'motion' || row.is_mock || !UUID.test(row.event_id || '')) return 'skipped';
  if (row.subjects_at) return 'already';
  const [sibling] = await db.call(`/rest/v1/captures?event_id=eq.${row.event_id}&subjects_at=not.is.null&select=subjects&limit=1`);
  if (sibling) {
    await db.save(`id=eq.${row.id}`, sibling.subjects);
    return 'copied';
  }
  const url = `${db.base}/storage/v1/object/public/backyard-images/${row.object_path.split('/').map(encodeURIComponent).join('/')}`;
  await db.save(`event_id=eq.${row.event_id}`, cleanSubjects(await detect(url)));
  return 'tagged';
}

const COLUMNS = 'id,device_id,object_path,trigger,event_id,is_mock,subjects_at';

// Called by the device after each motion upload, with its own Supabase session token.
export async function tagCapture(id, token, detect, env = process.env) {
  const db = cloud(env);
  if (!db || !env.SUPABASE_PUBLISHABLE_KEY) return 'unconfigured';
  if (!UUID.test(id || '') || !token) return 'forbidden';
  const who = await fetch(`${db.base}/auth/v1/user`, {headers: {apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`}, cache: 'no-store', signal: AbortSignal.timeout(10000)});
  if (!who.ok) return 'forbidden';
  const user = await who.json();
  const [row] = await db.call(`/rest/v1/captures?id=eq.${id}&select=${COLUMNS}`);
  if (!row || row.device_id !== user.id) return 'forbidden';
  return tagRow(db, row, detect);
}

// Daily catch-up for bursts whose device request was lost.
export async function tagBacklog(detect, env = process.env, limit = 10) {
  const db = cloud(env);
  if (!db) return 'unconfigured';
  const rows = await db.call(`/rest/v1/captures?trigger=eq.motion&is_mock=is.false&subjects_at=is.null&select=${COLUMNS}&order=captured_at.desc&limit=200`);
  const events = new Set();
  let calls = 0;
  for (const row of rows) {
    if (!events.has(row.event_id) && calls >= limit) continue;
    events.add(row.event_id);
    if (await tagRow(db, row, detect) === 'tagged') calls++;
  }
  return calls;
}
