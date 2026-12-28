import { db } from '../lib/db.js';
import { client, Busy, NotFound } from '../lib/shieldbattery.js';
import { loadPlayer, parsePlayer } from '../lib/player.js';

export const maxDuration = 60;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request) {
  const id = parsePlayer(new URL(request.url, 'http://localhost').searchParams.get('id'));
  if (!id) return json({ error: 'bad_link' }, 400);
  try {
    const query = await db();
    return json(await loadPlayer(query, client(query), id));
  } catch (e) {
    if (e instanceof NotFound) return json({ error: 'not_found' }, 404);
    if (e instanceof Busy) return json({ error: 'busy', retryAfter: e.seconds }, 503);
    console.error(e);
    return json({ error: 'failed' }, 500);
  }
}
