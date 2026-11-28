import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  isSigningOut: boolean;
  authErrorCode: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

async function syncAuthenticatedUserProfile(currentUser: User): Promise<void> {
  if (!currentUser.emailVerified || !currentUser.email) {
    return;
  }

  const uid = currentUser.uid;
  const displayName = (currentUser.displayName || currentUser.email.split('@')[0] || 'Developer').slice(0, 120);
  const safePhotoUrl =
    currentUser.photoURL && currentUser.photoURL.length <= 512 ? currentUser.photoURL : undefined;

  const publicPath = `users/${uid}`;
  const publicRef = doc(db, 'users', uid);

  let publicExists = false;
  try {
    const snap = await getDoc(publicRef);
    publicExists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, publicPath);
  }

  try {
    if (!publicExists) {
      await setDoc(publicRef, {
        uid,
        displayName,
        ...(safePhotoUrl ? { photoUrl: safePhotoUrl } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(publicRef, {
        displayName,
        ...(safePhotoUrl ? { photoUrl: safePhotoUrl } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, publicExists ? OperationType.UPDATE : OperationType.CREATE, publicPath);
  }

  const privatePath = `users/${uid}/private/info`;
  const privateRef = doc(db, 'users', uid, 'private', 'info');

  let privateExists = false;
  try {
    const privateSnap = await getDoc(privateRef);
    privateExists = privateSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privatePath);
  }

  try {
    const safeEmail = currentUser.email.slice(0, 254);
    if (!privateExists) {
      await setDoc(privateRef, {
        uid,
        email: safeEmail,
        providerId: 'google.com',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: safeEmail,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, privateExists ? OperationType.UPDATE : OperationType.CREATE, privatePath);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        void syncAuthenticatedUserProfile(currentUser).catch(() => {
          // Structured context already surfaced via FirestoreErrorInfo handler if permission rules fail
        });
      }
    });
    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthErrorCode(null);
    setIsSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      const code = typeof err?.code === 'string' ? err.code : 'auth/unknown';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        setAuthErrorCode(code);
      }
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthErrorCode(null);
    setIsSigningOut(true);
    try {
      await signOut(auth);
    } catch (err: any) {
      const code = typeof err?.code === 'string' ? err.code : 'auth/signout-failed';
      setAuthErrorCode(code);
    } finally {
      setIsSigningOut(false);
    }
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthErrorCode(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isSigningIn,
        isSigningOut,
        authErrorCode,
        signInWithGoogle,
        signOutUser,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
