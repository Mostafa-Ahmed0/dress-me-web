// Redraws a garment as in an online shop, with an image model on Cloudflare Workers AI. Takes the cut-out garment on
// white (never the photo with the room around it) and answers with a JPEG. Nothing is stored here.
// Needs the secret CLOUDFLARE_AI_TOKEN and account.ts (see supabase/README.md).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { ACCOUNT } from './account.ts';
import { prompt, words } from './prompt.ts';

const MODEL = '@cf/black-forest-labs/flux-2-klein-4b'; // Apache-2.0
const MOST_BYTES = 600_000;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type', 'access-control-allow-methods': 'POST' };
const no = (status: number, why: string) => Response.json({ why }, { status, headers: CORS });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return no(405, 'method');
  const who = req.headers.get('authorization');
  if (!who || Number(req.headers.get('content-length') ?? 0) > MOST_BYTES + 5000) return no(who ? 413 : 401, who ? 'size' : 'account');
  const form = await req.formData().catch(() => null);
  const photo = form?.get('photo');
  const [kind, colour] = [words(form?.get('kind'), 40), words(form?.get('colour'), 60)];
  if (!(photo instanceof File) || photo.type !== 'image/jpeg' || photo.size > MOST_BYTES || !kind || !colour) return no(400, 'input');

  // The database checks the account, and counts.
  const may = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/take_shop_photo`, {
    method: 'POST', headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, authorization: who, 'content-type': 'application/json' }, body: '{}',
  });
  if (!may.ok) return no(may.status < 500 ? 401 : 502, may.status < 500 ? 'account' : 'server');
  if ((await may.json()) !== true) return no(429, 'today');

  const ask = new FormData();
  ask.set('prompt', prompt(kind, colour));
  ask.set('width', '1024');
  ask.set('height', '1024');
  ask.set('input_image_0', photo);
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/${MODEL}`, {
    method: 'POST', headers: { authorization: `Bearer ${Deno.env.get('CLOUDFLARE_AI_TOKEN')?.trim()}` }, body: ask,
  });
  const answer = await r.json().catch(() => null);
  const image = answer?.result?.image;
  if (typeof image === 'string') return new Response(Uint8Array.from(atob(image), (c) => c.charCodeAt(0)), { headers: { ...CORS, 'content-type': 'image/jpeg' } });
  const code = answer?.errors?.[0]?.code;
  console.error('no picture', r.status, code);
  if (code === 3030) return no(422, 'refused'); // e.g. it shows a brand's logo
  return r.status === 429 || code === 4006 ? no(429, 'today') : no(502, 'server');
});
