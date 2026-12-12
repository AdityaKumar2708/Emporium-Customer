
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

import {
  getFunctions,
  connectFunctionsEmulator
} from 'firebase/functions';

const firebaseConfig = {
  apiKey: "AIzaSyAmEUGcmfP6KLdGpY2skVgV5_R52-rVIOY",
  authDomain: "justemporium-cfc87.firebaseapp.com",
  projectId: "justemporium-cfc87",
  storageBucket: "justemporium-cfc87.firebasestorage.app",
  messagingSenderId: "245270260019",
  appId: "1:245270260019:web:622531c73d93288580f646",
  measurementId: "G-R5RB51N1KS"
};

export const firebaseApp = initializeApp(firebaseConfig);

export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
export const storage = getStorage(firebaseApp);

export const functions = getFunctions(firebaseApp, 'us-central1');

// Connect to local emulators during local development.
if (
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1', '10.143.157.94'].includes(
    window.location.hostname
  )
) {
  const emulatorHost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
      ? '127.0.0.1'
      : '10.143.157.94';

  connectFunctionsEmulator(functions, emulatorHost, 5001);
}