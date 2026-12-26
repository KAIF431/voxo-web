// Firebase v10 Modular SDK Setup for Voxo (Auth + Firestore)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  signOut as fbSignOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  getDatabase,
  ref as rtdbRef,
  get as rtdbGet,
  push as rtdbPush,
  set as rtdbSet,
  update as rtdbUpdate,
  remove as rtdbRemove,
  onValue as rtdbOnValue,
  onDisconnect as rtdbOnDisconnect,
  serverTimestamp as rtdbServerTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { firebaseConfig } from './firebase-config.js?v=57';

// One-time cleanup of any stuck Firestore IndexedDB queue from v41 or earlier
try {
  if (!localStorage.getItem('voxo_idb_cleaned_v43') && indexedDB?.databases) {
    indexedDB.databases().then((dbs) => {
      dbs.forEach((info) => {
        if (info?.name && info.name.startsWith('firestore/')) {
          indexedDB.deleteDatabase(info.name);
        }
      });
      localStorage.setItem('voxo_idb_cleaned_v43', '1');
    }).catch(() => {});
  }
} catch {}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// Keep session across mobile PWA swipe-close (Incognito & other devices remain isolated)
setPersistence(auth, browserLocalPersistence).catch(() => {});
const db = initializeFirestore(app, {
  experimentalForceLongPolling: true
});
const rtdb = getDatabase(app);

export {
  app,
  auth,
  db,
  rtdb,
  rtdbRef,
  rtdbGet,
  rtdbPush,
  rtdbSet,
  rtdbUpdate,
  rtdbRemove,
  rtdbOnValue,
  rtdbOnDisconnect,
  rtdbServerTimestamp,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  fbSignOut,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  arrayUnion
};
