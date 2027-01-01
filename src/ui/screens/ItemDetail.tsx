import { useEffect, useRef, useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { CATEGORY, FORMALITY_NAME, PATTERN_NAME, SEASONS, SEASON_NAME, SLOT_NAME, displayName, dominantColor, itemSlot, wearable, type ClothingItem } from '../../engine/model';
import { deleteItem, getImage, getItem, replacePhoto, setAway, updateItem } from '../../data/db';
import { canCutOut, cutOut } from '../../image/cutoutClient';
import { importPhoto } from '../../image/photo';
import { engine } from '../../worker/client';
import { relativeDay, wearStats } from '../wear';
import { ColorBar, Confirm, EmptyState, Icon, ItemThumb, Loading, Photo, Sheet, Swatch, TopBar } from '../components';
import { warmthLabel } from '../format';
import { clearByItself, keepPhotos, useClearing } from '../clear';
import { useTint } from '../motion';
import { accountsConfigured, useAccount } from '../../sync/account';
import { backToPhoto, drawOne, drawShopPictures, forgetShopPicture, setShopOn, shopMark, shopOn, useDrawing, whatIsSent } from '../shop';
import { back, changeCutout, go, hasCutout, toast, useAsync, usePhotoUrl, useUnsavedWork, type AppData } from '../store';
import { Draft, type ItemDraft } from '../draft';
import { ReviewForm, colourAt } from './ReviewForm';

export function ItemDetailScreen({ id, data }: { id: number; data: AppData }) {
  const item = data.items.find((i) => i.id === id);
  const [edit, setEdit] = useState<ItemDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const url = usePhotoUrl(item?.imageId);
  useTint(item ? dominantColor(item) : null);
  useUnsavedWork(edit != null && item != null, () => setConfirmDiscard(true));

  if (!data.loaded) return <div className="screen"><TopBar title="Item" onBack={() => back()} /><Loading text="Loading item…" /></div>;
  if (!item)
    return (
      <div className="screen">
        <TopBar title="Item" onBack={() => back()} />
        <EmptyState icon="search" title="This item is no longer in your wardrobe" actionLabel="Back" onAction={() => go('wardrobe')} />
      </div>
    );

  const toggleFav = () => updateItem({ ...item, favorite: !item.favorite }).catch(() => toast("Couldn't update favourite."));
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
      await updateItem(Draft.applyTo(edit, item));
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
  const attr = (label: string, value: string) => (
    <div className="attr" key={label}><span className="muted">{label}</span><span>{value}</span></div>
  );

  return (
    <div className="screen">
      {edit ? (
        <TopBar title="Edit item" onBack={() => setConfirmDiscard(true)} />
      ) : (
        <TopBar
          clear
          title={displayName(item)}
          onBack={() => back()}
          actions={
            <>
              <button className="icon-btn" onClick={toggleFav} aria-pressed={item.favorite} aria-label={item.favorite ? 'Remove from favourites' : 'Add to favourites'}>
                <Icon name={item.favorite ? 'heart' : 'heartOutline'} className={item.favorite ? 'primary' : ''} />
              </button>
              <button className="icon-btn" onClick={() => setEdit(Draft.from(item))} aria-label="Edit item"><Icon name="edit" /></button>
            </>
          }
        />
      )}
      <main className="content">
        {edit ? (
          <ReviewForm photoUrl={url} draft={edit} onChange={(fn) => setEdit((d) => (d ? fn(d) : d))} colorsLoading={false} colorsFailed={false} onPickAt={pickAt} />
        ) : (
          <div className="col gap16">
            <Photo imageId={item.imageId} alt={`Photo of ${displayName(item)}`} className="detail-photo" fit="contain" />
            <div>
              <h1 className="item-name">{displayName(item)}</h1>
              <p className="muted item-worn">{worn ? `Worn ${worn.count === 1 ? 'once' : `${worn.count} times`}, last ${relativeDay(worn.last)}` : 'Not worn yet'}</p>
            </div>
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
            <label className="card row switch-row">
              <span className="col grow">
                <span className="title-s">In the wash</span>
                <span className="body-s muted">Not suggested until it's back.</span>
              </span>
              <input type="checkbox" role="switch" checked={!!item.away} onChange={(e) => setAway([item.id], e.target.checked).catch(() => toast("Couldn't save that. Please try again."))} />
            </label>
            <section className="card">
              <h2>Details</h2>
              <div>
              {attr('Category', `${CATEGORY[item.category].displayName} (${SLOT_NAME[itemSlot(item)]})`)}
              {attr('Warmth', `${item.warmth} of 5 · ${warmthLabel(item.warmth)}`)}
              {attr('Formality', FORMALITY_NAME[item.formality])}
              {attr('Pattern', PATTERN_NAME[item.pattern])}
              {attr('Water resistant', item.waterResistant ? 'Yes' : 'No')}
              {attr('Seasons', item.seasons.length === 0 ? 'Any season' : SEASONS.filter((s) => item.seasons.includes(s)).map((s) => SEASON_NAME[s]).join(', '))}
              {attr('Favourite', item.favorite ? 'Yes' : 'No')}
              {attr('Added', new Date(item.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }))}
              </div>
            </section>
            <div className="actions">
              <CutOutButton key={item.imageId} imageId={item.imageId} />
              <UndoShopPicture key={`shop-${item.imageId}`} item={item} />
              <ChangePhotoButton id={item.id} />
            </div>
            <button className="btn danger" onClick={() => setConfirmDelete(true)}>Delete item</button>
          </div>
        )}
      </main>
      <footer className="bottom-bar">
        <div className="row gap12 end">
          {edit ? (
            <>
              <button className="btn text" onClick={() => setConfirmDiscard(true)} disabled={saving}>Cancel</button>
              <button className="btn filled grow" onClick={saveEdit} disabled={!edit.category || saving}>{saving ? 'Saving…' : 'Save changes'}</button>
            </>
          ) : (
            <button className="btn filled grow" onClick={() => go(`match/${item.id}`)}>Match this</button>
          )}
        </div>
      </footer>
      {confirmDelete && (
        <Confirm
          title={`Delete ${displayName(item)}?`}
          message="It will be removed from your wardrobe and from any saved outfits. This can't be undone."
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

/** What the app would wear with it, one of a kind each, best first. */
function GoesWith({ item, data }: { item: ClothingItem; data: AppData }) {
  const weather = data.weather.override ?? data.weather.fetched;
  const [found] = useAsync<ClothingItem[]>(`${data.rev}|${item.id}`, async () => {
    const outfits = await engine.outfitsAround(item, wearable(data.items), { profile: data.profile, weather, targetFormality: null }, 10);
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

/** Takes another photo of the same garment. Its colours are only changed if the user wants that. */
function ChangePhotoButton({ id }: { id: number }) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const change = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const p = await importPhoto(file);
      await replacePhoto(id, p.jpeg);
      const changed = await getItem(id);
      if (changed) clearByItself([changed]);
      const recolour = async () => {
        const colors = await engine.extractColors(p.analysis.pixels, p.analysis.width, p.analysis.height);
        const now = await getItem(id);
        if (now && colors.length) await updateItem({ ...now, colors });
        else toast("Couldn't find colours in the new photo. The old ones stay.");
      };
      toast('Photo changed. The colours are still the old ones.', { label: 'Use new colours', run: () => void recolour().catch(() => toast("Couldn't update the colours.")) });
    } catch {
      toast("Couldn't open that photo. The old one stays.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" hidden data-testid="change-photo" onChange={(e) => { void change(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="btn action" onClick={() => input.current?.click()} disabled={busy}><Icon name="camera" size={18} /> {busy ? 'Changing…' : 'Change photo'}</button>
    </>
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
  const make = async (cut: Blob | null) => {
    setAsking(false);
    setBusy(true);
    try {
      if (!has && cut) await changeCutout(item.imageId, cut);
      const outcome = await drawOne(item);
      if (outcome === 'made') setShopOn(true);
      if (outcome === 'refused') toast('The shop picture did not look like your piece. Your own picture stays.');
      if (outcome === 'today') toast('No more shop pictures today. Try again tomorrow.');
    } catch {
      toast("Couldn't reach the service for shop pictures. Try again later.");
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
  if (busy || (shopOn() && acct.user && ((clearing && !has) || (drawing.left > 0 && !shopMark(item.imageId)))))
    return <p className="row center-v gap12 body-m muted" role="status"><span className="spinner small" aria-hidden="true" /> Making the shop picture…</p>;
  return (
    <>
      <button className="btn outlined" onClick={start} disabled={drawing.left > 0}><Icon name="sparkle" size={18} /> Make a shop picture</button>
      {asking && <AskShopPicture item={item} onMake={(cut) => void make(cut)} onClose={() => setAsking(false)} />}
    </>
  );
}

const isMade = (item: ClothingItem) => hasCutout(item.imageId) && shopMark(item.imageId) === 'made';

function AskShopPicture({ item, onMake, onClose }: { item: ClothingItem; onMake: (cut: Blob) => void; onClose: () => void }) {
  const [cut, setCut] = useState<Blob | null>();
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    let made = '';
    void whatIsSent(item).catch(() => null).then((b) => {
      if (!live) return;
      setCut(b);
      if (b) setUrl((made = URL.createObjectURL(b)));
    });
    return () => {
      live = false;
      URL.revokeObjectURL(made);
    };
  }, [item.imageId]);
  return (
    <Sheet title="Make a shop picture?" onClose={onClose}>
      <div className="photo cutout shop-ask">
        {url ? <img src={url} alt="Your piece without its background" style={{ objectFit: 'contain' }} /> : cut === undefined ? <span className="spinner" aria-hidden="true" /> : <p className="body-m muted">The app can't tell this piece from its background. Try another photo, laid flat on a plain background.</p>}
      </div>
      <p className="body-m muted">An AI redraws your piece as in an online shop. Only what you see here is sent to Cloudflare. Your own photo is kept.</p>
      <p className="body-m muted">Your other pieces and new ones follow by themselves. You can switch this off in your profile.</p>
      <button className="btn filled" disabled={!cut} onClick={() => onMake(cut!)}>Make it</button>
    </Sheet>
  );
}

function UndoShopPicture({ item }: { item: ClothingItem }) {
  const [busy, setBusy] = useState(false);
  if (!isMade(item)) return null;
  const undo = async () => {
    setBusy(true);
    await backToPhoto(item).catch(() => toast("Couldn't change the picture."));
    setBusy(false);
  };
  return (
    <button className="btn action" onClick={() => void undo()} disabled={busy}>
      {busy ? <span className="spinner small" aria-hidden="true" /> : <Icon name="back" size={18} />} Undo shop picture
    </button>
  );
}

/** Offers the garment without its background; the photo stays, and the user decides which one to see. */
function CutOutButton({ imageId }: { imageId: string }) {
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState<{ blob: Blob; url: string } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useEffect(() => () => { if (cut) URL.revokeObjectURL(cut.url); }, [cut]);
  if (!canCutOut()) return null;
  if (hasCutout(imageId))
    return <button className="btn action" onClick={() => changeCutout(imageId, null).then(() => keepPhotos([imageId])).catch(() => toast("Couldn't change the picture."))}><Icon name="gallery" size={18} /> Show the photo again</button>;
  const start = async () => {
    setBusy(true);
    try {
      const photo = await getImage(imageId);
      const blob = photo ? await cutOut(photo, true) : null;
      if (!live.current) return;
      if (blob) setCut({ blob, url: URL.createObjectURL(blob) });
      else toast("Couldn't tell the garment from its background. The photo stays as it is.");
    } catch {
      if (live.current) toast(CUT_FAILED);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const keep = () => {
    forgetShopPicture(imageId);
    changeCutout(imageId, cut!.blob).then(drawShopPictures).catch(() => toast("Couldn't save the picture. The device may be full."));
    setCut(null);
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
        </Sheet>
      )}
    </>
  );
}
