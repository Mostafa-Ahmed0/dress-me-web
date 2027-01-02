import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { nameOf } from '../engine/analyzer';
import {
  SLOTS, SLOT_NAME, slotOrdinal, displayName, gapTitle, itemSlot, outfitKey,
  type ClothingItem, type GapSuggestion, type ItemColor, type Outfit, type SavedOutfit, type ScoreReason, type Slot,
} from '../engine/model';
import { components, cssColor, isUnscored, matchesSearch, missingText, orderedItems, palette, pieceCount, plainReasons, priorityLabel, scoreLabel, scoreTier, titleOf } from './format';
import { go, hasCutout, toast, usePictureUrl } from './store';
import { FILLED, LINES } from './icons';
import { layOut, outfitName } from './lay';
import { shareOutfit } from './collage';
import { pickPiece } from './pick';
import { calm } from './motion';
import { isJustWorn } from './wear';
import { install, useInstall } from './keep';

export function Icon({ name, size = 24, className }: { name: string; size?: number; className?: string }) {
  const line = LINES[name];
  return (
    <svg className={'icon ' + (className ?? '')} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={line ?? FILLED[name] ?? ''} fill={line ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth={size < 20 ? 2 : 1.7} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ---------------------------------------------------------------- layout

/** A tab has a large title that scrolls away; a screen below it a bar that stays. [clear]: only its round buttons show. */
export function TopBar({ title, onBack, actions, clear }: { title: string; onBack?: () => void; actions?: ReactNode; clear?: boolean }) {
  return (
    <header className={'topbar' + (onBack ? ' sub' : '') + (clear ? ' clear' : '')}>
      {onBack && (
        <button className="icon-btn" onClick={onBack} aria-label="Back">
          <Icon name="back" />
        </button>
      )}
      <div className="topbar-title">
        {!clear && <h1>{title}</h1>}
      </div>
      <div className="topbar-actions">{actions}</div>
    </header>
  );
}

export function Loading({ text }: { text: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

/** The shape of what is coming, while it is worked out. */
export function Skeleton({ text, hero }: { text: string; hero?: boolean }) {
  return (
    <div className="card skeleton" role="status">
      <span className="hidden-text">{text}</span>
      <span className={'bone ' + (hero ? 'bone-look' : 'bone-row')} />
      <span className="bone bone-line" />
      <span className="bone bone-button" />
    </div>
  );
}

export function EmptyState({ icon, title, message, actionLabel, onAction, secondaryLabel, onSecondary }: {
  icon: string; title: string; message?: string; actionLabel?: string; onAction?: () => void; secondaryLabel?: string; onSecondary?: () => void;
}) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={40} /></div>
      <h2>{title}</h2>
      {message && <p className="muted">{message}</p>}
      <div className="row wrap center gap8">
        {actionLabel && onAction && <button className="btn filled" onClick={onAction}>{actionLabel}</button>}
        {secondaryLabel && onSecondary && <button className="btn text" onClick={onSecondary}>{secondaryLabel}</button>}
      </div>
    </div>
  );
}

export function InfoCard({ icon, title, message, actionLabel, onAction, secondaryLabel, onSecondary }: {
  icon: string; title: string; message: string; actionLabel?: string; onAction?: () => void; secondaryLabel?: string; onSecondary?: () => void;
}) {
  return (
    <section className="card info-card" aria-label={title}>
      <div className="row gap8 center-v">
        <Icon name={icon} className="muted" />
        <h2 className="title-m">{title}</h2>
      </div>
      <p className="muted body-m">{message}</p>
      {(actionLabel || secondaryLabel) && (
        <div className="row wrap gap8">
          {actionLabel && onAction && <button className="btn tonal" onClick={onAction}>{actionLabel}</button>}
          {secondaryLabel && onSecondary && <button className="btn text" onClick={onSecondary}>{secondaryLabel}</button>}
        </div>
      )}
    </section>
  );
}

/** Offers to put the app on the home screen, where the browser allows it. */
export function InstallCard({ hasClothes }: { hasClothes: boolean }) {
  const how = useInstall();
  if (!how) return null;
  return (
    <section className="card" aria-label="Install the app">
      <div>
        <h2 className="title-m">Put it on your home screen</h2>
        <p className="body-m muted">
          {how === 'button' ? 'Opens like any other app, full screen, and works offline.'
            : `Tap Share, then “Add to Home Screen”. The installed app keeps its own wardrobe, so ${hasClothes ? 'save a backup first and import it there, or sign in to sync.' : 'do this before you add clothes.'}`}
        </p>
      </div>
      {how === 'button' && <button className="btn tonal self-start" onClick={() => void install()}><Icon name="download" size={18} /> Install</button>}
    </section>
  );
}

export function Swatch({ argb, size = 32, label, selected, onClick }: { argb: number; size?: number; label?: string; selected?: boolean; onClick?: () => void }) {
  const style = { width: size, height: size, background: cssColor(argb) };
  if (onClick) {
    return (
      <button type="button" className={'swatch' + (selected ? ' selected' : '')} style={style} onClick={onClick} aria-label={label} aria-pressed={selected}>
        {selected && <Icon name="check" size={Math.min(20, size * 0.5)} className="swatch-check" />}
      </button>
    );
  }
  return <span className={'swatch' + (selected ? ' selected' : '')} style={style} role={label ? 'img' : undefined} aria-label={label} />;
}

export function ColorBar({ colors, height = 10, label }: { colors: ItemColor[]; height?: number; label?: string }) {
  const total = colors.reduce((a, c) => a + c.proportion, 0) || 1;
  return (
    <div className="colorbar" style={{ height }} role="img" aria-label={label ?? 'Colour proportions'}>
      {colors.map((c, i) => (
        <span key={i} style={{ flexGrow: c.proportion / total, background: cssColor(c.argb) }} />
      ))}
    </div>
  );
}

export function Photo({ imageId, alt, className, fit = 'cover' }: { imageId: string; alt: string; className?: string; fit?: 'cover' | 'contain' }) {
  const box = useRef<HTMLDivElement>(null);
  const { url, cutout } = usePictureUrl(imageId, box);
  const fresh = useRef(url == null); // appears softly, unless it was there from the start
  return (
    <div ref={box} className={'photo ' + (cutout ? 'cutout ' : '') + (className ?? '')}>
      {url ? <img src={url} alt={alt} className={fresh.current ? 'fresh' : undefined} style={{ objectFit: cutout ? 'contain' : fit }} draggable={false} /> : <span className="photo-ph" {...(alt ? { role: 'img', 'aria-label': alt } : {})} />}
    </div>
  );
}

/** [picked]: it is there to be selected, and is or is not. */
export function ItemThumb({ item, onClick, style, picked }: { item: ClothingItem; onClick?: () => void; style?: CSSProperties; picked?: boolean }) {
  const sign = item.stored ? 'Put away' : item.away ? 'In the wash' : null;
  return (
    <button data-item={item.id} style={style} className={'thumb' + (sign ? ' away' : '') + (picked ? ' on' : '')} aria-pressed={picked} onClick={onClick ?? (() => go(`item/${item.id}`))} aria-label={`${displayName(item)}, ${item.colors.length ? nameOf(item.colors[0].argb) + ', ' : ''}${sign ? `${sign.toLowerCase()}, ` : ''}${SLOT_NAME[itemSlot(item)]}${item.favorite ? ', favourite' : ''}.${picked == null ? ' Opens the item.' : ''}`}>
      <Photo imageId={item.imageId} alt="" className="thumb-photo" />
      {item.favorite && !picked && <Icon name="heart" size={18} className="thumb-fav" />}
      {picked && <span className="pick-check"><Icon name="check" size={16} /></span>}
      {sign && <span className="thumb-away label-s"><Icon name={item.stored ? 'box' : 'refresh'} size={14} /><span>{sign}</span></span>}
    </button>
  );
}

// ---------------------------------------------------------------- menus

/** For an open menu: a tap outside [ref] or the Escape key closes it, and Escape gives the focus back. */
export function useDismiss<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !ref.current?.contains(e.target as Node) && close.current();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close.current();
      ref.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return ref;
}

/** From this many clothes on, the picker can be narrowed down. */
const NARROW_FROM = 13;

/** All clothes as a grid to pick from, tops first. Picked pieces stay picked while they are filtered out. */
export function PickGrid({ items, picked, onPick }: { items: ClothingItem[]; picked: number[]; onPick: (i: ClothingItem) => void }) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [query, setQuery] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const parts = useRef<HTMLDivElement>(null);
  // Another part starts at its first piece, however far down the list one was.
  useLayoutEffect(() => {
    if (parts.current && list.current && list.current.getBoundingClientRect().top < parts.current.getBoundingClientRect().bottom) list.current.scrollIntoView();
  }, [slot]);
  const present = SLOTS.filter((s) => items.some((i) => itemSlot(i) === s));
  const sorted = items.filter((i) => (slot == null || itemSlot(i) === slot) && matchesSearch(i, query.trim()))
    .sort((a, b) => slotOrdinal(itemSlot(a)) - slotOrdinal(itemSlot(b)) || b.createdAt - a.createdAt);
  return (
    <div className="col gap12">
      {items.length >= NARROW_FROM && (
        <>
          <label className="input-wrap search">
            <Icon name="search" size={20} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your clothes" aria-label="Search your clothes" enterKeyHint="search" autoComplete="off" />
          </label>
          <div ref={parts} className="chips-row scroll-x pick-parts" role="group" aria-label="Show">
            <Chip selected={slot == null} onClick={() => setSlot(null)}>All</Chip>
            {present.map((s) => <Chip key={s} selected={slot === s} onClick={() => setSlot(slot === s ? null : s)}>{SLOT_NAME[s]}</Chip>)}
          </div>
        </>
      )}
      {sorted.length === 0 && <EmptyState icon="search" title="Nothing matches" actionLabel="Show everything" onAction={() => (setSlot(null), setQuery(''))} />}
      <ul ref={list} className="pick-grid">
        {sorted.map((i) => {
          const on = picked.includes(i.id);
          return (
            <li key={i.id}>
              <button className={'pick-item' + (on ? ' on' : '')} aria-pressed={on} aria-label={[titleOf(i), i.name?.trim() && i.colors.length && nameOf(i.colors[0].argb)].filter(Boolean).join(', ')} onClick={() => onPick(i)}>
                <Photo imageId={i.imageId} alt="" />
                <span className="label-s">{titleOf(i)}</span>
                {on && <span className="pick-check"><Icon name="check" size={16} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Asks for the pieces of an outfit: one by one, or a saved outfit at once. At [least] so many; [action] is the button's text for so many. */
/** [given]: picked already. [least]: from two pieces on it is an outfit to put together, with one piece of each kind; otherwise anything goes. */
export function PickOutfit({ items, saved, title, least = 1, given = [], action, onClose, onPick }: {
  given?: number[]; items: ClothingItem[]; saved: SavedOutfit[]; title: string; least?: number; action: (n: number) => string; onClose: () => void; onPick: (ids: number[]) => void;
}) {
  const [picked, setPicked] = useState<number[]>(given);
  const known = new Map(items.map((i) => [i.id, i]));
  const ready = saved.map((s) => s.itemIds).filter((ids) => ids.length >= least && ids.every((id) => known.has(id)));
  return (
    <Sheet title={title} onClose={onClose}>
      {ready.length > 0 && (
        <div className="col gap8">
          <h3 className="title-s">Saved outfits</h3>
          <div className="row gap8 scroll-x">
            {ready.map((ids, i) => (
              <button key={i} className="pick-outfit" onClick={() => setPicked(ids)} aria-label={`Pick ${ids.map((id) => titleOf(known.get(id)!)).join(', ')}`}>
                {ids.map((id) => <Photo key={id} imageId={known.get(id)!.imageId} alt="" className="mini-thumb" />)}
              </button>
            ))}
          </div>
        </div>
      )}
      <h3 className="title-s">Your clothes</h3>
      <PickGrid items={items} picked={picked} onPick={(i) => setPicked(least > 1 ? pickPiece(picked, i, items) : picked.includes(i.id) ? picked.filter((x) => x !== i.id) : [...picked, i.id])} />
      <div className="sheet-actions">
        <button className="btn filled wide" disabled={picked.length < least} onClick={() => onPick(picked)}>{action(picked.length)}</button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- dialogs / sheets

/** A sheet that closes leaves a picture of itself behind, which slides out of view. */
function slideAway(d: HTMLElement) {
  if (calm() || !d.animate) return;
  const from = d.style.transform || 'none';
  const ghost = d.cloneNode(true) as HTMLElement;
  const picture = document.createElement('div');
  picture.className = ghost.className + ' leaving';
  picture.style.width = `${d.offsetWidth}px`;
  picture.append(...ghost.childNodes);
  picture.querySelectorAll('[id], [data-testid]').forEach((e) => (e.removeAttribute('id'), e.removeAttribute('data-testid')));
  picture.setAttribute('aria-hidden', 'true');
  picture.inert = true;
  document.body.append(picture);
  picture.scrollTop = d.scrollTop;
  picture.animate([{ transform: from }, { transform: 'translateY(100%)' }], { duration: 220, easing: 'cubic-bezier(.4, 0, 1, 1)' }).finished.finally(() => picture.remove());
}

export function Sheet({ title, onClose, children, labelledBy }: { title: string; onClose: () => void; children: ReactNode; labelledBy?: string }) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d?.addEventListener('cancel', onCancel);
    return () => d?.removeEventListener('cancel', onCancel);
  }, [onClose]);
  useLayoutEffect(() => {
    const d = ref.current!;
    return () => slideAway(d);
  }, []);
  const drag = useRef<{ y: number; at: number } | null>(null);
  const pull = (y: number) => { ref.current!.style.transform = y > 0 ? `translateY(${y}px)` : ''; };
  const release = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const by = e.clientY - d.y;
    const fast = by > 24 && by / (e.timeStamp - d.at) > 0.6;
    if (e.type === 'pointerup' && (by > 120 || fast)) onClose();
    else pull(0);
  };
  return (
    <dialog ref={ref} className="sheet" aria-labelledby={labelledBy ?? id} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="sheet-body">
        <div className="row center-v sheet-top" onPointerDown={(e) => {
          if ((e.target as Element).closest('button')) return;
          drag.current = { y: e.clientY, at: e.timeStamp };
          e.currentTarget.setPointerCapture(e.pointerId);
        }} onPointerMove={(e) => drag.current && pull(e.clientY - drag.current.y)} onPointerUp={release} onPointerCancel={release}>
          <h2 id={id} className="title-l grow">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** [instead]: a gentler way that fits many who get here. */
export function Confirm({ title, message, confirmLabel, cancelLabel = 'Cancel', instead, onConfirm, onCancel }: {
  title: string; message?: string; confirmLabel: string; cancelLabel?: string; instead?: { label: string; run: () => void }; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="alert" role="alertdialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <h2 className="title-l">{title}</h2>
      {message && <p className="body-m muted">{message}</p>}
      <div className="row end wrap gap8">
        <button className="btn text" onClick={onCancel}>{cancelLabel}</button>
        {instead && <button className="btn text" onClick={instead.run}>{instead.label}</button>}
        <button className="btn text danger" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </dialog>
  );
}

export function Chip({ selected, onClick, children, icon }: { selected?: boolean; onClick: () => void; children: ReactNode; icon?: string }) {
  return (
    <button type="button" className={'chip' + (selected ? ' selected' : '')} aria-pressed={!!selected} onClick={onClick}>
      {icon && <Icon name={icon} size={16} />}
      <span>{children}</span>
    </button>
  );
}

/** Filters in a row that scrolls. The one chosen is moved into view, or a list could look short without a reason. */
export function FilterRow({ label, chosen, children }: { label: string; chosen: unknown; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current!;
    const chip = [...el.querySelectorAll<HTMLElement>('.chip.selected')].at(-1);
    if (!chip) return;
    const [r, c] = [el.getBoundingClientRect(), chip.getBoundingClientRect()];
    const edge = 20; // as at the sides of the page
    if (c.left < r.left + edge) el.scrollLeft += c.left - r.left - edge;
    else if (c.right > r.right - edge) el.scrollLeft += c.right - r.right + edge;
  }, [chosen]);
  return <div ref={row} className="tabs-row scroll-x" role="group" aria-label={label}>{children}</div>;
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: [T, string][]; value: T | null; onChange: (v: T) => void; label: string }) {
  // As in any radio group: Tab reaches one option, the arrow keys move between them.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')];
    const next = (radios.indexOf(document.activeElement as HTMLElement) + step + radios.length) % radios.length;
    radios[next].focus();
    if (options[next][0] !== value) onChange(options[next][0]);
  };
  const tabStop = options.some(([v]) => v === value) ? value : options[0][0];
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} tabIndex={v === tabStop ? 0 : -1} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- outfits

export function ScoreBadge({ total }: { total: number }) {
  return (
    <span className={'score-badge tier-' + scoreTier(total).toLowerCase()} role="img" aria-label={`Score ${total} out of 100, ${scoreLabel(total)}`}>{total}</span>
  );
}

/** Tiles that lead somewhere, for the Plan and Ideas tabs. */
export function Tile({ icon, title, text, onClick, accent }: { icon: string; title: string; text: string; onClick: () => void; accent?: boolean }) {
  return (
    <button className={'tile' + (accent ? ' accent' : '')} onClick={onClick}>
      <span className="tile-icon"><Icon name={icon} /></span>
      <span className="title-m">{title}</span>{' '}
      <span className="body-s muted">{text}</span>
    </button>
  );
}

const DOTS = 14;
/** Dots in the outfit's own colours fly out of the button for a moment. */
function Burst({ colors }: { colors: ItemColor[] }) {
  if (!colors.length) return null;
  return (
    <span className="burst" aria-hidden="true">
      {Array.from({ length: DOTS }, (_, i) => <i key={i} style={{ '--i': i, background: cssColor(colors[i % colors.length].argb) } as CSSProperties} />)}
    </span>
  );
}

export function ReasonList({ reasons }: { reasons: ScoreReason[] }) {
  return (
    <ul className="reasons">
      {reasons.map((r, i) => (
        <li key={i} className={'reason ' + r.impact.toLowerCase()} aria-label={`${r.impact === 'POSITIVE' ? 'Plus' : r.impact === 'NEGATIVE' ? 'Minus' : 'Note'}: ${r.text}`}>
          <Icon name={r.impact === 'POSITIVE' ? 'check' : r.impact === 'NEGATIVE' ? 'warning' : 'info'} size={16} />
          <span>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ShareButton({ outfit, small }: { outfit: Outfit; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    try {
      if ((await shareOutfit(outfit)) === 'saved') toast('Picture saved to your downloads.');
    } catch {
      toast("Couldn't make the picture. Please try again.");
    }
    setBusy(false);
  };
  return <button className={'btn ' + (small ? 'text small' : 'action')} disabled={busy} aria-label="Share this outfit as a picture" onClick={() => void share()}><Icon name="share" size={small ? 18 : 24} /> Share</button>;
}

/** The pieces without background lie free, as on a bed; as long as one still is a photo, all are tiles. */
export function Look({ items, plain }: { items: ClothingItem[]; /** Pictures only, nothing to tap. */ plain?: boolean }) {
  const free = items.every((i) => hasCutout(i.imageId));
  const places = free ? layOut(items.map(itemSlot)) : [];
  return (
    <div className={'look ' + (free ? 'free' : 'tiled')} data-n={Math.min(7, items.length)}>
      {items.map((it, k) => {
        const p = places[k];
        const style = p && { left: `${p.x}%`, top: `${p.y}%`, width: `${p.w}%`, height: `${p.h}%`, rotate: `${p.r}deg` };
        return plain ? <span key={it.id} className="look-piece" style={style}><Photo imageId={it.imageId} alt={displayName(it)} /></span> : <ItemThumb key={it.id} item={it} style={style} />;
      })}
    </div>
  );
}

type Rating = { liked: boolean | null; onRate: (liked: boolean | null) => void };
const Thumb = ({ rating, like }: { rating: Rating; like: boolean }) => (
  <button className={'icon-btn thumb-btn' + (rating.liked === like ? ' on' : '')} aria-pressed={rating.liked === like} aria-label={like ? 'Like this outfit' : 'Not for me'}
    onClick={() => rating.onRate(rating.liked === like ? null : like)}><Icon name={like ? 'thumbUp' : 'thumbDown'} /></button>
);

/** What makes the weather or the colours right, in one line. */
const why = (score: Outfit['score']) => (score.reasons.find((r) => /°/.test(r.text)) ?? score.reasons.find((r) => r.impact === 'POSITIVE') ?? score.reasons[0])?.text;

/** One outfit that fills the screen: the clothes, its name, one button. Everything else is a tap on the name away. */
export function OutfitStage({ outfit, title, saved, onToggleSave, wornToday, onToggleWorn, rating }: {
  outfit: Outfit; title: string; saved: boolean; onToggleSave: () => void; wornToday?: boolean; onToggleWorn?: () => void; rating?: Rating;
}) {
  const [open, setOpen] = useState(false);
  const items = orderedItems(outfit);
  const name = outfitName(items);
  const scored = !isUnscored(outfit.score);
  const missing = missingText(outfit);
  const pal = palette(outfit);
  const celebrate = wornToday && isJustWorn(outfitKey(outfit));
  return (
    <article className="outfit-card stage" data-key={outfitKey(outfit)} aria-label={title}>
      <Look items={items} />
      <div className="stage-text">
        <h2><button aria-haspopup="dialog" onClick={() => setOpen(true)}>{name}<span className="hidden-text">, details</span> <Icon name="next" size={16} /></button></h2>
        {missing ? <p className="error-text">{missing}, so not a full outfit yet</p> : <p className="muted">{why(outfit.score)}</p>}
      </div>
      {wornToday != null && onToggleWorn && (
        <div className="wear-row">
          {celebrate && <Burst colors={pal} />}
          {rating && <Thumb rating={rating} like={false} />}
          <button className={'btn wear ' + (wornToday ? 'tonal' : 'filled') + (celebrate ? ' just-worn' : '')} aria-pressed={wornToday} onClick={onToggleWorn}>
            {wornToday && <Icon name="check" size={20} />} {wornToday ? 'Worn today' : 'Wear this'}
          </button>
          {rating && <Thumb rating={rating} like />}
        </div>
      )}
      {open && (
        <Sheet title={name} onClose={() => setOpen(false)}>
          <div className="row center-v gap12">
            {scored && <ScoreBadge total={outfit.score.total} />}
            <p className="grow">{[scored ? scoreLabel(outfit.score.total) : null, pieceCount(outfit)].filter(Boolean).join(', ')}</p>
          </div>
          {pal.length > 0 && <ColorBar colors={pal} height={8} label="Colour palette of the outfit" />}
          <ReasonList reasons={plainReasons(outfit.score.reasons)} />
          {scored && <Breakdown score={outfit.score} />}
          <div className="actions">
            <button className="btn action" onClick={onToggleSave} aria-pressed={saved}><Icon name={saved ? 'bookmark' : 'bookmarkOutline'} /> {saved ? 'Remove from saved outfits' : 'Save outfit'}</button>
            <ShareButton outfit={outfit} />
          </div>
        </Sheet>
      )}
    </article>
  );
}

function Breakdown({ score, id }: { score: Outfit['score']; id?: string }) {
  return (
    <div id={id} className="breakdown">
      {components(score).length === 0 && <p className="body-s muted">No detailed breakdown for this outfit.</p>}
      {components(score).map(([label, v]) => {
        const pct = Math.round(v * 100);
        return (
          <div key={label} aria-label={`${label} ${pct} percent`} role="group">
            <div className="row"><span className="grow">{label}</span><span>{pct}%</span></div>
            <div className="bar"><span style={{ width: `${pct}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export function OutfitCard({ outfit, title, saved, onToggleSave, wornToday, onToggleWorn, rating, footer, maxCollapsed = 3 }: {
  outfit: Outfit; title?: string;
  saved?: boolean; onToggleSave?: () => void;
  /** Wear log: whether exactly this outfit is logged for today, and the toggle. */
  wornToday?: boolean; onToggleWorn?: () => void;
  /** Thumbs: tapping the one that is set takes it back. */
  rating?: Rating;
  footer?: ReactNode; maxCollapsed?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const score = outfit.score;
  const reasons = plainReasons(score.reasons);
  const scored = !isUnscored(score);
  const missing = missingText(outfit);
  const regionId = useId();
  const celebrate = wornToday && isJustWorn(outfitKey(outfit));
  const items = orderedItems(outfit);
  return (
    <article className="card outfit-card" data-key={outfitKey(outfit)} aria-label={title ?? 'Outfit'}>
      <div className="row center-v gap12">
        <div className="grow">
          {title ? <h3 className="title-m">{title}</h3> : <p className="title-m">{outfitName(items)}</p>}
          <p className="body-s muted">{[scored ? scoreLabel(score.total) : null, pieceCount(outfit)].filter(Boolean).join(', ')}</p>
        </div>
        {scored && <ScoreBadge total={score.total} />}
        {saved != null && onToggleSave && (
          <button className="icon-btn" onClick={onToggleSave} aria-pressed={saved} aria-label={saved ? 'Remove from saved outfits' : 'Save outfit'}>
            <Icon name={saved ? 'bookmark' : 'bookmarkOutline'} />
          </button>
        )}
      </div>
      <div className="garments">{items.map((it) => <ItemThumb key={it.id} item={it} />)}</div>
      {missing && (
        <p className="row gap8 center-v error-text label-l">
          <Icon name="warning" size={16} /> {missing}, so not a full outfit yet
        </p>
      )}
      {reasons.length > 0 && <ReasonList reasons={expanded ? reasons : reasons.slice(0, maxCollapsed)} />}
      {((wornToday != null && onToggleWorn) || rating) && (
        <div className="wear-row">
          {celebrate && <Burst colors={palette(outfit)} />}
          {rating && <Thumb rating={rating} like={false} />}
          {wornToday != null && onToggleWorn && (
            <button className={'btn wear ' + (wornToday ? 'tonal' : 'filled') + (celebrate ? ' just-worn' : '')} aria-pressed={wornToday} onClick={onToggleWorn}>
              {wornToday && <Icon name="check" size={20} />} {wornToday ? 'Worn today' : 'Wear this'}
            </button>
          )}
          {rating && <Thumb rating={rating} like />}
        </div>
      )}
      <div className="row center-v">
        {scored && (
          <button className="btn text small" aria-expanded={expanded} aria-controls={regionId} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Hide score details' : 'Why this score'} <Icon name={expanded ? 'up' : 'down'} size={16} />
          </button>
        )}
        <span className="grow" />
        <ShareButton outfit={outfit} small />
      </div>
      {expanded && <Breakdown score={score} id={regionId} />}
      {footer && <div className="card-footer">{footer}</div>}
    </article>
  );
}

export function PriorityLabel({ priority }: { priority: GapSuggestion['priority'] }) {
  return <span className={'priority p-' + priority.toLowerCase()}>{priorityLabel(priority)}</span>;
}

export function GapSummary({ gap, swatch = 44, ranked = true }: { gap: GapSuggestion; swatch?: number; ranked?: boolean }) {
  return (
    <div className="row gap12 top">
      <Swatch argb={gap.color.argb} size={swatch} label={`Suggested colour: ${gap.color.name}`} />
      <div className="grow col gap4">
        <h3 className="title-m">{gapTitle(gap)}</h3>
        {ranked && <PriorityLabel priority={gap.priority} />}
        <p className="body-m">{gap.reason}</p>
      </div>
    </div>
  );
}

/** [worth]: what it would add, once that is counted. [ranked]: there are more and less urgent ones, so it says which it is. */
export function GapCard({ gap, worth, ranked }: { gap: GapSuggestion; worth?: string; ranked: boolean }) {
  const o = gap.completesOutfit;
  return (
    <section className="card gap-card">
      <GapSummary gap={gap} ranked={ranked} />
      {itemSlot({ category: gap.category } as ClothingItem) !== 'ACCESSORY' && (
        <button className="btn text small start" onClick={() => go(`whatif/${gap.category}/${cssColor(gap.color.argb).slice(1)}`)}>{worth ?? 'How many outfits would it add?'}<Icon name="next" size={18} /></button>
      )}
      {o && o.items.length > 0 && (
        <>
          <p className="label-l muted">Completes this outfit</p>
          <div className="row gap6 center-v scroll-x">
            {orderedItems(o).map((it) => (
              <div className="mini" key={it.id}><ItemThumb item={it} /></div>
            ))}
            <Icon name="plus" className="muted" />
            <span className="mini mini-gap" role="img" aria-label={`Plus the suggested ${gapTitle(gap)}`}>
              <Swatch argb={gap.color.argb} size={28} />
            </span>
          </div>
        </>
      )}
    </section>
  );
}
