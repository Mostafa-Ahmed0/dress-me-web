import { useState } from 'react';
import { nameOf } from '../../engine/analyzer';
import { CATEGORY, FORMALITY_NAME, PATTERN_NAME, SEASONS, SEASON_NAME, SLOT_NAME, displayName, itemSlot } from '../../engine/model';
import { deleteItem, getImage, updateItem } from '../../data/db';
import { photoPixels } from '../../image/photo';
import { engine } from '../../worker/client';
import { relativeDay, wearStats } from '../wear';
import { ColorBar, Confirm, EmptyState, Icon, Loading, Photo, Swatch, TopBar } from '../components';
import { warmthLabel } from '../format';
import { back, go, toast, usePhotoUrl, useUnsavedWork, type AppData } from '../store';
import { Draft, ReviewForm, type ItemDraft } from './ReviewForm';

export function ItemDetailScreen({ id, data }: { id: number; data: AppData }) {
  const item = data.items.find((i) => i.id === id);
  const [edit, setEdit] = useState<ItemDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const url = usePhotoUrl(item?.imageId);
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
    try {
      const blob = await getImage(item.imageId);
      if (!blob) throw new Error();
      const px = await photoPixels(blob, 512);
      const c = await engine.samplePatch(px.pixels, px.width, px.height, x, y);
      if (c == null) toast("Couldn't read a colour there. Try another spot.");
      else setEdit((d) => (d ? Draft.addColor(d, c) : d));
    } catch {
      toast("Couldn't read a colour there. Try another spot.");
    }
  };

  const attr = (label: string, value: string) => (
    <div className="attr" key={label}><span className="muted">{label}</span><span>{value}</span></div>
  );

  return (
    <div className="screen">
      {edit ? (
        <TopBar title="Edit item" onBack={() => setConfirmDiscard(true)} />
      ) : (
        <TopBar
          title={displayName(item)}
          onBack={() => back()}
          actions={
            <>
              <button className="icon-btn" onClick={toggleFav} aria-pressed={item.favorite} aria-label={item.favorite ? 'Remove from favourites' : 'Add to favourites'}>
                <Icon name={item.favorite ? 'heart' : 'heartOutline'} className={item.favorite ? 'primary' : ''} />
              </button>
              <button className="icon-btn" onClick={() => setEdit(Draft.from(item))} aria-label="Edit item"><Icon name="edit" /></button>
              <button className="icon-btn" onClick={() => setConfirmDelete(true)} aria-label="Delete item"><Icon name="trash" /></button>
            </>
          }
        />
      )}
      <main className="content">
        {edit ? (
          <ReviewForm photoUrl={url} draft={edit} onChange={(fn) => setEdit((d) => (d ? fn(d) : d))} colorsLoading={false} colorsFailed={false} onPickAt={pickAt} />
        ) : (
          <div className="col gap20">
            <Photo imageId={item.imageId} alt={`Photo of ${displayName(item)}`} className="detail-photo" fit="contain" />
            <section className="col gap8">
              <h2 className="title-l">Colours</h2>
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
            <section className="col gap4">
              <h2 className="title-l">Details</h2>
              {attr('Category', `${CATEGORY[item.category].displayName} (${SLOT_NAME[itemSlot(item)]})`)}
              {attr('Warmth', `${item.warmth} of 5 · ${warmthLabel(item.warmth)}`)}
              {attr('Formality', FORMALITY_NAME[item.formality])}
              {attr('Pattern', PATTERN_NAME[item.pattern])}
              {attr('Water resistant', item.waterResistant ? 'Yes' : 'No')}
              {attr('Seasons', item.seasons.length === 0 ? 'Any season' : SEASONS.filter((s) => item.seasons.includes(s)).map((s) => SEASON_NAME[s]).join(', '))}
              {attr('Favourite', item.favorite ? 'Yes' : 'No')}
              {attr('Added', new Date(item.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }))}
              {(() => {
                const s = wearStats(data.wears).get(item.id);
                return attr('Worn', s ? `${s.count} ${s.count === 1 ? 'time' : 'times'} · last ${relativeDay(s.last)}` : 'Not logged yet');
              })()}
            </section>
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
            <button className="btn filled grow" onClick={() => go(`match/${item.id}`)}><Icon name="sparkle" /> Match this</button>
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
