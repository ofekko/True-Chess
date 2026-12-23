import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signOut,
  onAuthStateChanged,
  type Auth,
  type User,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

export interface FirebaseBundle {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let cachedBundle: FirebaseBundle | null = null;

export function getFirebaseBundle(): FirebaseBundle {
  if (cachedBundle) return cachedBundle;
  const app = getApps().length > 0 ? getApp() : initializeApp({
    apiKey: firebaseAppletConfig.apiKey,
    authDomain: firebaseAppletConfig.authDomain,
    projectId: firebaseAppletConfig.projectId,
    storageBucket: firebaseAppletConfig.storageBucket,
    messagingSenderId: firebaseAppletConfig.messagingSenderId,
    appId: firebaseAppletConfig.appId,
  });
  const auth = getAuth(app);
  const databaseId = firebaseAppletConfig.firestoreDatabaseId || '(default)';
  const db = getFirestore(app, databaseId);
  cachedBundle = { app, auth, db };
  return cachedBundle;
}

export async function signInWithGoogleAccount(): Promise<User> {
  const { auth } = getFirebaseBundle();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

let pendingAnonSignIn: Promise<User> | null = null;

/**
 * Returns the current user (Google or anonymous guest). If nobody is signed in,
 * signs in anonymously. Concurrent callers share one in-flight sign-in so they
 * never create two anonymous accounts.
 */
export async function ensureSignedInUser(): Promise<User> {
  const { auth } = getFirebaseBundle();
  // Wait for the persisted session (if any) to be restored before deciding nobody is signed in.
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  if (!pendingAnonSignIn) {
    pendingAnonSignIn = signInAnonymously(auth)
      .then((cred) => cred.user)
      .finally(() => {
        pendingAnonSignIn = null;
      });
  }
  return pendingAnonSignIn;
}

export async function signOutAccount(): Promise<void> {
  const { auth } = getFirebaseBundle();
  await signOut(auth);
}

export function subscribeAuthState(callback: (user: User | null) => void): () => void {
  const { auth } = getFirebaseBundle();
  return onAuthStateChanged(auth, callback);
}
