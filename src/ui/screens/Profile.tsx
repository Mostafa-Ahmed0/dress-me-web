import { useEffect, useRef, useState, type ReactNode } from 'react';
import { estimateUndertone, nameOf } from '../../engine/analyzer';
import { UNDERTONES, UNDERTONE_NAME, UNIT_SYMBOL, type NamedColor, type TemperatureUnit, type Undertone, type UserProfile } from '../../engine/model';
import { saveBackupFile } from '../keep';
import { restoreBackup } from '../restore';
import { DEVICE_FULL, requestPersistence } from '../../data/db';
import { canCutOut } from '../../image/cutoutClient';
import { photoPixels } from '../../image/photo';
import { circleToNormRect, fitImage } from '../../image/skin';
import { engine } from '../../worker/client';
import { Confirm, Icon, InstallCard, Loading, Segmented, Sheet, Swatch, TopBar } from '../components';
import { MONK_SCALE, UNDERTONE_HINT, WEARABLE, adjustSkin, hslToArgb, knownName } from '../profileColors';
import { accountsConfigured, allArrived, useAccount } from '../../sync/account';
import { appVersion, here, inApp } from '../phone';
import type { ClothingItem } from '../../engine/model';
import { setShopOn, shopOn, useDrawing } from '../shop';
import { FIRST_TIME, REMINDER_EVENT, canRemind, reminderAt, setReminder } from '../morning';
import { clearBackgrounds, drawOlder, keepPhotos, noRoom, olderOnes, setByItself, stopClearing, useClearing } from '../clear';
import { changeCutout, go, hasCutout, toast, updateProfile as update, useAsync, useUnsavedWork, type AppData } from '../store';

import { CUT_FAILED } from './ItemDetail';

const colourName = (argb: number) => knownName(argb) ?? nameOf(argb);

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="card col gap12" aria-label={title}>
      <div>
        <h2 className="title-m">{title}</h2>
        {subtitle && <p className="body-s muted">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export function ProfileScreen({ data }: { data: AppData }) {
  const p = data.profile;
  const [sheet, setSheet] = useState<'FAV' | 'AVOID' | null>(null);
  const hasSkin = p.skinTone != null || p.undertone != null;
  const [palette] = useAsync<NamedColor[]>(hasSkin ? JSON.stringify(p) : null, () => engine.personalPalette(p), "Couldn't work out your palette.");

  return (
    <div className="screen">
      <TopBar title="Profile" />
      <main className="content col gap16">
        <p className="body-m muted">Outfits are matched to your skin tone and the colours you love.</p>
        <SkinToneCard profile={p} update={update} />
        <Section title="Undertone" subtitle={UNDERTONE_HINT}>
          <Segmented<Undertone>
            label="Undertone"
            options={UNDERTONES.map((u) => [u, UNDERTONE_NAME[u]] as [Undertone, string])}
            value={p.undertone}
            onChange={(u) => update((x) => ({ ...x, undertone: x.undertone === u ? null : u }))}
          />
          {(() => {
            const s = p.skinTone != null ? estimateUndertone(p.skinTone) : null;
            return s && s !== p.undertone ? (
              <div className="row center-v gap8">
                <p className="body-s grow">Your skin tone suggests {UNDERTONE_NAME[s].toLowerCase()}.</p>
                <button className="btn text" onClick={() => update((x) => ({ ...x, undertone: s }))}>Use {UNDERTONE_NAME[s].toLowerCase()}</button>
              </div>
            ) : null;
          })()}
        </Section>
        <ColorList title="Favourite colours" colors={p.favoriteColors} empty="None yet. Add the colours you most like wearing."
          onAdd={() => setSheet('FAV')} onRemove={(c) => update((x) => ({ ...x, favoriteColors: x.favoriteColors.filter((y) => y !== c) }))} />
        <ColorList title="Colours to avoid" colors={p.avoidColors} empty="None. Add colours you never want suggested."
          onAdd={() => setSheet('AVOID')} onRemove={(c) => update((x) => ({ ...x, avoidColors: x.avoidColors.filter((y) => y !== c) }))} />
        <Section title="Your palette" subtitle="Colours that suit you, best first.">
          {!hasSkin ? (
            <p className="body-m muted">Set your skin tone or undertone to see colours that flatter you.</p>
          ) : palette.state === 'loading' ? (
            <Loading text="Working out your palette…" />
          ) : palette.state === 'error' ? (
            <p className="body-m error-text">{palette.message}</p>
          ) : palette.value.length === 0 ? (
            <p className="body-m muted">No palette suggestions are available yet.</p>
          ) : (
            <ul className="palette" data-testid="palette">
              {palette.value.map((c) => (
                <li key={c.argb}><Swatch argb={c.argb} size={40} label={c.name} /><span className="label-s">{c.name}</span></li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Temperature unit">
          <Segmented<TemperatureUnit> label="Temperature unit" options={[['CELSIUS', UNIT_SYMBOL.CELSIUS], ['FAHRENHEIT', UNIT_SYMBOL.FAHRENHEIT]]}
            value={p.temperatureUnit} onChange={(u) => update((x) => ({ ...x, temperatureUnit: u }))} />
        </Section>
        {canRemind() && <MorningCard data={data} />}
        {data.owned.length > 0 && canCutOut() && <PicturesCard data={data} />}
        <InstallCard hasClothes={data.items.length > 0} />
        <DataCard count={data.owned.length} />
      </main>
      {sheet && (
        <ColorGridSheet
          kind={sheet}
          selected={sheet === 'FAV' ? p.favoriteColors : p.avoidColors}
          other={sheet === 'FAV' ? p.avoidColors : p.favoriteColors}
          onClose={() => setSheet(null)}
          onToggle={(argb) =>
            update((x) => {
              if (sheet === 'FAV') {
                if (x.favoriteColors.includes(argb)) return { ...x, favoriteColors: x.favoriteColors.filter((c) => c !== argb) };
                return { ...x, favoriteColors: [...new Set([...x.favoriteColors, argb])], avoidColors: x.avoidColors.filter((c) => c !== argb), onboardingComplete: true };
              }
              if (x.avoidColors.includes(argb)) return { ...x, avoidColors: x.avoidColors.filter((c) => c !== argb) };
              return { ...x, avoidColors: [...new Set([...x.avoidColors, argb])], favoriteColors: x.favoriteColors.filter((c) => c !== argb) };
            })
          }
        />
      )}
    </div>
  );
}

function MorningCard({ data }: { data: AppData }) {
  const [at, setAt] = useState(reminderAt);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    // After the phone asked whether the app may show notifications, and on coming back from its settings.
    const answered = () => (setAt(reminderAt()), setRefused(!reminderAt()));
    const back = () => setAt(reminderAt());
    addEventListener(REMINDER_EVENT, answered);
    document.addEventListener('visibilitychange', back);
    return () => (removeEventListener(REMINDER_EVENT, answered), document.removeEventListener('visibilitychange', back));
  }, []);
  const set = (time: string) => {
    setRefused(false);
    setReminder(time, data);
    setAt(reminderAt());
  };
  return (
    <Section title="Morning reminder">
      <label className="switch-row">
        <span className="body-s muted grow">A notification with the outfit you planned for the day.</span>
        <input type="checkbox" role="switch" aria-label="Morning reminder" checked={!!at} onChange={(e) => set(e.target.checked ? FIRST_TIME : '')} />
      </label>
      {at && (
        <label className="field">
          <span className="label-l">Time</span>
          <input type="time" value={at} onChange={(e) => e.target.value && set(e.target.value)} />
        </label>
      )}
      {refused && !at && <p className="body-s error-text" role="alert">Your phone doesn't let Wardrobe show notifications. Allow it in the phone's settings, under Apps.</p>}
    </Section>
  );
}

function SkinToneCard({ profile, update }: { profile: UserProfile; update: (fn: (p: UserProfile) => UserProfile) => void }) {
  const tone = profile.skinTone;
  const [fine, setFine] = useState<{ base: number; lightness: number; warmth: number } | null>(null);
  const [selfie, setSelfie] = useState<{ url: string; pixels: Uint32Array; w: number; h: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [sampled, setSampled] = useState<number | null>(null);
  const [sampling, setSampling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);

  // The selfie lives only in memory and is dropped as soon as this card goes away.
  const selfieUrl = useRef<string | null>(null);
  const gen = useRef(0);
  const drop = () => {
    gen.current++;
    if (selfieUrl.current) URL.revokeObjectURL(selfieUrl.current);
    selfieUrl.current = null;
    setSelfie(null);
    setSampled(null);
    setError(null);
  };
  useEffect(() => () => drop(), []);

  const load = async (file: File | undefined) => {
    if (!file) return;
    drop();
    const myGen = gen.current;
    setImporting(true);
    try {
      const px = await photoPixels(file, 1280);
      if (myGen !== gen.current) return;
      selfieUrl.current = URL.createObjectURL(file);
      setSelfie({ url: selfieUrl.current, pixels: px.pixels, w: px.width, h: px.height });
    } catch {
      toast("Couldn't open that photo. Try another one.");
    } finally {
      setImporting(false);
    }
  };

  const sample = async (r: { left: number; top: number; right: number; bottom: number }) => {
    if (!selfie) return;
    const myGen = gen.current;
    setSampling(true);
    setError(null);
    try {
      const t = await engine.sampleSkin(selfie.pixels, selfie.w, selfie.h, r);
      if (myGen !== gen.current) return;
      setSampled(t);
      if (t == null) setError("Couldn't read skin there. Move the circle onto your cheek or forehead, in even light.");
    } catch {
      if (myGen !== gen.current) return;
      setSampled(null);
      setError("Couldn't read skin there. Move the circle onto your cheek or forehead, in even light.");
    } finally {
      setSampling(false);
    }
  };

  const preview = fine ? adjustSkin(fine.base, fine.lightness, fine.warmth) : null;

  return (
    <Section title="Skin tone">
      <div className="row center-v gap12">
        {tone != null ? (
          <>
            <Swatch argb={tone} size={48} label={`Your skin tone: ${colourName(tone)}`} />
            <span className="body-l grow" data-testid="skin-name">{colourName(tone)}</span>
          </>
        ) : (
          <span className="body-l muted">Not set</span>
        )}
      </div>
      {tone != null && !fine && (
        <div className="row gap8">
          <button className="btn text" onClick={() => setFine({ base: tone, lightness: 0, warmth: 0 })}>Fine-tune</button>
          <button className="btn text" onClick={() => update((x) => ({ ...x, skinTone: null }))}>Clear</button>
        </div>
      )}
      {fine && preview != null && (
        <div className="col gap8">
          <div className="row center-v gap8">
            <Swatch argb={fine.base} size={36} label="Current tone" /> <span aria-hidden="true">→</span>
            <Swatch argb={preview} size={44} label={`Adjusted tone ${colourName(preview)}`} />
          </div>
          <label className="col">
            <span className="row label-m"><span className="grow">Lighter</span><span>Deeper</span></span>
            <input type="range" min={-1} max={1} step={0.05} value={-fine.lightness} aria-label="Lightness" onChange={(e) => setFine({ ...fine, lightness: -Number(e.target.value) })} />
          </label>
          <label className="col">
            <span className="row label-m"><span className="grow">Rosier</span><span>More golden</span></span>
            <input type="range" min={-1} max={1} step={0.05} value={fine.warmth} aria-label="Warmth" onChange={(e) => setFine({ ...fine, warmth: Number(e.target.value) })} />
          </label>
          <div className="row">
            <button className="btn text" onClick={() => setFine(null)}>Cancel</button>
            <span className="grow" />
            <button className="btn filled" onClick={() => (update((x) => ({ ...x, skinTone: preview, onboardingComplete: true })), setFine(null))}>Save tone</button>
          </div>
        </div>
      )}
      <input ref={camRef} type="file" accept="image/*" capture="user" hidden onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={galRef} type="file" accept="image/*" hidden onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} />
      {importing ? (
        <Loading text="Opening photo…" />
      ) : selfie ? (
        <div className="col gap8">
          <SelfieSampler url={selfie.url} w={selfie.w} h={selfie.h} onSample={sample} />
          {sampling && <Loading text="Reading colour…" />}
          {error && <p className="body-s error-text">{error}</p>}
          {sampled != null && (
            <div className="row center-v gap12">
              <Swatch argb={sampled} size={44} label={`Sampled skin colour ${colourName(sampled)}`} />
              <span className="body-m grow">Does this match your skin?</span>
            </div>
          )}
          <div className="row">
            <button className="btn text" onClick={drop}>Cancel</button>
            <span className="grow" />
            <button className="btn filled" disabled={sampled == null || sampling}
              onClick={() => { const t = sampled!; drop(); update((x) => ({ ...x, skinTone: t, onboardingComplete: true })); }}>Use this colour</button>
          </div>
        </div>
      ) : (
        <>
          <span className="label-l">From a photo</span>
          <div className="actions">
            <button className="btn action" onClick={() => camRef.current?.click()}><Icon name="camera" /> Take a selfie</button>
            <button className="btn action" onClick={() => galRef.current?.click()}><Icon name="gallery" /> Choose a photo</button>
          </div>
          <p className="row gap6 top body-s muted"><Icon name="lock" size={16} /> The photo never leaves your device and is only held until you've picked your tone.</p>
        </>
      )}
      <span className="label-l">Or pick the closest shade</span>
      <div className="monk-row" role="group" aria-label="Monk Skin Tone scale">
        {MONK_SCALE.map((t) => (
          <Swatch key={t.argb} argb={t.argb} size={44} label={t.name} selected={tone === t.argb}
            onClick={() => { setFine(null); update((x) => ({ ...x, skinTone: t.argb, onboardingComplete: true })); }} />
        ))}
      </div>
      <p className="body-s muted">Monk Skin Tone scale, lightest to deepest.</p>
    </Section>
  );
}

function SelfieSampler({ url, w, h, onSample }: { url: string; w: number; h: number; onSample: (r: { left: number; top: number; right: number; bottom: number }) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [c, setC] = useState({ x: 0.5, y: 0.45 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const dragging = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = fitImage(w, h, size.w, size.h);
  const radius = Math.min(fit.width, fit.height) * 0.07;
  const bx = fit.left + c.x * fit.width;
  const by = fit.top + c.y * fit.height;
  const sampleAt = (p: { x: number; y: number }) => {
    const r = circleToNormRect(fit, fit.left + p.x * fit.width, fit.top + p.y * fit.height, radius);
    if (r) onSample(r);
  };
  const move = (e: React.PointerEvent) => {
    const rect = box.current!.getBoundingClientRect();
    const p = {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left - fit.left) / fit.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top - fit.top) / fit.height)),
    };
    setC(p);
    return p;
  };
  const key = (e: React.KeyboardEvent) => {
    const d = 0.02;
    const map: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    if (map[e.key]) {
      e.preventDefault();
      const p = { x: Math.min(1, Math.max(0, c.x + map[e.key][0])), y: Math.min(1, Math.max(0, c.y + map[e.key][1])) };
      setC(p);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      sampleAt(c);
    }
  };
  return (
    <div className="col gap8">
      <div
        ref={box}
        className="sampler"
        tabIndex={0}
        role="application"
        aria-label="Your photo with a sampling circle. Drag the circle onto your cheek or forehead. Arrow keys move it, Enter samples."
        onPointerDown={(e) => { dragging.current = true; (e.target as Element).setPointerCapture?.(e.pointerId); move(e); }}
        onPointerMove={(e) => dragging.current && move(e)}
        onPointerUp={(e) => { if (dragging.current) { dragging.current = false; sampleAt(move(e)); } }}
        onKeyDown={key}
      >
        <img src={url} alt="" draggable={false} />
        {size.w > 0 && <span className="sample-ring" style={{ left: bx - radius, top: by - radius, width: radius * 2, height: radius * 2 }} />}
      </div>
      <p className="body-s muted">Drag the circle onto your cheek or forehead, away from shadows and shine.</p>
      <button className="btn outlined" onClick={() => sampleAt(c)}>Sample this spot</button>
    </div>
  );
}

function ColorList({ title, colors, empty, onAdd, onRemove }: { title: string; colors: number[]; empty: string; onAdd: () => void; onRemove: (c: number) => void }) {
  return (
    <Section title={title}>
      {colors.length === 0 ? (
        <p className="body-m muted">{empty}</p>
      ) : (
        <div className="row wrap gap8">
          {colors.map((c) => (
            <button key={c} className="chip input" onClick={() => onRemove(c)} aria-label={`Remove ${colourName(c)}`}>
              <Swatch argb={c} size={18} /> <span>{colourName(c)}</span> <Icon name="close" size={16} />
            </button>
          ))}
        </div>
      )}
      <button className="btn outlined self-start" onClick={onAdd}><Icon name="plus" size={18} /> {colors.length === 0 ? 'Add colours' : 'Edit colours'}</button>
    </Section>
  );
}

function ColorGridSheet({ kind, selected, other, onToggle, onClose }: { kind: 'FAV' | 'AVOID'; selected: number[]; other: number[]; onToggle: (c: number) => void; onClose: () => void }) {
  const [custom, setCustom] = useState(false);
  const [hsl, setHsl] = useState({ h: 210, s: 0.5, l: 0.45 });
  const argb = hslToArgb(hsl.h, hsl.s, hsl.l);
  return (
    <Sheet title={kind === 'FAV' ? 'Favourite colours' : 'Colours to avoid'} onClose={onClose}>
      <p className="body-m muted">{kind === 'FAV' ? 'Tap the colours you love to wear. Tap again to remove.' : 'Tap colours you never want suggested.'}</p>
      <ul className="colour-grid">
        {WEARABLE.map((c) => {
          const sel = selected.includes(c.argb);
          const inOther = other.includes(c.argb);
          return (
            <li key={c.argb}>
              <Swatch argb={c.argb} size={44} label={`${c.name}${inOther ? (kind === 'FAV' ? ', in colours to avoid' : ', in favourites') : ''}`} selected={sel} onClick={() => onToggle(c.argb)} />
              <span className={'label-s' + (inOther ? ' muted' : '')}>{c.name}</span>
            </li>
          );
        })}
      </ul>
      {other.length > 0 && <p className="body-s muted">{kind === 'FAV' ? 'Picking a colour you avoid moves it to favourites.' : 'Picking a favourite moves it here.'}</p>}
      {custom ? (
        <div className="col gap8 card high">
          <div className="row center-v gap12">
            <Swatch argb={argb} size={48} label={colourName(argb)} />
            <span className="title-m">{colourName(argb)}</span>
          </div>
          <label className="col"><span className="label-l">Hue</span>
            <input type="range" min={0} max={359} value={hsl.h} onChange={(e) => setHsl({ ...hsl, h: Number(e.target.value) })} aria-label="Hue" /></label>
          <label className="col"><span className="label-l">Saturation</span>
            <input type="range" min={0} max={1} step={0.01} value={hsl.s} onChange={(e) => setHsl({ ...hsl, s: Number(e.target.value) })} aria-label="Saturation" /></label>
          <label className="col"><span className="label-l">Lightness</span>
            <input type="range" min={0.03} max={0.97} step={0.01} value={hsl.l} onChange={(e) => setHsl({ ...hsl, l: Number(e.target.value) })} aria-label="Lightness" /></label>
          <div className="row end gap8">
            <button className="btn text" onClick={() => setCustom(false)}>Cancel</button>
            <button className="btn text" onClick={() => { if (!selected.includes(argb)) onToggle(argb); setCustom(false); }}>Add</button>
          </div>
        </div>
      ) : (
        <div className="row gap8">
          <button className="btn outlined" onClick={() => setCustom(true)}>Custom colour…</button>
          <span className="grow" />
          <button className="btn filled" onClick={onClose}>Done</button>
        </div>
      )}
    </Sheet>
  );
}

function PicturesCard({ data }: { data: AppData }) {
  const job = useClearing();
  const open = data.owned.filter((i) => !hasCutout(i.imageId));
  const run = async () => {
    setByItself(true);
    const { made, of, failed } = await clearBackgrounds(open);
    if (failed) toast(noRoom() ? DEVICE_FULL : made ? `Stopped after ${made}. The others keep their photo.` : CUT_FAILED);
    else toast(made === of ? 'Done. Check them in your wardrobe.' : `${made} of ${of} done. The others keep their photo.`);
  };
  const undo = async () => {
    setByItself(false);
    keepPhotos(data.owned.map((i) => i.imageId));
    for (const i of data.owned) if (hasCutout(i.imageId)) await changeCutout(i.imageId, null);
  };
  return (
    <Section title="Pictures" subtitle="Show your clothes without the background. It happens on this device, for this device only, and your photos are kept.">
      {job ? (
        <div className="row center-v gap12">
          <span className="spinner small" aria-hidden="true" />
          <span className="body-m grow" role="status">{job.done} of {job.of}</span>
          <button className="btn text" onClick={stopClearing}>Stop</button>
        </div>
      ) : (
        <div className="row wrap gap8">
          {open.length > 0 && <button className="btn outlined" onClick={run}><Icon name="sparkle" size={18} /> Remove {open.length === 1 ? '1 background' : `${open.length} backgrounds`}</button>}
          {open.length < data.owned.length && <button className="btn text" onClick={() => void undo()}>Show all photos again</button>}
        </div>
      )}
      <p className="body-s muted">The first time, about 8 MB are downloaded. Clothes laid flat on a plain background work best.</p>
      {accountsConfigured && <ShopPictures items={data.owned} />}
    </Section>
  );
}

function ShopPictures({ items }: { items: ClothingItem[] }) {
  const acct = useAccount();
  const drawing = useDrawing();
  const on = shopOn();
  const older = acct.user && canCutOut() ? olderOnes(items) : [];
  return (
    <div className="col gap8 shop-pictures">
      <label className="switch-row">
        <span className="col grow">
          <span className="title-s">Shop-style pictures</span>
          <span className="body-s muted">An AI redraws each piece you add as in an online shop, by itself once you are signed in. Only the piece is sent to Cloudflare, without the room around it. Where that can't be separated, the app asks first. Small details can come out wrong. Your own photo is kept.</span>
        </span>
        <input type="checkbox" role="switch" checked={on} disabled={!acct.user && !on} onChange={(e) => setShopOn(e.target.checked)} />
      </label>
      {!acct.user && <button className="btn text self-start" onClick={() => go('account')}>Sign in to use this</button>}
      {on && acct.user && (drawing.left > 0
        ? <p className="row center-v gap12 body-m" role="status"><span className="spinner small" aria-hidden="true" /> Drawing, {drawing.left} to go</p>
        : drawing.stopped && <p className="body-s muted" role="status">{drawing.stopped === 'today' ? 'That was all for today. The others follow tomorrow.' : drawing.stopped === 'full' ? DEVICE_FULL : "Couldn't reach the service. The app tries again by itself."}</p>)}
      {older.length > 0 && <button className="btn outlined self-start" onClick={() => void drawOlder(older)}><Icon name="sparkle" size={18} /> {older.length === 1 ? 'Also for the piece you had before' : `Also for the ${older.length} pieces you had before`}</button>}
    </div>
  );
}

function DataCard({ count }: { count: number }) {
  const acct = useAccount();
  const [persist, setPersist] = useState<string | null>(null);
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const [pending, setPending] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useUnsavedWork(busy != null);
  useEffect(() => {
    requestPersistence().then(setPersist);
  }, []);
  const doExport = async () => {
    setBusy('export');
    try {
      toast(await saveBackupFile(await allArrived()));
    } catch {
      toast("Couldn't export the backup.");
    } finally {
      setBusy(null);
    }
  };
  const doImport = async (f: File) => {
    setPending(null);
    setBusy('import');
    toast(await restoreBackup(f));
    setBusy(null);
  };
  return (
    <Section title="Your data" subtitle={acct.user ? `Stored in ${here()} and synced to your account.` : inApp() ? 'Everything is stored only in this app on this phone. Uninstalling the app deletes it.' : 'Everything is stored only in this browser on this device. Clearing site data or uninstalling the browser deletes it.'}>
      <button className="btn tonal start" onClick={() => go('account')} data-testid="open-account">
        <Icon name={acct.user ? 'cloud' : 'account'} size={18} /> {acct.user ? `Account and sync: ${acct.user.email ?? 'signed in'}` : accountsConfigured ? 'Sign in to sync across devices' : 'Account and sync'}
      </button>
      <p className="body-s muted" data-testid="persist-state">
        {inApp() ? 'Export a backup now and then. It goes to your downloads.' : persist === 'persisted' ? 'The browser has agreed to keep this data.' : persist === 'best-effort' ? 'The browser may clear this data if space runs low. Export a backup now and then.' : 'Export a backup now and then; browser storage can be cleared.'}
      </p>
      <div className="row wrap gap8">
        <button className="btn outlined" onClick={doExport} disabled={busy != null}><Icon name="download" size={18} /> {busy === 'export' ? 'Exporting…' : 'Export backup'}</button>
        <button className="btn outlined" onClick={() => fileRef.current?.click()} disabled={busy != null}><Icon name="upload" size={18} /> {busy === 'import' ? 'Importing…' : 'Import backup'}</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden data-testid="import-input"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) (count > 0 ? setPending(f) : doImport(f)); }} />
      </div>
      {pending && (
        <Confirm title="Replace your wardrobe?" message={`Importing replaces the ${count} item${count === 1 ? '' : 's'}, saved outfits, wear log and profile in ${here()}${acct.user ? ' and in your account' : ''} with the backup.`}
          confirmLabel="Replace" onConfirm={() => doImport(pending)} onCancel={() => setPending(null)} />
      )}
      {inApp() && <p className="body-s muted">App version {appVersion()}</p>}
    </Section>
  );
}
