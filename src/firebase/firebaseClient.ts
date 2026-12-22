import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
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

export async function signOutAccount(): Promise<void> {
  const { auth } = getFirebaseBundle();
  await signOut(auth);
}

export function subscribeAuthState(callback: (user: User | null) => void): () => void {
  const { auth } = getFirebaseBundle();
  return onAuthStateChanged(auth, callback);
}
