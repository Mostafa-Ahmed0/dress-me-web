// The Android app (android/) shows this same page. A page in it cannot save or share files itself, so it hands them to
// the app, which offers itself as window.WardrobeApp. In a browser there is no such thing and the browser does it.
interface AndroidApp {
  begin(name: string, type: string): void;
  /** Base64, any number of times. */
  add(part: string): void;
  /** To the Downloads folder. */
  save(): boolean;
  share(): boolean;
  shareText(text: string): void;
  /** In the phone's browser. Missing before version 1.1. */
  openOutside?(url: string): void;
  /** In a browser window inside the app, which closes by itself at SIGNED_IN. Missing before version 1.2. */
  signIn?(url: string): void;
  /** Missing before version 1.3. */
  version?(): string;
  /** Pictures shared from other apps: how many wait, one of them from byte [at] on as base64 (empty at its end), and that they are done with. Missing before version 1.4. */
  arrived?(): number;
  arrivedPart?(i: number, at: number): string;
  forgetArrived?(): void;
  /** The morning reminder (src/ui/morning.ts): when it comes ('' for never), and what it says on which day, as JSON. Missing before version 1.5. */
  reminder?(): string;
  remind?(at: string, days: string): void;
}
export const app = () => (globalThis as { WardrobeApp?: AndroidApp }).WardrobeApp;
export const inApp = () => app() !== undefined;
/** Null in a browser. */
export const appVersion = () => (inApp() ? (app()!.version?.() ?? '1.2 or older') : null);
/** Where the wardrobe is kept, in words. */
export const here = () => (inApp() ? 'this app' : 'this browser');

const PIECE = 3 * 2 ** 18; // divisible by 3, so the pieces of base64 fit together
async function hand(file: File) {
  const a = app()!;
  a.begin(file.name, file.type);
  for (let at = 0; at < file.size; at += PIECE) {
    const bytes = new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    a.add(btoa(s));
  }
  return a;
}

/** Puts a file into the downloads. */
export async function saveFile(file: File) {
  if (inApp()) {
    if (!(await hand(file)).save()) throw new Error('not saved');
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Only in the Android app. */
export async function shareFile(file: File) {
  if (!(await hand(file)).share()) throw new Error('not shared');
}
export const canOpenOutside = () => app()?.openOutside !== undefined;
/** Where a sign-in ends that began in the app: the link of the earlier Android app, which the account server lets through already. */
const SIGNED_IN = 'com.wardrobematch.app://auth-callback';
/** Before version 1.2 the app does not know that link, and a page in the browser leads back to it (appLink). */
export const signedInLink = () => (app()?.signIn ? SIGNED_IN : null);
export const signInOutside = (url: string) => (app()!.signIn ? app()!.signIn!(url) : app()!.openOutside!(url));
/** For Chrome on Android: a link that opens the app with the [code] a sign-in ended with. Without the app it leads to [otherwise]. */
export const appLink = (code: string, otherwise: string) =>
  `intent://signed-in?code=${encodeURIComponent(code)}#Intent;scheme=io.github.mostafaahmed0.wardrobe;package=io.github.mostafaahmed0.wardrobe;S.browser_fallback_url=${encodeURIComponent(otherwise)};end`;
export const shareText = (text: string) => app()!.shareText(text);
/** What other apps shared with the Android app; null in a browser. */
export function sharedToApp() {
  const a = app();
  if (!a) return null;
  const count = () => a.arrived?.() ?? 0;
  const file = (i: number) => {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let at = 0; ; at += parts[parts.length - 1].length) {
      const part = a.arrivedPart!(i, at);
      if (!part) return new File(parts, `shared-${i + 1}`);
      parts.push(Uint8Array.from(atob(part), (c) => c.charCodeAt(0)));
    }
  };
  return { count, files: () => Array.from({ length: count() }, (_, i) => file(i)), forget: () => a.forgetArrived?.() };
}
