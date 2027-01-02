import { Component, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isWaitingForOtherTab } from './data/db';
import { EmptyState, Icon } from './ui/components';
import { currentRoute, go, scrollFor, setToastHandler, toast as say, useAppData, useRoute, type ToastAction } from './ui/store';
import { watchShared } from './ui/arrive';
import { tidy } from './ui/batch';
import { resumeClearing } from './ui/clear';
import { rightOlder } from './ui/colours';
import { tellReminder } from './ui/morning';
import { useTabSwipe } from './ui/swipe';
import { AccountScreen } from './ui/screens/Account';
import { AddItemScreen } from './ui/screens/AddItem';
import { BuildScreen } from './ui/screens/Build';
import { DayScreen } from './ui/screens/Day';
import { HistoryScreen } from './ui/screens/History';
import { ItemDetailScreen } from './ui/screens/ItemDetail';
import { MatchScreen } from './ui/screens/Match';
import { PlanScreen } from './ui/screens/Plan';
import { ProfileScreen } from './ui/screens/Profile';
import { SuggestionsScreen } from './ui/screens/Suggestions';
import { TasteScreen } from './ui/screens/Taste';
import { TodayScreen } from './ui/screens/Today';
import { TripScreen } from './ui/screens/Trip';
import { WeekScreen } from './ui/screens/Week';
import { CopyLookScreen } from './ui/screens/CopyLook';
import { WhatIfScreen } from './ui/screens/WhatIf';
import { WishesScreen } from './ui/screens/Wishes';
import { WardrobeScreen } from './ui/screens/Wardrobe';

const TABS = [
  ['today', 'Today', 'today'],
  ['wardrobe', 'Wardrobe', 'wardrobe'],
  ['plan', 'Plan', 'plan'],
  ['suggestions', 'Ideas', 'suggestions'],
  ['profile', 'Profile', 'profile'],
] as const;

const TOAST_MS = 3000;
/** Longer when there is something to tap, or much to read. */
const ACTION_TOAST_MS = 6000;

/** A screen that fails shows a way out instead of a blank page. Changing the screen clears it. */
class ScreenErrors extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="screen" role="alert">
        <main className="content">
          <EmptyState icon="warning" title="This screen couldn't be shown" message="Your wardrobe is safe. Reload the app, or go back to your wardrobe."
            actionLabel="Reload" onAction={() => location.reload()} secondaryLabel="Go to Wardrobe" onSecondary={() => go('wardrobe')} />
        </main>
      </div>
    );
  }
}

export function App() {
  const route = useRoute();
  const data = useAppData();
  // A toast belongs to the route the location hash shows when it is raised: a message raised right after
  // go() (e.g. "Saved N items." on the way back to the wardrobe) survives that navigation, and any later
  // navigation clears it. It also disappears on its own after TOAST_MS.
  const [toast, setToast] = useState<{ msg: string; route: string; action?: ToastAction } | null>(null);
  const routeKey = route.join('/');

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    setToastHandler((m, action) => {
      setToast({ msg: m, route: currentRoute().join('/'), action });
      clearTimeout(t);
      t = setTimeout(() => setToast(null), action || m.length > 60 ? ACTION_TOAST_MS : TOAST_MS);
    });
    return () => clearTimeout(t);
  }, []);

  useEffect(() => watchShared(() => go('add/shared')), []);

  const started = data.loaded && !data.error;
  useEffect(() => {
    if (!started) return;
    resumeClearing([...data.owned, ...data.wanted]);
    void tidy();
    // Not while the app is being opened, and after an account has brought what is new.
    setTimeout(() => void rightOlder().then((n) => n && say(`Corrected the colours of ${n === 1 ? '1 piece' : `${n} pieces`}.`)).catch(() => undefined), 20_000);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with what there is when the app opens
  }, [started]);

  // When the app is left, the morning reminder learns what was planned or logged.
  useEffect(() => {
    if (!started) return;
    const left = () => void (document.visibilityState === 'hidden' && tellReminder(data));
    document.addEventListener('visibilitychange', left);
    return () => document.removeEventListener('visibilitychange', left);
  }, [started, data]);

  useEffect(() => {
    setToast((t) => (t && t.route !== routeKey ? null : t));
  }, [routeKey]);

  // Back may use the browser history only after moving inside the app (not on a page opened by its link).
  const firstRoute = useRef(routeKey);
  useEffect(() => {
    window.scrollTo(0, scrollFor(routeKey));
    if (routeKey === firstRoute.current) return;
    try {
      sessionStorage.setItem('wm.navigated', '1');
    } catch {
      /* ignore */
    }
  }, [routeKey]);

  const [name, arg, arg2] = route;
  const id = Number(arg);
  let screen;
  let tab: string | null = name;
  switch (name) {
    case 'wardrobe': screen = <WardrobeScreen data={data} />; break;
    case 'plan': screen = <PlanScreen data={data} />; break;
    case 'suggestions': screen = <SuggestionsScreen data={data} />; break;
    case 'profile': screen = <ProfileScreen data={data} />; break;
    case 'add': screen = <AddItemScreen photo={arg} like={arg === 'like' ? [...data.owned, ...data.wanted].find((i) => i.id === Number(arg2)) : undefined} data={data} />; tab = null; break;
    case 'item': screen = <ItemDetailScreen key={id} id={id} data={data} />; tab = null; break;
    case 'build': screen = <BuildScreen key={arg ?? 'new'} data={data} id={arg ? id : null} />; tab = null; break;
    case 'taste': screen = <TasteScreen data={data} />; tab = null; break;
    case 'week': screen = <WeekScreen data={data} />; tab = null; break;
    case 'day': screen = <DayScreen key={arg ?? 'new'} data={data} given={arg} />; tab = null; break;
    case 'whatif': screen = <WhatIfScreen data={data} category={arg} hex={arg2} />; tab = null; break;
    case 'look': screen = <CopyLookScreen data={data} />; tab = null; break;
    case 'wishes': screen = <WishesScreen data={data} />; tab = null; break;
    case 'trip': screen = <TripScreen data={data} />; tab = null; break;
    case 'history': screen = <HistoryScreen data={data} />; tab = null; break;
    case 'account': screen = <AccountScreen />; tab = null; break;
    case 'match': screen = <MatchScreen key={id} id={id} data={data} />; tab = null; break;
    default: screen = <TodayScreen data={data} />; tab = 'today';
  }
  useTabSwipe(tab);

  return (
    <div className={'app' + (tab ? ' with-nav' : '')}>
      {!data.loaded && isWaitingForOtherTab() && (
        <p className="card tonal waiting" role="status">The app was updated. To finish, save or close what is open in its other tabs.</p>
      )}
      <ScreenErrors key={name === 'whatif' ? name : routeKey}>{screen}</ScreenErrors>
      {tab && (
        <nav className="bottom-nav" aria-label="Main" style={{ '--at': TABS.findIndex(([p]) => p === tab) } as CSSProperties}>
          {TABS.map(([path, label, icon]) => (
            <a key={path} href={`#/${path}`} className={tab === path ? 'active' : ''} aria-current={tab === path ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); go(path); }}>
              <Icon name={icon} />
              <span className="nav-label">{label}</span>
            </a>
          ))}
        </nav>
      )}
      <div className={'snackbar' + (toast ? ' show' : '')} role="status" aria-live="polite">
        {toast?.msg}
        {toast?.action && <button className="snackbar-action" onClick={() => { toast.action!.run(); setToast(null); }}>{toast.action.label}</button>}
      </div>
    </div>
  );
}
