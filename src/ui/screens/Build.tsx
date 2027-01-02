// Put an outfit together by hand: pick pieces, see the score change, give it a name and keep it.
import { useEffect, useState } from 'react';
import { isComplete, makeOutfit, missingSlots, type ClothingItem, type Outfit } from '../../engine/model';
import { saveOutfit, wearKey } from '../../data/db';
import { engine } from '../../worker/client';
import { Confirm, EmptyState, Loading, OutfitCard, PickGrid, TopBar } from '../components';
import { back, go, toast, useAsync, useUnsavedWork, type AppData } from '../store';
import { pickPiece } from '../pick';
import { MAX_NAME } from '../draft';

export function BuildScreen({ data, id }: { data: AppData; id: number | null }) {
  const saved = id == null ? undefined : data.saved.find((s) => s.id === id);
  const [picked, setPicked] = useState<number[] | null>(null);
  const [name, setName] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!data.loaded || picked) return;
    setPicked(saved?.itemIds ?? []);
    setName(saved?.name ?? '');
  }, [data.loaded, picked, saved]);
  useUnsavedWork(changed, () => setLeaving(true));

  const items = (picked ?? []).map((x) => data.owned.find((i) => i.id === x)).filter((i): i is ClothingItem => i != null);
  const weather = data.weather.override ?? data.weather.fetched;
  const [scored] = useAsync<Outfit>(items.length ? JSON.stringify([data.rev, items.map((i) => i.id)]) : null,
    async () => makeOutfit(items, await engine.scoreOutfit(makeOutfit(items), { profile: data.profile, weather, targetFormality: null })), "Couldn't score this outfit.");

  /** Other pieces than the saved outfit has: it can stay as it is, beside this one. */
  const other = saved != null && items.length >= 2 && wearKey(items.map((i) => i.id)) !== wearKey(saved.itemIds);
  const save = async (both = false) => {
    try {
      // The name stays with the outfit that had it, unless a new one was typed.
      await saveOutfit(items.map((i) => i.id), both && name.trim() === saved?.name ? '' : name, both ? undefined : saved?.id);
      setChanged(false);
      go('plan');
      toast(both ? 'Saved as another outfit.' : 'Outfit saved.');
    } catch {
      toast("Couldn't save the outfit. Please try again.");
    }
  };
  if (!data.loaded || !picked) return <div className="screen"><TopBar title="Your own outfit" onBack={() => back('plan')} /><Loading text="Loading wardrobe…" /></div>;
  if (data.items.length === 0)
    return <div className="screen"><TopBar title="Your own outfit" onBack={() => back('plan')} /><main className="content"><EmptyState icon="wardrobe" title="Your wardrobe is empty" actionLabel="Add clothes" onAction={() => go('add')} /></main></div>;
  const outfit = scored.state === 'ready' && items.length ? scored.value : null;
  return (
    <div className="screen">
      <TopBar title={saved ? 'Edit outfit' : 'Your own outfit'} onBack={() => (changed ? setLeaving(true) : back('plan'))} />
      <main className="content col gap16">
        {outfit ? <OutfitCard outfit={outfit} maxCollapsed={2} /> : <p className="body-m muted">Pick pieces below. The score and tips appear here.</p>}
        <PickGrid items={data.owned.filter((i) => !i.stored || picked.includes(i.id))} picked={picked} onPick={(i) => { setChanged(true); setPicked((p) => pickPiece(p ?? [], i, data.owned)); }} />
        <label className="field">
          <span className="label-l">Name (optional)</span>
          <input type="text" value={name} maxLength={MAX_NAME} placeholder="e.g. Friday office" autoCapitalize="sentences" enterKeyHint="done" onChange={(e) => { setChanged(true); setName(e.target.value); }} />
        </label>
      </main>
      <footer className="bottom-bar">
        {items.length > 0 && !isComplete(makeOutfit(items)) && <p className="body-s muted">You can save it like this and finish it later ({missingSlots(makeOutfit(items)).length} missing).</p>}
        <div className="actions">
          {other && <button className="btn outlined" onClick={() => void save(true)}>Keep both</button>}
          <button className="btn filled" disabled={items.length < 2 || (saved != null && !changed)} onClick={() => void save()}>{items.length < 2 ? 'Pick at least 2 pieces' : saved ? 'Save changes' : 'Save outfit'}</button>
        </div>
      </footer>
      {leaving && (
        <Confirm title="Discard this outfit?" confirmLabel="Discard" cancelLabel="Keep editing" onCancel={() => setLeaving(false)} onConfirm={() => { setLeaving(false); back('plan'); }} />
      )}
    </div>
  );
}
