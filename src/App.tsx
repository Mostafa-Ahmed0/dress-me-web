import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui/components';
import { currentRoute, go, setToastHandler, useAppData, useRoute } from './ui/store';
import { AccountScreen } from './ui/screens/Account';
import { AddItemScreen } from './ui/screens/AddItem';
import { HistoryScreen } from './ui/screens/History';
import { ItemDetailScreen } from './ui/screens/ItemDetail';
import { MatchScreen } from './ui/screens/Match';
import { ProfileScreen } from './ui/screens/Profile';
import { SuggestionsScreen } from './ui/screens/Suggestions';
import { TodayScreen } from './ui/screens/Today';
import { TripScreen } from './ui/screens/Trip';
import { WardrobeScreen } from './ui/screens/Wardrobe';

const TABS = [
  ['wardrobe', 'Wardrobe', 'wardrobe'],
  ['today', 'Today', 'today'],
  ['suggestions', 'Suggestions', 'suggestions'],
  ['profile', 'Profile', 'profile'],
] as const;

const TOAST_MS = 3000;

export function App() {
  const route = useRoute();
  const data = useAppData();
  // A toast belongs to the route the location hash shows when it is raised: a message raised right after
  // go() (e.g. "Saved N items." on the way back to the wardrobe) survives that navigation, and any later
  // navigation clears it. It also disappears on its own after TOAST_MS.
  const [toast, setToast] = useState<{ msg: string; route: string } | null>(null);
  const routeKey = route.join('/');

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    setToastHandler((m) => {
      setToast({ msg: m, route: currentRoute().join('/') });
      clearTimeout(t);
      t = setTimeout(() => setToast(null), TOAST_MS);
    });
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    setToast((t) => (t && t.route !== routeKey ? null : t));
  }, [routeKey]);

  // Back may use the browser history only after moving inside the app (not on a page opened by its link).
  const firstRoute = useRef(routeKey);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (routeKey === firstRoute.current) return;
    try {
      sessionStorage.setItem('wm.navigated', '1');
    } catch {
      /* ignore */
    }
  }, [routeKey]);

  const [name, arg] = route;
  const id = Number(arg);
  let screen;
  let tab: string | null = name;
  switch (name) {
    case 'today': screen = <TodayScreen data={data} />; break;
    case 'suggestions': screen = <SuggestionsScreen data={data} />; break;
    case 'profile': screen = <ProfileScreen data={data} />; break;
    case 'add': screen = <AddItemScreen />; tab = null; break;
    case 'item': screen = <ItemDetailScreen key={id} id={id} data={data} />; tab = null; break;
    case 'trip': screen = <TripScreen data={data} />; tab = null; break;
    case 'history': screen = <HistoryScreen data={data} />; tab = null; break;
    case 'account': screen = <AccountScreen />; tab = null; break;
    case 'match': screen = <MatchScreen key={id} id={id} data={data} />; tab = null; break;
    default: screen = <WardrobeScreen data={data} />; tab = 'wardrobe';
  }

  return (
    <div className={'app' + (tab ? ' with-nav' : '')}>
      {screen}
      {tab && (
        <nav className="bottom-nav" aria-label="Main">
          {TABS.map(([path, label, icon]) => (
            <a key={path} href={`#/${path}`} className={tab === path ? 'active' : ''} aria-current={tab === path ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); go(path); }}>
              <span className="nav-pill"><Icon name={icon} /></span>
              <span className="nav-label">{label}</span>
            </a>
          ))}
        </nav>
      )}
      <div className={'snackbar' + (toast ? ' show' : '')} role="status" aria-live="polite">{toast?.msg}</div>
    </div>
  );
}
