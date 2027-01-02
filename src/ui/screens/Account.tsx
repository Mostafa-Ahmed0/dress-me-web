import { useEffect, useState, type FormEvent } from 'react';
import {
  accountsConfigured,
  deleteAccount,
  friendlyError,
  sendPasswordReset,
  setNewPassword,
  signInWithEmail,
  googleEnabled,
  signInWithGoogle,
  signOut,
  signUpWithEmail,
  syncNow,
  useAccount,
  type AccountState,
  type LinkProblem,
} from '../../sync/account';
import { Confirm, Icon, Sheet, TopBar } from '../components';
import { here, inApp } from '../phone';
import { useUnsavedWork, back, toast } from '../store';

const PRIVACY_URL = `${import.meta.env.BASE_URL}privacy.html`;
const MIN_PASSWORD = 8;
const LINK_PROBLEM: Record<LinkProblem, string> = {
  expired: 'That link has expired or was already used. If you were confirming your email, try signing in. For a new password, ask for a new link.',
  'other-browser': 'That link was opened in a different browser from the one it was asked for in. If you were confirming your email, it worked: sign in below. For a new password, ask for the link again from this browser.',
  failed: "Sign-in didn't finish. Please try again.",
};

export function AccountScreen() {
  const acct = useAccount();
  return (
    <div className="screen">
      <TopBar title="Account and sync" onBack={() => back('profile')} />
      <main className="content col gap16">
        {acct.finishInApp && (
          <section className="card tonal col gap12" aria-label="Finish in the app">
            <div>
              <h2 className="title-m">One more tap</h2>
              <p className="body-m">If you began in the Wardrobe app, finish there.</p>
            </div>
            <a className="btn filled self-start" href={acct.finishInApp}>Open the Wardrobe app</a>
          </section>
        )}
        {!accountsConfigured ? (
          <section className="card col gap8">
            <h2 className="title-m">Not available in this version</h2>
            <p className="body-m">This copy of the app was built without accounts. Your wardrobe stays in {here()}; use Export backup on the Profile tab to move it.</p>
          </section>
        ) : !acct.ready ? (
          <p className="body-m muted">Loading…</p>
        ) : acct.recovering ? (
          <NewPasswordCard />
        ) : acct.user ? (
          <SignedInCard acct={acct} />
        ) : (
          <>
            {acct.accountDeleted && (
              <section className="card tonal col gap8" role="status" data-testid="account-deleted">
                <h2 className="title-m">Your account was deleted</h2>
                <p className="body-m">It no longer exists, so you've been signed out. Your wardrobe is still on this device.</p>
              </section>
            )}
            {acct.linkProblem && (
              <section className="card tonal" role="alert" data-testid="link-problem">
                <p className="body-m">{LINK_PROBLEM[acct.linkProblem]}</p>
              </section>
            )}
            <SignInCard />
          </>
        )}
        <p className="body-s muted">
          An account is optional. Without one, everything stays in {here()} only. <a href={PRIVACY_URL} target="_blank" rel="noreferrer">Privacy policy</a>
        </p>
      </main>
    </div>
  );
}

function syncLine(a: AccountState) {
  if (a.status === 'syncing') return 'Syncing…';
  if (a.status === 'offline') return 'Offline. Changes will sync when you are back online.';
  if (a.status === 'error') return `Sync failed: ${a.error ?? 'unknown error'}. It will try again.`;
  if (a.lastSync) return `Synced ${new Date(a.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
  return 'Not synced yet.';
}

function SignedInCard({ acct }: { acct: AccountState }) {
  const [ask, setAsk] = useState<'signout' | 'unsynced' | 'delete' | 'delete2' | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, failMsg: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setAsk(null); // the open dialog would cover the message
      toast(`${failMsg} ${friendlyError(e)}`);
      setBusy(false);
    }
  };
  const leave = (discardUnsynced: boolean) =>
    run(async () => {
      if (await signOut(keep, discardUnsynced)) return; // the page reloads
      setAsk('unsynced');
      setBusy(false);
    }, "Couldn't sign out.");
  const who = acct.user?.email ?? 'your account';
  return (
    <>
      <section className="card col gap12" aria-label="Account">
        <div className="row center-v gap12">
          <Icon name="account" size={36} />
          <div className="grow">
            <h2 className="title-m">Signed in</h2>
            <p className="body-s muted" data-testid="account-email">{who}{acct.user?.provider === 'google' ? ' (Google)' : ''}</p>
          </div>
        </div>
        <p className="body-m" role="status" data-testid="sync-status">
          <Icon name="cloud" size={18} /> {syncLine(acct)}
        </p>
        <p className="body-s muted">Your items, photos, saved outfits, wear log, thumbs and profile sync to your account and to every device where you sign in.</p>
        <div className="row wrap gap8">
          <button className="btn tonal" onClick={() => void syncNow()} disabled={acct.status === 'syncing' || busy}>Sync now</button>
          <button className="btn outlined" onClick={() => { setKeep(true); setAsk('signout'); }} disabled={busy}>Sign out</button>
        </div>
      </section>
      <section className="card col gap8" aria-label="Delete account">
        <h2 className="title-m">Delete account</h2>
        <p className="body-s muted">Deletes your account and everything synced to it, photos included. This can't be undone.</p>
        <div><button className="btn outlined danger" onClick={() => { setKeep(true); setAsk('delete'); }} disabled={busy}>Delete account…</button></div>
      </section>
      {ask === 'signout' && (
        <Sheet title="Sign out?" onClose={() => setAsk(null)}>
          <KeepChoice keep={keep} setKeep={setKeep} />
          <div className="row gap8 end">
            <button className="btn text" onClick={() => setAsk(null)}>Cancel</button>
            <button className="btn filled" disabled={busy} onClick={() => leave(false)}>Sign out</button>
          </div>
        </Sheet>
      )}
      {ask === 'unsynced' && (
        <Confirm title="Sign out and lose changes?"
          message="Some changes on this device aren't in your account yet and couldn't be uploaded. Removing your wardrobe from this device now deletes them for good. To keep them, cancel and sync first, or sign out and keep your wardrobe here."
          confirmLabel={busy ? 'Signing out…' : 'Sign out anyway'} onCancel={() => setAsk(null)} onConfirm={() => leave(true)} />
      )}
      {ask === 'delete' && (
        <Sheet title="Delete your account?" onClose={() => setAsk(null)}>
          <p className="body-m">This deletes {who} and all data synced to it on every device's account copy. Other devices keep only what they already have.</p>
          <KeepChoice keep={keep} setKeep={setKeep} />
          <div className="row gap8 end">
            <button className="btn text" onClick={() => setAsk(null)}>Cancel</button>
            <button className="btn filled danger" onClick={() => setAsk('delete2')}>Continue</button>
          </div>
        </Sheet>
      )}
      {ask === 'delete2' && (
        <Confirm title="Delete account for good?" message="Your account, synced items, photos, outfits, wear log and profile will be permanently deleted from the server."
          confirmLabel={busy ? 'Deleting…' : 'Delete account'} onCancel={() => setAsk(null)}
          onConfirm={() => run(() => deleteAccount(keep), "Couldn't delete the account.")} />
      )}
    </>
  );
}

function KeepChoice({ keep, setKeep }: { keep: boolean; setKeep: (v: boolean) => void }) {
  return (
    <fieldset className="col gap8 plain">
      <legend className="body-m">Your wardrobe in {here()}:</legend>
      <label className="row center-v gap8"><input type="radio" name="keep" checked={keep} onChange={() => setKeep(true)} /> Keep it on this device</label>
      <label className="row center-v gap8"><input type="radio" name="keep" checked={!keep} onChange={() => setKeep(false)} /> Remove it from this device</label>
    </fieldset>
  );
}

function SignInCard() {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [google, setGoogle] = useState(false);
  useUnsavedWork(email !== '' || password !== '' || busy, undefined, true);

  useEffect(() => {
    let live = true;
    void googleEnabled().then((on) => live && setGoogle(on));
    return () => { live = false; };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNote(null);
    if (mode !== 'reset' && password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for the password.`);
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') await signInWithEmail(email.trim(), password);
      else if (mode === 'signup') {
        const confirm = await signUpWithEmail(email.trim(), password);
        if (confirm) setNote(`We sent a confirmation link to ${email.trim()}. ${inApp() ? 'Open it, then come back here and sign in.' : 'Open it on this device to finish signing up.'}`);
      } else {
        await sendPasswordReset(email.trim());
        setNote(`If ${email.trim()} has an account, a link to choose a new password is on its way.`);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card col gap16" aria-label="Sign in">
      <div>
        <h2 className="title-m">Sync across your devices</h2>
        <p className="body-s muted">Sign in to back up your wardrobe and use it on your phone, tablet and computer. What's already in {here()} is added to your account.</p>
      </div>
      {google && (
        <>
          <button className="btn outlined" onClick={() => signInWithGoogle().catch((e) => setError(friendlyError(e)))} disabled={busy}>
            <Icon name="account" size={18} /> Continue with Google
          </button>
          <div className="divider-text body-s muted">or with email</div>
        </>
      )}
      {mode === 'reset' && inApp() ? (
        // The link in the email opens in the browser, and only where it was asked for can it be used.
        <p className="body-m" role="status">A new password is chosen in your browser. Open <strong className="address">{location.host + location.pathname}#/account</strong> there and tap “Forgot password?”. Then sign in here with the new password.</p>
      ) : <form className="col gap12" onSubmit={submit} noValidate>
        <label className="field">
          <span className="body-s">Email</span>
          <input className="input-wrap" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode !== 'reset' && (
          <label className="field">
            <span className="body-s">Password</span>
            <input className="input-wrap" type="password" required minLength={MIN_PASSWORD}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        {error && <p className="body-s error-text" role="alert">{error}</p>}
        {note && <p className="body-s" role="status">{note}</p>}
        <button className="btn filled" type="submit" disabled={busy || !email.trim()}>
          {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
        </button>
      </form>}
      <div className="row wrap gap8">
        {mode !== 'signin' && <button className="btn text" onClick={() => setMode('signin')}>I have an account</button>}
        {mode !== 'signup' && <button className="btn text" onClick={() => setMode('signup')}>Create an account</button>}
        {mode === 'signin' && <button className="btn text" onClick={() => setMode('reset')}>Forgot password?</button>}
      </div>
    </section>
  );
}

function NewPasswordCard() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for the password.`);
    setBusy(true);
    try {
      await setNewPassword(password);
      toast('Password changed.');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card col gap12" onSubmit={submit} aria-label="Choose a new password">
      <h2 className="title-m">Choose a new password</h2>
      <label className="field">
        <span className="body-s">New password</span>
        <input className="input-wrap" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && <p className="body-s error-text" role="alert">{error}</p>}
      <button className="btn filled" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
    </form>
  );
}
