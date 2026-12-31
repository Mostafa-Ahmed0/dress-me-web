// A round of outfits from the user's own clothes to say yes or no to, by swiping, with buttons or arrow keys.
import { useEffect, useRef, useState } from 'react';
import { FORMALITIES, FORMALITY_NAME, displayName, isComplete, type Formality, type Outfit } from '../../engine/model';
import { rateOutfit } from '../../data/db';
import { engine } from '../../worker/client';
import { EmptyState, Icon, Loading, Photo, TopBar } from '../components';
import { orderedItems } from '../format';
import { calm } from '../motion';
import { back, go, toast, type AppData } from '../store';
import { learned, tasteRound } from '../taste';

const ROUND = 12;
const POOL = 24;
/** How far a card is dragged (px) before letting go counts as an answer. */
const SWIPE = 90;

type Card = { outfit: Outfit; occasion: Formality };

export function TasteScreen({ data }: { data: AppData }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [answers, setAnswers] = useState<(boolean | null)[]>([]);
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const latest = useRef(data);
  latest.current = data;

  useEffect(() => {
    if (!data.loaded) return;
    let live = true;
    const { items, profile, weather, ratings } = latest.current;
    setCards(null);
    setFailed(false);
    setAnswers([]);
    const now = weather.override ?? weather.fetched;
    Promise.all(FORMALITIES.map(async (f) => (await engine.outfitsForWeather(items, { profile, weather: now, targetFormality: f }, POOL)).filter(isComplete).map((outfit) => ({ outfit, occasion: f })))).then(
      (lists) => {
        if (!live) return;
        const all = lists.flat();
        setCards(tasteRound(all.map((c) => c.outfit), ratings, ROUND).map((o) => all.find((c) => c.outfit === o)!));
      },
      () => live && setFailed(true),
    );
    return () => { live = false; };
  }, [data.loaded, round]);

  const card = cards?.[answers.length];
  const answer = (liked: boolean | null) => {
    setDrag(0);
    start.current = null;
    if (!card) return;
    if (cardRef.current && liked != null) flyAway(cardRef.current, liked);
    setAnswers((a) => [...a, liked]);
    if (liked != null) rateOutfit(card.outfit.items.map((i) => i.id), liked, card.occasion).catch(() => toast("Couldn't save that. Please try again."));
  };
  const undo = () => {
    const last = cards![answers.length - 1];
    setAnswers((a) => a.slice(0, -1));
    rateOutfit(last.outfit.items.map((i) => i.id), null, null).catch(() => toast("Couldn't undo that. Please try again."));
  };
  const keys = useRef(answer);
  keys.current = answer;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') keys.current(true);
      else if (e.key === 'ArrowLeft') keys.current(false);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const taught = learned(data.items, data.ratings);
  let body;
  if (failed) body = <EmptyState icon="sparkle" title="Couldn't put outfits together" actionLabel="Try again" onAction={() => setRound((r) => r + 1)} />;
  else if (!cards) body = <Loading text="Putting outfits together…" />;
  else if (cards.length === 0)
    body = data.ratings.length ? (
      <EmptyState icon="check" title="You've rated every outfit we'd suggest" message="Add more clothes, or change the weather on Today, to get new ones." actionLabel="Go to Today" onAction={() => go('today')} />
    ) : (
      <EmptyState icon="wardrobe" title="Not enough for full outfits yet" message="Add a top and a bottom (or a dress) plus shoes." actionLabel="Add clothes" onAction={() => go('add')} />
    );
  else if (!card)
    body = (
      <div className="col gap16" data-testid="taught">
        <EmptyState icon="check" title="Thanks, that helps" message="Today and Match now put outfits you'd like first. Thumbs on any outfit keep teaching it."
          actionLabel="See today's outfits" onAction={() => go('today')} secondaryLabel="Another round" onSecondary={() => setRound((r) => r + 1)} />
        <Taught {...taught} />
      </div>
    );
  else
    body = (
      <>
        <p className="body-m muted" aria-live="polite">Outfit {answers.length + 1} of {cards.length} · {FORMALITY_NAME[card.occasion]}</p>
        <div className="taste-card card" data-testid="taste-card" ref={cardRef} key={answers.length}
          style={{ transform: `translateX(${drag}px) rotate(${drag / 25}deg)`, transition: start.current == null ? 'transform .2s' : 'none' }}
          onPointerDown={(e) => { start.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => start.current != null && setDrag(e.clientX - start.current)}
          onPointerUp={(e) => {
            const d = start.current == null ? 0 : e.clientX - start.current;
            if (Math.abs(d) >= SWIPE) answer(d > 0);
            else { start.current = null; setDrag(0); }
          }}
          onPointerCancel={() => { start.current = null; setDrag(0); }}>
          <div className="look" data-n={Math.min(7, card.outfit.items.length)}>
            {orderedItems(card.outfit).map((i) => <Photo key={i.id} imageId={i.imageId} alt={displayName(i)} />)}
          </div>
          <p className="body-m">{orderedItems(card.outfit).map(displayName).join(', ')}</p>
          {Math.abs(drag) > 20 && <span className={'taste-say ' + (drag > 0 ? 'yes' : 'no')} aria-hidden="true">{drag > 0 ? 'Like' : 'Not for me'}</span>}
        </div>
        <div className="row gap12">
          <button className="btn outlined grow" onClick={() => answer(false)}><Icon name="thumbDown" size={18} /> Not for me</button>
          <button className="btn filled grow" onClick={() => answer(true)}><Icon name="thumbUp" size={18} /> Like</button>
        </div>
        <div className="row center gap8">
          <button className="btn text" onClick={undo} disabled={answers.length === 0}>Undo</button>
          <button className="btn text" onClick={() => answer(null)}>Skip</button>
        </div>
      </>
    );
  return (
    <div className="screen">
      <TopBar title="Your taste" onBack={() => back('suggestions')} />
      <main className="content col gap12">{body}</main>
    </div>
  );
}

/** A picture of the answered card leaves to the side it was sent to. */
function flyAway(card: HTMLElement, liked: boolean) {
  if (calm() || !card.animate) return;
  const box = card.getBoundingClientRect();
  const ghost = card.cloneNode(true) as HTMLElement;
  const from = card.style.transform;
  ghost.removeAttribute('data-testid');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.className = 'card taste-ghost';
  Object.assign(ghost.style, { left: `${card.parentElement!.offsetLeft + card.parentElement!.clientWidth / 2 - card.offsetWidth / 2}px`, top: `${box.top}px`, width: `${card.offsetWidth}px`, transition: 'none' });
  document.body.append(ghost);
  const way = liked ? 1 : -1;
  ghost.animate([{ transform: from, opacity: 1 }, { transform: `translateX(${way * window.innerWidth}px) rotate(${way * 16}deg)`, opacity: 0.6 }], { duration: 320, easing: 'cubic-bezier(.3, 0, .8, .6)' }).finished.finally(() => ghost.remove());
}

export function Taught({ more, less }: { more: string[]; less: string[] }) {
  if (!more.length && !less.length) return null;
  return (
    <section className="card col gap4" aria-label="What your thumbs taught">
      {more.length > 0 && <p className="body-m"><strong>More of:</strong> {more.join(', ')}</p>}
      {less.length > 0 && <p className="body-m"><strong>Less of:</strong> {less.join(', ')}</p>}
    </section>
  );
}
