import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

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