import { Loader2, LogOut } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { UI_TEXT, type Lang } from '../i18n/translations';

export function GoogleLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`${className} shrink-0`}>
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

function UserAvatar({
  photoUrl,
  displayName,
  sizeClass = 'w-8 h-8',
}: {
  photoUrl?: string | null;
  displayName: string;
  sizeClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (displayName.trim()[0] || 'U').toUpperCase();

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={displayName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-lg object-cover border border-slate-700/80 shrink-0`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 text-xs font-bold flex items-center justify-center shrink-0`}
    >
      {initial}
    </div>
  );
}

export function GoogleAuthSidebarBlock({
  lang,
  compact = false,
  onActionDone,
}: {
  lang: Lang;
  compact?: boolean;
  onActionDone?: () => void;
}) {
  const t = UI_TEXT[lang];
  const { user, authReady, isSigningIn, isSigningOut, signInWithGoogle, signOutUser } = useAuth();

  if (!authReady) {
    return (
      <div className={`border-t border-slate-800/80 shrink-0 ${compact ? 'p-2 flex justify-center' : 'p-3'}`}>
        <div className="h-8 w-full rounded-lg bg-slate-800/40 animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className={`border-t border-slate-800/80 shrink-0 ${compact ? 'p-2' : 'p-3'}`}>
        <button
          type="button"
          disabled={isSigningIn}
          onClick={async () => {
            await signInWithGoogle();
            onActionDone?.();
          }}
          title={compact ? t.auth.continueWithGoogle : undefined}
          aria-label={t.auth.continueWithGoogle}
          className={`w-full inline-flex items-center rounded-lg bg-white hover:bg-slate-100 text-slate-900 border border-slate-200 text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-60 ${
            compact ? 'justify-center p-2' : 'justify-center gap-2 px-3 py-2'
          }`}
        >
          {isSigningIn ? <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" /> : <GoogleLogo className="w-4 h-4" />}
          {!compact && <span className="truncate">{isSigningIn ? t.auth.signingIn : t.auth.continueWithGoogle}</span>}
        </button>
      </div>
    );
  }

  const displayName = user.displayName || user.email?.split('@')[0] || t.auth.signedInLabel;

  if (compact) {
    return (
      <div className="border-t border-slate-800/80 p-2 flex flex-col items-center gap-1.5 shrink-0">
        <div title={`${displayName}${user.email ? ` · ${user.email}` : ''}`}>
          <UserAvatar photoUrl={user.photoURL} displayName={displayName} sizeClass="w-8 h-8" />
        </div>
        <button
          type="button"
          disabled={isSigningOut}
          onClick={async () => {
            await signOutUser();
            onActionDone?.();
          }}
          title={t.auth.signOut}
          aria-label={t.auth.signOut}
          className="w-full inline-flex items-center justify-center p-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
        >
          {isSigningOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
        </button>
      </div>
    );
  }

  return (
    <div className="border-t border-slate-800/80 p-3 space-y-2.5 shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <UserAvatar photoUrl={user.photoURL} displayName={displayName} sizeClass="w-8 h-8" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-100 truncate">{displayName}</div>
          {user.email && (
            <div dir="ltr" className="text-[11px] font-mono text-slate-400 truncate">
              {user.email}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={isSigningOut}
        onClick={async () => {
          await signOutUser();
          onActionDone?.();
        }}
        className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-300 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
      >
        {isSigningOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5 shrink-0" />}
        <span>{isSigningOut ? t.auth.signingOut : t.auth.signOut}</span>
      </button>
    </div>
  );
}

export function GoogleAuthBanner({ lang }: { lang: Lang }) {
  const t = UI_TEXT[lang];
  const { user, authReady, isSigningIn, isSigningOut, authErrorCode, signInWithGoogle, signOutUser, clearAuthError } =
    useAuth();

  if (!authReady) return null;

  const authErrorMsg =
    authErrorCode === 'auth/popup-blocked'
      ? t.auth.popupBlocked
      : authErrorCode
      ? t.auth.authFailed
      : null;

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="text-sm font-semibold text-slate-100">{t.auth.accountSectionTitle}</div>
          <p className="text-xs text-slate-400">{authErrorMsg || t.auth.accountBannerHint}</p>
        </div>

        <button
          type="button"
          disabled={isSigningIn}
          onClick={() => {
            clearAuthError();
            void signInWithGoogle();
          }}
          className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-900 border border-slate-200 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-60"
        >
          {isSigningIn ? <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" /> : <GoogleLogo className="w-4 h-4" />}
          <span>{isSigningIn ? t.auth.signingIn : t.auth.continueWithGoogle}</span>
        </button>
      </div>
    );
  }

  const displayName = user.displayName || user.email?.split('@')[0] || t.auth.signedInLabel;

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <UserAvatar photoUrl={user.photoURL} displayName={displayName} sizeClass="w-9 h-9" />
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-100 truncate">
            <span className="truncate">{displayName}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-xs font-normal text-emerald-400 whitespace-nowrap">{t.auth.signedInLabel}</span>
          </div>
          {user.email && (
            <div dir="ltr" className="text-xs font-mono text-slate-400 truncate">
              {user.email}
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        disabled={isSigningOut}
        onClick={() => void signOutUser()}
        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700/80 bg-[#131C2E] hover:border-red-700/60 hover:text-red-300 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:opacity-50"
      >
        {isSigningOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5 shrink-0" />}
        <span>{isSigningOut ? t.auth.signingOut : t.auth.signOut}</span>
      </button>
    </div>
  );
}
