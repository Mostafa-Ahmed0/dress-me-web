// On the home page after adding clothes: that they are there, that outfits with them are ready, and how their picture is doing.
import { useState } from 'react';
import { itemSlot, type ClothingItem } from '../../engine/model';
import { canCutOut } from '../../image/cutoutClient';
import { accountsConfigured, useAccount } from '../../sync/account';
import { DEVICE_FULL, getFlag, isFull, setFlag } from '../../data/db';
import { forgetAdded, useAdded } from '../added';
import { clearsLater, drawOlder, noRoom, olderOnes, useClearing } from '../clear';
import { Icon, Photo } from '../components';
import { titleOf } from '../format';
import { allowWhole, drawOne, drawShopPictures, notCut, shopMark, shopOn, stopAsking, toAsk, useDrawing, wholeAllowed, type Sent } from '../shop';
import { go, hasCutout, toast, type AppData } from '../store';
import { AskShopPicture } from './ItemDetail';
import { Missing } from './TouchUp';

export function JustAdded({ data }: { data: AppData }) {
  const ids = useAdded();
  const acct = useAccount();
  const clearing = useClearing();
  const drawing = useDrawing();
  const [asking, setAsking] = useState<ClothingItem | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const added = data.items.filter((i) => ids.includes(i.id));
  const wanted = accountsConfigured && canCutOut() && shopOn();
  const open = wanted && acct.user ? toAsk(data.items).filter((i) => !hasCutout(i.imageId)) : [];
  // Those that wait for an answer are shown again after the app was closed.
  const shown = added.length ? added : open;
  if (!shown.length) return wanted && acct.user ? <OlderOnes items={data.owned} /> : null;

  const ask = open.find((i) => shown.includes(i));
  const left = notCut(shown).filter((i) => !hasCutout(i.imageId));
  const uncut = ask ?? left[0];
  const waiting = added.some((i) => !hasCutout(i.imageId) && !left.includes(i));
  const one = shown.length === 1 ? shown[0] : null;
  let status: string, working = false;
  const drawn = added.filter((i) => hasCutout(i.imageId) && !shopMark(i));
  if (busy || (drawing.left > 0 && wholeAllowed() && ask)) [status, working] = ['Making the shop picture…', true];
  else if (drawing.left > 0 && drawn.length) [status, working] = ['Making the shop picture. Only the cut-out piece is sent.', true];
  else if (clearing && waiting) [status, working] = ['Taking the background away…', true];
  else if (waiting && noRoom() || (drawn.length && drawing.stopped === 'full')) status = DEVICE_FULL;
  else if (added.some((i) => clearsLater(i.imageId))) status = 'No connection. The background goes away by itself once it is back.';
  else if (uncut) status = `The app couldn't cut ${one ? 'it' : left.length === 1 ? 'one piece' : `${left.length} pieces`} out by itself. Help it with your finger${ask ? ', or let an AI draw it from the whole photo' : ''}.`;
  else if (wanted && !acct.user) status = 'Sign in, and your clothes get pictures as in a shop by themselves.';
  else if (drawn.length && drawing.stopped === 'today') status = 'No more shop pictures today. The rest follow tomorrow.';
  else if (drawn.length && drawing.stopped === 'failed') status = "Couldn't reach the service for shop pictures. The app tries again by itself.";
  else if (added.some((i) => shopMark(i) === 'refused')) status = "The shop picture didn't look like your piece, so your own picture stays.";
  else if (added.some((i) => shopMark(i) === 'made')) status = one ? 'Its picture is ready.' : 'The pictures are ready.';
  else status = one ? "It's in your wardrobe." : "They're in your wardrobe.";

  const signIn = !uncut && wanted && !acct.user;
  const matched = added.length > 0 && one != null && itemSlot(one) !== 'ACCESSORY';
  const buttons = signIn || matched || (uncut && !busy);
  const close = () => {
    stopAsking([...open, ...left].map((i) => i.imageId));
    forgetAdded();
  };
  const make = async (item: ClothingItem, sent: Sent, always: boolean) => {
    setAsking(null);
    setBusy(true);
    try {
      if (always) allowWhole();
      const outcome = await drawOne(item, sent);
      if (outcome === 'refused') toast('The shop picture did not look like your piece. Your own picture stays.');
      if (outcome === 'today') toast('No more shop pictures today. Try again tomorrow.');
      if (always) void drawShopPictures();
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't reach the service for shop pictures. Try again later.");
    }
    setBusy(false);
  };
  return (
    <section className="card tonal just-added" aria-label="Just added">
      <div className="row gap12">
        {one
          ? <button className="plain" aria-label={`Open ${titleOf(one)}`} onClick={() => go(`item/${one.id}`)}><Photo imageId={one.imageId} alt="" className="mini-thumb" /></button>
          : <Photo imageId={shown[0].imageId} alt="" className="mini-thumb" />}
        <div className="grow col gap4">
          <h2 className="title-m">{one ? titleOf(one) : `${shown.length} pieces`}{added.length ? ' added' : ''}</h2>
          <p className="body-s muted row gap8" role="status">{working && <span className="spinner small" aria-hidden="true" />}<span>{status}</span></p>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={close}><Icon name="close" /></button>
      </div>
      {buttons && <div className="row wrap">
        {uncut && !busy && <button className="btn text small" onClick={() => setByHand(uncut.imageId)}>Cut it out</button>}
        {ask && !busy && <button className="btn text small" onClick={() => setAsking(ask)}>Make a shop picture</button>}
        {signIn && <button className="btn text small" onClick={() => go('account')}>Sign in</button>}
        {matched && <button className="btn text small" onClick={() => go(`match/${one.id}`)}>See its outfits</button>}
      </div>}
      {asking && <AskShopPicture item={asking} onMake={(sent, always) => void make(asking, sent, always)} onClose={() => setAsking(null)} />}
      {byHand && <Missing imageId={byHand} onClose={() => setByHand(null)} />}
    </section>
  );
}

const LATER_KEY = 'wm.shopOlderLater';
/** The photos of those asked for since the app was opened: their progress stays on show, also after looking at something else. */
let askedFor: string[] = [];
/** Offers shop pictures for the clothes from before, once: in the profile, where it stays, nobody found it. */
function OlderOnes({ items }: { items: ClothingItem[] }) {
  const clearing = useClearing();
  const drawing = useDrawing();
  const [, refresh] = useState(0);
  const older = getFlag(LATER_KEY) ? [] : olderOnes(items);
  if (!older.length && !askedFor.length) return null;
  const asked = askedFor.length > 0;
  const many = asked ? askedFor.length : older.length;
  const left = items.filter((i) => askedFor.includes(i.imageId) && !shopMark(i));
  const working = drawing.left > 0 || clearing != null || (left.length > 0 && !drawing.stopped && !left.some((i) => clearsLater(i.imageId)));
  const status = !asked ? `${many === 1 ? '1 piece' : `${many} pieces`} from before can look as in an online shop too. Only the cut-out piece is sent to Cloudflare.`
    : working && left.length ? `Making the shop pictures, ${left.length} to go. You can go on using the app.`
      : !left.length ? 'The shop pictures are ready.'
        : drawing.stopped === 'today' ? 'That was all for today. The others follow tomorrow.'
          : drawing.stopped === 'full' || noRoom() ? DEVICE_FULL
          : "Couldn't reach the service. The app tries again by itself.";
  const close = () => {
    setFlag(LATER_KEY, true);
    askedFor = [];
    refresh((n) => n + 1);
  };
  const make = () => {
    askedFor = older.map((i) => i.imageId);
    void drawOlder(older);
    refresh((n) => n + 1);
  };
  return (
    <section className="card tonal just-added" aria-label="Shop pictures">
      <div className="row gap12">
        <Photo imageId={askedFor[0] ?? older[0].imageId} alt="" className="mini-thumb" />
        <div className="grow col gap4">
          <h2 className="title-m">{many === 1 ? 'A shop picture' : 'Shop pictures'} for your clothes</h2>
          <p className="body-s muted row gap8" role="status">{asked && working && left.length > 0 && <span className="spinner small" aria-hidden="true" />}<span>{status}</span></p>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={close}><Icon name="close" /></button>
      </div>
      {!asked && <div className="row wrap"><button className="btn text small" onClick={make}>{many === 1 ? 'Make it' : 'Make them'}</button></div>}
    </section>
  );
}
