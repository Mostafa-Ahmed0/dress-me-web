import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { nameOf } from '../engine/analyzer';
import {
  SLOTS, SLOT_NAME, slotOrdinal, displayName, gapTitle, itemSlot, outfitKey,
  type ClothingItem, type GapSuggestion, type ItemColor, type Outfit, type ScoreReason, type Slot,
} from '../engine/model';
import { components, cssColor, isUnscored, matchesSearch, missingText, orderedItems, palette, pieceCount, priorityLabel, scoreLabel, scoreTier } from './format';
import { go, toast, usePictureUrl } from './store';
import { shareOutfit } from './collage';
import { calm } from './motion';
import { isJustWorn } from './wear';
import { install, useInstall } from './keep';

// ---------------------------------------------------------------- icons (inline, no icon font)

const P: Record<string, string> = {
  wardrobe: 'M12 3a2.5 2.5 0 0 0-1 4.8V9L3.6 14.3A1.8 1.8 0 0 0 4.6 17.6h14.8a1.8 1.8 0 0 0 1-3.3L13 9V8a1 1 0 0 0-1-1 .9.9 0 1 1 .9-.9h2A2.9 2.9 0 0 0 12 3Zm0 7.6 6.6 5H5.4Z',
  today: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0-5 1 3h-2Zm0 20-1-3h2ZM2 12l3-1v2Zm20 0-3 1v-2ZM4.9 4.9l2.8 1.4-1.4 1.4Zm14.2 14.2-2.8-1.4 1.4-1.4ZM4.9 19.1l1.4-2.8 1.4 1.4Zm14.2-14.2-1.4 2.8-1.4-1.4Z',
  suggestions: 'M12 2l2.4 6.6L21 9l-5.2 4.2L17.6 20 12 16.3 6.4 20l1.8-6.8L3 9l6.6-.4Z',
  profile: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20Z',
  camera: 'M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3Zm3 5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  gallery: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 13h16l-5-6.5-3.8 5-2.7-3.2Z',
  plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7Z',
  heart: 'M12 21 10.6 19.7C5.4 15 2 12 2 8.3 2 5.3 4.4 3 7.4 3c1.7 0 3.4.8 4.6 2.1A6.2 6.2 0 0 1 16.6 3C19.6 3 22 5.3 22 8.3c0 3.7-3.4 6.7-8.6 11.4Z',
  heartOutline: 'M16.6 3c-1.7 0-3.4.8-4.6 2.1A6.2 6.2 0 0 0 7.4 3C4.4 3 2 5.3 2 8.3c0 3.7 3.4 6.7 8.6 11.4L12 21l1.4-1.3C18.6 15 22 12 22 8.3 22 5.3 19.6 3 16.6 3Zm-4.5 15.2h-.2C7.1 13.9 4 11.1 4 8.3 4 6.3 5.5 5 7.4 5c1.5 0 3 1 3.6 2.4h2C13.6 6 15.1 5 16.6 5 18.5 5 20 6.3 20 8.3c0 2.8-3.1 5.6-7.9 9.9Z',
  edit: 'M3 17.2V21h3.8L17.8 10l-3.8-3.8ZM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8Z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6ZM19 4h-3.5l-1-1h-5l-1 1H5v2h14Z',
  sparkle: 'M12 2 13.8 8.2 20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8ZM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9Z',
  share: 'M12 2 7 7l1.4 1.4L11 5.8V15h2V5.8l2.6 2.6L17 7Zm-7 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9h-2v9H7v-9Z',
  bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z',
  bookmarkOutline: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Zm1 2v12.6l5-2.9 5 2.9V5Z',
  next: 'M9 5.400 7.600 6.800 12.800 12l-5.200 5.200L9 18.600 15.600 12Z',
  up: 'M7.4 15.4 12 10.8l4.6 4.6L18 14l-6-6-6 6Z',
  down: 'M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6Z',
  thumbUp: 'M2 21h4V9H2Zm20-11a2 2 0 0 0-2-2h-6.3l1-4.6v-.3c0-.4-.2-.8-.4-1.1L13.2 1 6.6 7.6C6.2 8 6 8.5 6 9v10a2 2 0 0 0 2 2h9c.8 0 1.5-.5 1.8-1.2l3-7.1c.1-.2.2-.5.2-.7Z',
  thumbDown: 'M22 3h-4v12h4ZM2 14a2 2 0 0 0 2 2h6.3l-1 4.6v.3c0 .4.2.8.4 1.1l1.1 1 6.6-6.6c.4-.4.6-.9.6-1.4V5a2 2 0 0 0-2-2H7c-.8 0-1.5.5-1.8 1.2l-3 7.1c-.1.2-.2.5-.2.7Z',
  info: 'M11 7h2v2h-2Zm0 4h2v6h-2Zm1-9a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z',
  warning: 'M1 21h22L12 2Zm12-3h-2v-2h2Zm0-4h-2v-4h2Z',
  place: 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z',
  search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  refresh: 'M17.7 6.3A8 8 0 1 0 19.7 14h-2.1A6 6 0 1 1 12 6c1.7 0 3.1.7 4.2 1.8L13 11h7V4Z',
  thermo: 'M15 13V5a3 3 0 0 0-6 0v8a5 5 0 1 0 6 0Zm-3-9a1 1 0 0 1 1 1v3h-2V5a1 1 0 0 1 1-1Z',
  location: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8.9 3A9 9 0 0 0 13 3.1V1h-2v2.1A9 9 0 0 0 3.1 11H1v2h2.1a9 9 0 0 0 7.9 7.9V23h2v-2.1a9 9 0 0 0 7.9-7.9H23v-2ZM12 19a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
  close: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12Z',
  sort: 'M3 18h6v-2H3Zm0-12v2h18V6Zm0 7h12v-2H3Z',
  check: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4Z',
  palette: 'M12 3a9 9 0 0 0 0 18c.8 0 1.5-.7 1.5-1.5 0-.4-.2-.7-.4-1a1.5 1.5 0 0 1 1.1-2.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8Zm-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z',
  picker: 'M20.7 5.6 18.4 3.3a1 1 0 0 0-1.4 0l-3.1 3.1-1.9-1.9-1.4 1.4 1.4 1.4L3 16.3V21h4.7l9-9 1.4 1.4 1.4-1.4-1.9-1.9 3.1-3.1a1 1 0 0 0 0-1.4ZM6.9 19H5v-1.9l8.1-8.1 1.9 1.9Z',
  cloudOff: 'M19.4 10A7.5 7.5 0 0 0 12 4c-1.5 0-2.9.4-4 1.2l1.5 1.5A5.5 5.5 0 0 1 17.5 11v.5H19a3 3 0 0 1 1.1 5.8l1.5 1.5A5 5 0 0 0 19.4 10ZM3 5.3l2.8 2.7A6 6 0 0 0 6 20h11.7l2 2 1.3-1.3L4.3 4ZM7.7 10l8 8H6a4 4 0 0 1-.3-8h2Z',
  lock: 'M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm3.1-9H8.9V6a3.1 3.1 0 0 1 6.2 0Z',
  download: 'M5 20h14v-2H5Zm14-11h-4V3H9v6H5l7 7Z',
  upload: 'M5 20h14v-2H5Zm4-4h6v-6h4l-7-7-7 7h4Z',
  hanger: 'M12 4a2.5 2.5 0 0 0-1 4.8V10L3 15.8A1.2 1.2 0 0 0 3.7 18h16.6a1.2 1.2 0 0 0 .7-2.2L13 10V8.9a1 1 0 0 0-.4-.8.6.6 0 0 1-.1-.1A.6.6 0 1 1 13.1 7h2A3 3 0 0 0 12 4Zm0 8.2 5.9 4.3H6.1Z',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.9 3.9L9 12H6a7 7 0 1 1 2 4.9l-1.4 1.4A9 9 0 1 0 13 3Zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8Z',
  calendar: 'M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 16H5V10h14Zm0-12H5V6h14Z',
  luggage: 'M17 6h-2V3a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v3H7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2 1 1 0 0 0 2 0h6a1 1 0 0 0 2 0 2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Zm-6-2h2v2h-2Zm-2 14H8V9h1Zm3.5 0h-1V9h1Zm3.5 0h-1V9h1Z',
  cloud: 'M19.4 10A7.5 7.5 0 0 0 5.4 8 6 6 0 0 0 6 20h13a5 5 0 0 0 .4-10Z',
  plan: 'M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 16H5V9h14Zm-8.4-2.2-3.4-3.4 1.4-1.4 2 2 4.6-4.6 1.4 1.4Z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM11 1h2v3h-2Zm0 19h2v3h-2ZM1 11h3v2H1Zm19 0h3v2h-3ZM3.5 4.9 4.9 3.5 7 5.6 5.6 7ZM17 18.4l1.4-1.4 2.1 2.1-1.4 1.4ZM17 5.6l2.1-2.1 1.4 1.4L18.4 7ZM3.5 19.1 5.6 17 7 18.4l-2.1 2.1Z',
  partly: 'M8 2h1.6v2.4H8ZM1.8 8.2h2.4v1.6H1.8ZM3 3.9l1.1-1.1 1.7 1.7-1.1 1.1Zm9 .6 1.7-1.7 1.1 1.1-1.7 1.7ZM5 9a3.9 3.9 0 0 1 7.2-2 7 7 0 0 0-5.7 4.6A3.9 3.9 0 0 1 5 9Zm14.6 4.3A5.7 5.7 0 0 0 9 11.8 4.6 4.6 0 0 0 9.4 21h9.5a3.9 3.9 0 0 0 .7-7.7Z',
  fog: 'M19.4 7.5A7.5 7.5 0 0 0 5.4 6 5.5 5.5 0 0 0 2 11h20a4.6 4.6 0 0 0-2.6-3.5ZM3 13h18v2H3Zm3 4h15v2H6Zm-3 4h12v2H3Z',
  rain: 'M19.4 7A7.5 7.5 0 0 0 5.4 5 5.7 5.7 0 0 0 6.5 16H18a4.5 4.5 0 0 0 1.4-9ZM7 17.5l1.8.7-1.5 4-1.8-.7Zm5 0 1.8.7-1.5 4-1.8-.7Zm5 0 1.8.7-1.5 4-1.8-.7Z',
  snow: 'M19.4 7A7.5 7.5 0 0 0 5.4 5 5.7 5.7 0 0 0 6.5 16H18a4.5 4.5 0 0 0 1.4-9ZM7 18a1.4 1.4 0 1 1 0 2.8A1.4 1.4 0 0 1 7 18Zm5 1.700a1.400 1.400 0 1 1 0 2.800 1.400 1.400 0 0 1 0-2.800ZM17 18a1.400 1.400 0 1 1 0 2.800 1.400 1.400 0 0 1 0-2.800Z',
  storm: 'M19.4 7A7.5 7.5 0 0 0 5.4 5 5.7 5.7 0 0 0 6.500 16H9l2.500-4h4l-2 4H18a4.500 4.500 0 0 0 1.400-9ZM11.600 13.500 8.500 18.500h3L10 23l5.500-6h-3.200l1.700-3.500Z',
  account: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Zm0 14a8 8 0 0 1-6-2.8c.1-2 4-3.1 6-3.1s5.9 1.1 6 3.1A8 8 0 0 1 12 20Z',
};

export function Icon({ name, size = 22, className }: { name: keyof typeof P | string; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={P[name] ?? ''} fill="currentColor" />
    </svg>
  );
}

// ---------------------------------------------------------------- layout

export function TopBar({ title, over, onBack, actions }: { title: string; /** A small line above the title. */ over?: string; onBack?: () => void; actions?: ReactNode }) {
  return (
    <header className={'topbar' + (onBack ? ' sub' : '') + (over ? ' dated' : '')}>
      {onBack && (
        <button className="icon-btn" onClick={onBack} aria-label="Back">
          <Icon name="back" />
        </button>
      )}
      <div className="topbar-title">
        {over && <p className="body-s muted">{over}</p>}
        <h1>{title}</h1>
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
    <section className="card info-card">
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
  const { url, cutout } = usePictureUrl(imageId);
  const fresh = useRef(url == null); // appears softly, unless it was there from the start
  return (
    <div className={'photo ' + (cutout ? 'cutout ' : '') + (className ?? '')}>
      {url ? <img src={url} alt={alt} className={fresh.current ? 'fresh' : undefined} style={{ objectFit: cutout ? 'contain' : fit }} draggable={false} /> : <span className="photo-ph" {...(alt ? { role: 'img', 'aria-label': alt } : {})} />}
    </div>
  );
}

export function ItemThumb({ item, showDetails = true, onClick }: { item: ClothingItem; showDetails?: boolean; onClick?: () => void }) {
  return (
    <button data-item={item.id} className={'thumb' + (item.away ? ' away' : '')} onClick={onClick ?? (() => go(`item/${item.id}`))} aria-label={`${displayName(item)}, ${item.colors.length ? nameOf(item.colors[0].argb) + ', ' : ''}${item.away ? 'in the wash, ' : ''}${SLOT_NAME[itemSlot(item)]}${item.favorite ? ', favourite' : ''}. Opens the item.`}>
      <Photo imageId={item.imageId} alt="" className="thumb-photo" />
      {item.favorite && <Icon name="heart" size={18} className="thumb-fav" />}
      {showDetails && (
        <span className="thumb-text">
          <span className="thumb-name">{displayName(item)}</span>{' '}
          <span className="thumb-sub">
            {item.colors.length > 0 && <span className="dots" aria-hidden="true">{item.colors.slice(0, 3).map((c, i) => <span key={i} style={{ background: cssColor(c.argb) }} />)}</span>}
            {item.colors.length ? nameOf(item.colors[0].argb) : SLOT_NAME[itemSlot(item)]}
          </span>
        </span>
      )}
      {item.away && showDetails && <>{' '}<span className="thumb-away label-s">In the wash</span></>}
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
              <button className={'pick-item' + (on ? ' on' : '')} aria-pressed={on} aria-label={[displayName(i), i.colors.length && nameOf(i.colors[0].argb)].filter(Boolean).join(', ')} onClick={() => onPick(i)}>
                <Photo imageId={i.imageId} alt="" />
                <span className="label-s">{displayName(i)}</span>
                {on && <span className="pick-check"><Icon name="check" size={16} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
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

export function Confirm({ title, message, confirmLabel, cancelLabel = 'Cancel', onConfirm, onCancel }: {
  title: string; message?: string; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void;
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
      <div className="row end gap8">
        <button className="btn text" onClick={onCancel}>{cancelLabel}</button>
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

function ShareButton({ outfit }: { outfit: Outfit }) {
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
  return <button className="btn text small" disabled={busy} aria-label="Share this outfit as a picture" onClick={() => void share()}><Icon name="share" size={18} /> Share</button>;
}

export function OutfitCard({ outfit, title, hero, saved, onToggleSave, wornToday, onToggleWorn, rating, footer, maxCollapsed = 3 }: {
  outfit: Outfit; title?: string;
  /** Shows the pieces as one large picture. */
  hero?: boolean;
  saved?: boolean; onToggleSave?: () => void;
  /** Wear log: whether exactly this outfit is logged for today, and the toggle. */
  wornToday?: boolean; onToggleWorn?: () => void;
  /** Thumbs: tapping the one that is set takes it back. */
  rating?: { liked: boolean | null; onRate: (liked: boolean | null) => void };
  footer?: ReactNode; maxCollapsed?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const score = outfit.score;
  const scored = !isUnscored(score);
  const missing = missingText(outfit);
  const pal = palette(outfit);
  const regionId = useId();
  const celebrate = wornToday && isJustWorn(outfitKey(outfit));
  const pieces = orderedItems(outfit).map((it) => <ItemThumb key={it.id} item={it} showDetails={false} />);
  const save = saved != null && onToggleSave && (
    <button className="icon-btn" onClick={onToggleSave} aria-pressed={saved} aria-label={saved ? 'Remove from saved outfits' : 'Save outfit'}>
      <Icon name={saved ? 'bookmark' : 'bookmarkOutline'} />
    </button>
  );
  const thumbs = rating && (
    <span className="row">
      <button className={'icon-btn thumb-btn' + (rating.liked === false ? ' on' : '')} aria-pressed={rating.liked === false} aria-label="Not for me"
        onClick={() => rating.onRate(rating.liked === false ? null : false)}><Icon name="thumbDown" size={20} /></button>
      <button className={'icon-btn thumb-btn' + (rating.liked === true ? ' on' : '')} aria-pressed={rating.liked === true} aria-label="Like this outfit"
        onClick={() => rating.onRate(rating.liked === true ? null : true)}><Icon name="thumbUp" size={20} /></button>
    </span>
  );
  const wear = ((wornToday != null && onToggleWorn) || (thumbs && !hero)) && (
    <div className="wear-row">
      {celebrate && <Burst colors={pal} />}
      {wornToday != null && onToggleWorn && (
        <button className={'btn grow ' + (wornToday ? 'tonal' : hero ? 'filled' : 'outlined') + (celebrate ? ' just-worn' : '')} aria-pressed={wornToday} onClick={onToggleWorn}>
          <Icon name={wornToday ? 'check' : 'hanger'} size={20} /> {wornToday ? 'Worn today' : 'Wear today'}
        </button>
      )}
      {!hero && thumbs}
    </div>
  );
  const heading = (
    <div className="grow">
      {title && <h3 className="title-m">{title}</h3>}
      <p className="body-s muted">{[scored ? scoreLabel(score.total) : null, pieceCount(outfit)].filter(Boolean).join(' · ')}</p>
    </div>
  );
  return (
    <article className="card outfit-card" data-key={outfitKey(outfit)} aria-label={title ?? 'Outfit'}>
      {hero ? (
        <>
          <div className="look" data-n={Math.min(7, pieces.length)}>
            {pieces}
            {scored && <ScoreBadge total={score.total} />}
            {save}
          </div>
          <div className="row center-v gap8">{heading}{thumbs}</div>
          {wear}
        </>
      ) : (
        <>
          <div className="row center-v gap12">{scored && <ScoreBadge total={score.total} />}{heading}{save}</div>
          <div className="garments">{pieces}</div>
        </>
      )}
      {missing && (
        <p className="row gap8 center-v error-text label-l">
          <Icon name="warning" size={16} /> {missing}, so not a full outfit yet
        </p>
      )}
      {pal.length > 0 && <ColorBar colors={pal} height={8} label="Colour palette of the outfit" />}
      {score.reasons.length > 0 && <ReasonList reasons={expanded ? score.reasons : score.reasons.slice(0, maxCollapsed)} />}
      <div className="row center-v">
        {scored && (
          <button className="btn text small" aria-expanded={expanded} aria-controls={regionId} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Hide score details' : 'Why this score'} <Icon name={expanded ? 'up' : 'down'} size={16} />
          </button>
        )}
        <span className="grow" />
        <ShareButton outfit={outfit} />
      </div>
      {scored && (
        <>
          {expanded && (
            <div id={regionId} className="breakdown">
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
          )}
        </>
      )}
      {!hero && wear}
      {footer && <div className="card-footer">{footer}</div>}
    </article>
  );
}

export function PriorityLabel({ priority }: { priority: GapSuggestion['priority'] }) {
  return <span className={'priority p-' + priority.toLowerCase()}>{priorityLabel(priority)}</span>;
}

export function GapSummary({ gap, swatch = 44 }: { gap: GapSuggestion; swatch?: number }) {
  return (
    <div className="row gap12 top">
      <Swatch argb={gap.color.argb} size={swatch} label={`Suggested colour: ${gap.color.name}`} />
      <div className="grow col gap4">
        <h3 className="title-m">{gapTitle(gap)}</h3>
        <PriorityLabel priority={gap.priority} />
        <p className="body-m">{gap.reason}</p>
      </div>
    </div>
  );
}

export function GapCard({ gap }: { gap: GapSuggestion }) {
  const o = gap.completesOutfit;
  return (
    <section className="card gap-card">
      <GapSummary gap={gap} />
      {itemSlot({ category: gap.category } as ClothingItem) !== 'ACCESSORY' && (
        <button className="btn text small start" onClick={() => go(`whatif/${gap.category}/${cssColor(gap.color.argb).slice(1)}`)}>How many outfits would it add?</button>
      )}
      {o && o.items.length > 0 && (
        <>
          <p className="label-l muted">Completes this outfit</p>
          <div className="row gap6 center-v scroll-x">
            {orderedItems(o).map((it) => (
              <div className="mini" key={it.id}><ItemThumb item={it} showDetails={false} /></div>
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
