import { useEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { kindName, kindOf, MAX_NOTE, FORMALITY_NAME, PATTERN_NAME, SEASONS, SEASON_NAME, dominantColor, makeOutfit, wearable, type ClothingItem } from '../../engine/model';
import { clash } from '../../engine/clash';
import { DEVICE_FULL, deleteItem, getImage, getItem, isFull, replacePhoto, setAway, setStored, setNote, setPrice, updateItem } from '../../data/db';
import { canCutOut, cutOut } from '../../image/cutoutClient';
import { importPhoto, type ImportedPhoto } from '../../image/photo';
import { engine } from '../../worker/client';
import { localDay, relativeDay, toggleWornToday, wearStats, wornOn } from '../wear';
import { ColorBar, Confirm, EmptyState, Icon, ItemThumb, Loading, Photo, Sheet, Swatch, TopBar } from '../components';
import { warmthLabel, titleOf } from '../format';
import { alike, alikeText } from '../like';
import { clearByItself, showPhoto, useClearing, withWayBack } from '../clear';
import { calm, useTint } from '../motion';
import { noteParts } from '../note';
import { costPerWear, parsePrice, showMoney } from '../worth';
import { accountsConfigured, useAccount } from '../../sync/account';
import { useWorth, worthText } from './Wishes';
import { backToPhoto, allowWhole, drawOne, drawShopPictures, forgetShopPicture, setShopOn, shopMark, shopOn, useDrawing, whatIsSent, type Sent } from '../shop';
import { back, changeCutout, go, hasCutout, toast, useAsync, usePhotoUrl, useUnsavedWork, type AppData } from '../store';
import { Draft, type ItemDraft } from '../draft';
import { Missing, TouchUp } from './TouchUp';
import { ReviewForm, colourAt } from './ReviewForm';

export function ItemDetailScreen({ id, data }: { id: number; data: AppData }) {
  const item = [...data.owned, ...data.wanted].find((i) => i.id === id);
  const [edit, setEdit] = useState<ItemDraft | null>(null);
  /** The piece as it was when the form was opened. */
  const opened = useRef<ClothingItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [noting, setNoting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const url = usePhotoUrl(item?.imageId);
  useTint(item ? dominantColor(item) : null);
  // Asks only if there is something to lose.
  const stopEditing = () => (edit && item && Draft.changes(Draft.onto(edit, opened.current ?? item, item), item) ? setConfirmDiscard(true) : setEdit(null));
  useUnsavedWork(edit != null && item != null, stopEditing);

  if (!data.loaded) return <div className="screen"><TopBar title="Item" onBack={() => back()} /><Loading text="Loading item…" /></div>;
  if (!item)
    return (
      <div className="screen">
        <TopBar title="Item" onBack={() => back()} />
        <EmptyState icon="search" title="This item is no longer there" actionLabel="Back" onAction={() => go('wardrobe')} />
      </div>
    );

  const toggleFav = () => updateItem({ ...item, favorite: !item.favorite }).catch(() => toast("Couldn't update favourite."));
  const putAway = (on: boolean) => void setStored([item.id], on).catch(() => toast("Couldn't save that. Please try again."));
  const doDelete = async () => {
    setConfirmDelete(false);
    try {
      await deleteItem(item.id);
      back('wardrobe');
    } catch {
      toast("Couldn't delete the item.");
    }
  };
  const saveEdit = async () => {
    if (!edit || !edit.category) return;
    setSaving(true);
    try {
      await updateItem(Draft.applyTo(Draft.onto(edit, opened.current ?? item, item), item));
      setEdit(null);
      toast('Changes saved.');
    } catch {
      toast("Couldn't save changes.");
    } finally {
      setSaving(false);
    }
  };
  const pickAt = async (x: number, y: number) => {
    const c = await colourAt(await getImage(item.imageId), x, y);
    if (c != null) setEdit((d) => (d ? Draft.addColor(d, c) : d));
  };

  const worn = wearStats(data.wears).get(item.id);
  // By itself, or not worn today yet. With an outfit it is logged on Today.
  const alone = wornOn(data.wears, [item.id], localDay()) != null;
  const canWear = !item.wanted && !item.stored && (alone || worn?.last !== localDay());
  const each = costPerWear(item, worn?.count ?? 0);
  const bought = async () => {
    try {
      await updateItem({ ...item, wanted: false, createdAt: Date.now() });
      toast('Now in your wardrobe.', { label: 'Undo', run: () => void updateItem(item).catch(() => toast("Couldn't undo that.")) });
    } catch {
      toast("Couldn't save that. Please try again.");
    }
  };
  const attr = (label: string, value: string) => (
    <div className="attr" key={label}><span className="muted">{label}</span><span>{value}</span></div>
  );

  return (
    <div className="screen">
      {edit ? (
        <TopBar title="Edit item" onBack={stopEditing} />
      ) : (
        <TopBar
          clear
          title={titleOf(item)}
          onBack={() => back()}
          actions={
            <>
              <button className="icon-btn" onClick={toggleFav} aria-pressed={item.favorite} aria-label={item.favorite ? 'Remove from favourites' : 'Add to favourites'}>
                <Icon name={item.favorite ? 'heart' : 'heartOutline'} className={item.favorite ? 'primary' : ''} />
              </button>
              <button className="icon-btn" onClick={() => { opened.current = item; setEdit(Draft.from(item)); }} aria-label="Edit item"><Icon name="edit" /></button>
            </>
          }
        />
      )}
      <main className="content">
        {edit ? (
          <ReviewForm photoUrl={url} draft={edit} onChange={(fn) => setEdit((d) => (d ? fn(d) : d))} colorsLoading={false} colorsFailed={false} onPickAt={pickAt} />
        ) : (
          <div className="col gap16">
            <Photo imageId={item.imageId} alt={`Photo of ${titleOf(item)}`} className="detail-photo" fit="contain" />
            <div>
              <h1 className="item-name">{titleOf(item)}</h1>
              <p className="muted item-worn">{item.wanted ? 'On your wish list' : (item.stored ? 'Put away. ' : '') + (worn ? `Worn ${worn.count === 1 ? 'once' : `${worn.count} times`}, last ${relativeDay(worn.last)}` : 'Not worn yet')}</p>
            </div>
            {item.wanted && <Alike item={item} data={data} />}
            {item.wanted && <Worth item={item} data={data} />}
            <ShopPicture key={item.imageId} item={item} />
            <GoesWith item={item} data={data} />
            <section className="card">
              <h2>Colours</h2>
              {item.colors.length === 0 ? (
                <p className="body-m muted">No colours recorded. Edit the item to pick them from the photo.</p>
              ) : (
                <>
                  <ColorBar colors={item.colors} height={10} />
                  <ul className="row wrap gap16" data-testid="item-colours">
                    {item.colors.map((c, i) => (
                      <li key={i} className="row gap8 center-v">
                        <Swatch argb={c.argb} size={28} />
                        <span className="col">
                          <span className="body-m colour-name">{nameOf(c.argb)}</span>
                          <span className="label-s muted">{i === 0 ? `main · ${Math.trunc(c.proportion * 100)}%` : `${Math.trunc(c.proportion * 100)}%`}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            {!item.wanted && !item.stored && <label className="card row switch-row">
              <span className="col grow">
                <span className="title-s">In the wash</span>
                <span className="body-s muted">Not suggested until it's back.</span>
              </span>
              <input type="checkbox" role="switch" checked={!!item.away} onChange={(e) => setAway([item.id], e.target.checked).catch(() => toast("Couldn't save that. Please try again."))} />
            </label>}
            {!item.wanted && <label className="card row switch-row">
              <span className="col grow">
                <span className="title-s">Put away</span>
                <span className="body-s muted">In storage, lent or no longer worn. Keeps its history, but isn't suggested.</span>
              </span>
              <input type="checkbox" role="switch" checked={!!item.stored} onChange={(e) => putAway(e.target.checked)} />
            </label>}
            <section className="card">
              <h2>Details</h2>
              <div>
              {attr('Kind', kindName(kindOf(item)))}
              {attr('Warmth', `${item.warmth} of 5 · ${warmthLabel(item.warmth)}`)}
              {attr('Formality', FORMALITY_NAME[item.formality])}
              {attr('Pattern', PATTERN_NAME[item.pattern])}
              {attr('Water resistant', item.waterResistant ? 'Yes' : 'No')}
              {attr('Seasons', item.seasons.length === 0 ? 'Any season' : SEASONS.filter((s) => item.seasons.includes(s)).map((s) => SEASON_NAME[s]).join(', '))}
              {attr('Favourite', item.favorite ? 'Yes' : 'No')}
              <div className="attr">
                <span className="muted">Price</span>
                <button className="attr-btn" onClick={() => setPricing(true)}>{item.price ? showMoney(item.price) : 'Add'}<Icon name="edit" size={16} /></button>
              </div>
              {item.price && !item.wanted ? attr('Cost per wear', each != null ? showMoney(each) : 'Once you have worn it') : null}
              {attr('Added', new Date(item.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }))}
              <div className="attr">
                <span className="muted">Note</span>
                <button className="attr-btn" aria-label={item.note ? 'Edit note' : 'Add a note'} onClick={() => setNoting(true)}>{item.note ? 'Edit' : 'Add'}<Icon name="edit" size={16} /></button>
              </div>
              </div>
              {item.note && (
                <p className="body-m note" data-testid="note">
                  {noteParts(item.note).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a> : p.text))}
                </p>
              )}
            </section>
            <div className="actions">
              <CutOutButton key={item.imageId} item={item} />
              <TouchUpButton key={`touch-${item.imageId}`} item={item} />
              <UndoShopPicture key={`shop-${item.imageId}`} item={item} />
              <ChangePhotoButton id={item.id} />
            </div>
            <button className="btn outlined wide" onClick={() => go(`add/like/${item.id}`)}><Icon name="plus" size={18} /> Same in another colour</button>
            <button className="btn danger" onClick={() => setConfirmDelete(true)}>Delete item</button>
          </div>
        )}
      </main>
      <footer className="bottom-bar">
        <div className="row gap12 end">
          {edit ? (
            <>
              <button className="btn text" onClick={stopEditing} disabled={saving}>Cancel</button>
              <button className="btn filled grow" onClick={saveEdit} disabled={!edit.category || saving}>{saving ? 'Saving…' : 'Save changes'}</button>
            </>
          ) : (
            <>
              {item.wanted && <button className="btn tonal grow" onClick={() => void bought()}>I bought it</button>}
              {canWear && (
                <button className="btn tonal grow" aria-pressed={alone} onClick={() => void toggleWornToday(makeOutfit([item]), data.wears)}>
                  {alone && <Icon name="check" size={18} />} {alone ? 'Worn today' : 'Wear today'}
                </button>
              )}
              <button className="btn filled grow" onClick={() => go(`match/${item.id}`)}>Match this</button>
            </>
          )}
        </div>
      </footer>
      {pricing && <PriceSheet item={item} onClose={() => setPricing(false)} />}
      {noting && <NoteSheet item={item} onClose={() => setNoting(false)} />}
      {confirmDelete && (
        <Confirm
          title={`Delete ${titleOf(item)}?`}
          message={item.wanted ? "It will be removed from your wish list. This can't be undone." : "It will be removed from your wardrobe and from any saved outfits. This can't be undone." + (item.stored ? '' : ' If you only stopped wearing it, put it away: it keeps its history.')}
          instead={item.wanted || item.stored ? undefined : { label: 'Put it away', run: () => (setConfirmDelete(false), putAway(true)) }}
          confirmLabel="Delete"
          onConfirm={doDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      {confirmDiscard && (
        <Confirm title="Discard changes?" confirmLabel="Discard" cancelLabel="Keep editing"
          onConfirm={() => (setConfirmDiscard(false), setEdit(null))} onCancel={() => setConfirmDiscard(false)} />
      )}
    </div>
  );
}

/** Whether it is worth buying. */
function Worth({ item, data }: { item: ClothingItem; data: AppData }) {
  const added = useWorth([item], data).get(item.id);
  const text = added && worthText(added);
  return text ? <p className="card tonal title-s" data-testid="worth">{text}</p> : null;
}

/** What the user has already that is much like it: worth knowing before buying. */
function Alike({ item, data }: { item: ClothingItem; data: AppData }) {
  const found = alike(item, data.owned);
  if (!found.length) return null;
  return (
    <section aria-labelledby="alike-h">
      <h2 id="alike-h" className="title-m">{alikeText(found.length)}</h2>
      <div className="shelf scroll-x">{found.map((i) => <ItemThumb key={i.id} item={i} />)}</div>
    </section>
  );
}

/** What the app would wear with it, one of a kind each, best first. */
function GoesWith({ item, data }: { item: ClothingItem; data: AppData }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [found] = useAsync<ClothingItem[]>(`${data.rev}|${item.id}`, async () => {
    const outfits = await engine.outfitsAround(item, wearable(data.items), { profile: data.profile, weather, targetFormality: null }, 20);
    outfits.sort((a, b) => b.score.total - clash(b.items, weather) - (a.score.total - clash(a.items, weather)));
    return [...new Map(outfits.flatMap((o) => o.items).filter((i) => i.id !== item.id).map((i) => [i.id, i])).values()].slice(0, 8);
  }, '');
  if (found.state !== 'ready' || !found.value.length) return null;
  return (
    <section aria-labelledby="with-h">
      <h2 id="with-h" className="title-m">Goes with</h2>
      <div className="shelf scroll-x">{found.value.map((i) => <ItemThumb key={i.id} item={i} />)}</div>
    </section>
  );
}

export const CUT_FAILED = "Couldn't load the tool for this. The first time, it needs an internet connection.";

/** Takes another photo of the same garment, shown before it replaces the old one for good. Its colours are only changed if the user wants that. */
function ChangePhotoButton({ id }: { id: number }) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<(ImportedPhoto & { url: string }) | null>(null);
  const [recolour, setRecolour] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (found) URL.revokeObjectURL(found.url); }, [found]);
  const look = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const p = await importPhoto(file);
      setRecolour(false);
      setFound({ ...p, url: URL.createObjectURL(p.jpeg) });
    } catch {
      toast("Couldn't open that photo. The old one stays.");
    }
    setBusy(false);
  };
  const use = async ({ jpeg, analysis }: ImportedPhoto) => {
    setFound(null);
    setBusy(true);
    try {
      await replacePhoto(id, jpeg);
      let said = 'Photo changed.';
      if (recolour) {
        const colors = await engine.extractColors(analysis.pixels, analysis.width, analysis.height).catch(() => []);
        const now = await getItem(id);
        if (now && colors.length) await updateItem({ ...now, colors });
        else said = "Photo changed. Couldn't find its colours, so the old ones stay.";
      }
      const changed = await getItem(id);
      if (changed) clearByItself([changed], true);
      showPicture();
      toast(said);
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't change the photo. Please try again.");
    }
    setBusy(false);
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden data-testid="change-photo" onChange={(e) => { void look(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="btn action" onClick={() => input.current?.click()} disabled={busy}><Icon name="camera" size={18} /> {busy ? 'Changing…' : 'Change photo'}</button>
      {found && (
        <Sheet title="Use this photo instead?" onClose={() => setFound(null)}>
          <div className="photo shop-ask"><img src={found.url} alt="The new photo" /></div>
          <label className="row switch-row">
            <span className="col grow">
              <span className="title-s">Take its colours too</span>
              <span className="body-s muted">Otherwise the piece keeps the colours it has.</span>
            </span>
            <input type="checkbox" role="switch" checked={recolour} onChange={(e) => setRecolour(e.target.checked)} />
          </label>
          <div className="row gap12">
            <button className="btn outlined grow" onClick={() => setFound(null)}>Keep the old one</button>
            <button className="btn filled grow" onClick={() => void use(found)}>Use this</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

function PriceSheet({ item, onClose }: { item: ClothingItem; onClose: () => void }) {
  const [text, setText] = useState(item.price ? showMoney(item.price).replace(/[^\d.,\u0660-\u0669\u066b\u066c]/g, '') : '');
  const price = parsePrice(text);
  const save = () => {
    if (price == null) return;
    setPrice(item.id, price).then(onClose, () => toast("Couldn't save that. Please try again."));
  };
  return (
    <Sheet title="What did it cost?" onClose={onClose}>
      <form className="col gap16" onSubmit={(e) => (e.preventDefault(), save())}>
        <label className="field">
          <span className="label-l">Price</span>
          <input type="text" inputMode="decimal" autoComplete="off" value={text} maxLength={14} placeholder="e.g. 49.95" aria-invalid={price == null} aria-describedby="price-hint" onChange={(e) => setText(e.target.value)} />
        </label>
        <p id="price-hint" className="body-s muted" role="status">{price == null ? 'Please write it as a number, like 49.95.' : 'The app then shows what it costs each time you wear it. Leave it empty for no price.'}</p>
        <button className="btn filled" disabled={price == null}>Save</button>
      </form>
    </Sheet>
  );
}

function NoteSheet({ item, onClose }: { item: ClothingItem; onClose: () => void }) {
  const [text, setText] = useState(item.note ?? '');
  const save = () => void setNote(item.id, text.trim()).then(onClose, () => toast("Couldn't save that. Please try again."));
  return (
    <Sheet title="Note" onClose={onClose}>
      <form className="col gap16" onSubmit={(e) => (e.preventDefault(), save())}>
        <textarea className="note-field" rows={4} value={text} maxLength={MAX_NOTE} dir="auto" aria-label="Note" aria-describedby="note-hint" placeholder="e.g. Arket, size M, from Hamburg" onChange={(e) => setText(e.target.value)} />
        <p id="note-hint" className="body-s muted">Brand, size, a link to the shop or words of your own. The search in your wardrobe finds them too.</p>
        <button className="btn filled">Save</button>
      </form>
    </Sheet>
  );
}

/** The picture as in an online shop, for this piece. What is sent is shown first, unless the user has switched it on for all. */
function ShopPicture({ item }: { item: ClothingItem }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const acct = useAccount();
  const drawing = useDrawing();
  const clearing = useClearing();
  const has = hasCutout(item.imageId);
  if (!accountsConfigured || !canCutOut() || isMade(item)) return null;
  const make = async (sent: Sent | null, always = false) => {
    setAsking(false);
    if (always) allowWhole();
    setBusy(true);
    try {
      const what = sent ?? (await whatIsSent(item));
      const outcome = what ? await drawOne(item, what) : 'gone';
      if (outcome === 'made' && !shopOn()) setShopOn(true);
      if (outcome === 'refused') toast('The shop picture did not look like your piece. Your own picture stays.');
      if (outcome === 'today') toast('No more shop pictures today. Try again tomorrow.');
    } catch (e) {
      toast(isFull(e) ? DEVICE_FULL : "Couldn't reach the service for shop pictures. Try again later.");
    }
    setBusy(false);
  };
  const start = () => {
    if (!acct.user) {
      toast('Sign in first, then make shop pictures.');
      go('account');
    } else if (has && shopOn()) void make(null);
    else setAsking(true);
  };
  if (busy || (shopOn() && acct.user && ((clearing && !has) || (drawing.left > 0 && !shopMark(item)))))
    return <p className="row center-v gap12 body-m muted" role="status"><span className="spinner small" aria-hidden="true" /> Making the shop picture…</p>;
  return (
    <>
      <button className="btn outlined" onClick={start} disabled={drawing.left > 0}><Icon name="sparkle" size={18} /> Make a shop picture</button>
      {asking && <AskShopPicture item={item} onMake={(sent, always) => void make(sent, always)} onClose={() => setAsking(false)} />}
    </>
  );
}

const isMade = (item: ClothingItem) => hasCutout(item.imageId) && shopMark(item) === 'made';

/** [onMake] gets what is sent, and whether whole photos may be sent without asking from now on. */
export function AskShopPicture({ item, onMake, onClose }: { item: ClothingItem; onMake: (sent: Sent, always: boolean) => void; onClose: () => void }) {
  const [sent, setSent] = useState<Sent | null>();
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    let made = '';
    void whatIsSent(item).catch(() => null).then((s) => {
      if (!live) return;
      setSent(s);
      if (s) setUrl((made = URL.createObjectURL(s.picture)));
    });
    return () => {
      live = false;
      URL.revokeObjectURL(made);
    };
  }, [item.imageId]);
  return (
    <Sheet title="Make a shop picture?" onClose={onClose}>
      <div className="photo cutout shop-ask">
        {url ? <img src={url} alt={sent?.whole ? 'Your photo' : 'Your piece without its background'} /> : sent === undefined ? <span className="spinner" aria-hidden="true" /> : <p className="body-m muted">Couldn't get the picture ready. Check your connection and try again.</p>}
      </div>
      <p className="body-m muted">An AI redraws your piece as in an online shop. Only what you see here is sent to Cloudflare. Your own photo is kept.</p>
      {sent?.whole && <p className="body-m">The app can't cut this piece out cleanly, so the whole photo is sent, with what is around the piece.</p>}
      {sent?.whole
        ? <button className="btn filled" onClick={() => onMake(sent, true)}>Send it, and don't ask again</button>
        : <p className="body-m muted">New pieces follow by themselves, but only without their background. You can switch this off in your profile.</p>}
      <button className={'btn ' + (sent?.whole ? 'outlined' : 'filled')} disabled={!sent} onClick={() => onMake(sent!, false)}>{sent?.whole ? 'Send only this one' : 'Make it'}</button>
    </Sheet>
  );
}

/** Not while its shop picture is on the way: that would take the place of what was touched up. */
function TouchUpButton({ item }: { item: ClothingItem }) {
  const [open, setOpen] = useState<'wipe' | 'missing' | null>(null);
  const drawing = useDrawing();
  if (!hasCutout(item.imageId)) return null;
  return (
    <>
      <button className="btn action" onClick={() => setOpen('wipe')} disabled={drawing.left > 0 && !shopMark(item)}><Icon name="edit" size={18} /> Touch up</button>
      {open === 'wipe' && <TouchUp imageId={item.imageId} onClose={() => setOpen(null)} onSaved={showPicture} onMissing={() => setOpen('missing')} />}
      {open === 'missing' && <Missing imageId={item.imageId} onClose={() => setOpen(null)} onSaved={showPicture} />}
    </>
  );
}

/** The buttons for the picture are at the other end of the page: back up to see what became of it. */
const showPicture = () => window.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' });

/** With Undo, for the picture it takes away may have been made by hand. */
async function changePicture(item: ClothingItem, change: () => Promise<void>, done: string) {
  const failed = () => toast("Couldn't change the picture.");
  try {
    const undo = await withWayBack(item, change);
    showPicture();
    toast(done, { label: 'Undo', run: () => void undo().catch(failed) });
  } catch {
    failed();
  }
}

function UndoShopPicture({ item }: { item: ClothingItem }) {
  const [busy, setBusy] = useState(false);
  if (!isMade(item)) return null;
  const undo = async () => {
    setBusy(true);
    await changePicture(item, () => backToPhoto(item), 'Made from your photo again.');
    setBusy(false);
  };
  return (
    <button className="btn action" onClick={() => void undo()} disabled={busy}>
      {busy ? <span className="spinner small" aria-hidden="true" /> : <Icon name="back" size={18} />} Undo picture changes
    </button>
  );
}

/** Offers the garment without its background; the photo stays, and the user decides which one to see. */
function CutOutButton({ item }: { item: ClothingItem }) {
  const { imageId } = item;
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState<{ blob: Blob; url: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => () => { if (cut) URL.revokeObjectURL(cut.url); }, [cut]);
  if (!canCutOut()) return null;
  if (hasCutout(imageId))
    return <button className="btn action" onClick={() => void changePicture(item, () => showPhoto(item), 'This is your photo.')}><Icon name="gallery" size={18} /> Show the photo again</button>;
  const start = async () => {
    setBusy(true);
    try {
      const photo = await getImage(imageId);
      const blob = photo ? await cutOut(photo, 'anyway') : null;
      if (!live.current) return;
      if (blob) setCut({ blob, url: URL.createObjectURL(blob) });
      else setMissing(true); // nothing it is sure of: the user shows it where the garment is
    } catch {
      if (live.current) toast(CUT_FAILED);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const keep = () => {
    changeCutout(imageId, cut!.blob).then(() => forgetShopPicture(imageId)).then(drawShopPictures).catch(() => toast("Couldn't save the picture. The device may be full."));
    setCut(null);
    showPicture();
  };
  return (
    <>
      <button className="btn action" onClick={start} disabled={busy}>
        {busy ? <span className="spinner small" aria-hidden="true" /> : <Icon name="sparkle" size={18} />} {busy ? 'Removing the background…' : 'Remove background'}
      </button>
      {cut && (
        <Sheet title="Use this picture?" onClose={() => setCut(null)}>
          <div className="photo cutout detail-photo"><img src={cut.url} alt="The garment without its background" style={{ objectFit: 'contain' }} /></div>
          <p className="body-m muted">Check the edges, sleeves and any gaps. Your photo is kept either way, and colours still come from it.</p>
          <div className="row gap12">
            <button className="btn outlined grow" onClick={() => setCut(null)}>Keep the photo</button>
            <button className="btn filled grow" onClick={keep}>Use this</button>
          </div>
          <button className="btn text" onClick={() => (setCut(null), setMissing(true))}>Is something missing?</button>
        </Sheet>
      )}
      {missing && <Missing imageId={imageId} onClose={() => setMissing(false)} onSaved={showPicture} />}
    </>
  );
}
