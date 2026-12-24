// Auth Module for Voxo (username@voxo.io mapping + UID-keyed Firestore)
import {
  auth,
  db,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  fbSignOut,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp
} from './firebase.js';

import { verifyTotp } from './totp.js';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const SESSION_META_KEY = 'voxo_session_meta';
const IDLE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours (same as TelecomHub)
const ABS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (same as TelecomHub)

export function normalizeUsername(raw) {
  return String(raw || '').trim();
}

export function getChatId(uid1, uid2) {
  return [uid1, uid2].sort().join('_');
}

export const customAuth = {
  getCurrentUser: () => auth.currentUser,

  signIn: async (rawUsername, password, totpCode = '') => {
    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3-20 chars (letters, numbers, underscore).');
    }
    const email = `${username.toLowerCase()}@voxo.io`;
    const now = Date.now();
    // Set pending session marker BEFORE signInWithEmailAndPassword so onAuthStateChanged doesn't race
    sessionStorage.setItem(SESSION_META_KEY, JSON.stringify({
      uid: 'pending',
      issuedAt: now,
      lastActive: now
    }));
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      sessionStorage.setItem(SESSION_META_KEY, JSON.stringify({
        uid: user.uid,
        issuedAt: now,
        lastActive: now
      }));

      let userData = {};
      try {
        const userSnap = await getDoc(doc(db, 'users', user.uid));
        userData = userSnap.exists() ? userSnap.data() : {};
      } catch {
        userData = {};
      }

      if (userData.totpEnabled && userData.totpSecret) {
        if (!totpCode) {
          sessionStorage.removeItem(SESSION_META_KEY);
          await fbSignOut(auth);
          const err = new Error('Enter your 6-digit Authy 2FA code.');
          err.needsTotp = true;
          throw err;
        }
        const ok = await verifyTotp(userData.totpSecret, totpCode);
        if (!ok) {
          sessionStorage.removeItem(SESSION_META_KEY);
          await fbSignOut(auth);
          const err = new Error('Invalid 2FA code. Try again.');
          err.needsTotp = true;
          throw err;
        }
      }

      setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        username: user.displayName || username,
        usernameLower: username.toLowerCase(),
        isOnline: true,
        lastSeen: serverTimestamp()
      }, { merge: true }).catch(() => {});
      return user;
    } catch (err) {
      sessionStorage.removeItem(SESSION_META_KEY);
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        throw new Error('Invalid username or password.');
      }
      throw err;
    }
  },

  validateSessionTimeout: () => {
    try {
      const raw = sessionStorage.getItem(SESSION_META_KEY);
      if (!raw) return false;
      const meta = JSON.parse(raw);
      const now = Date.now();
      if (now - meta.issuedAt > ABS_TTL_MS || now - meta.lastActive > IDLE_TTL_MS) {
        sessionStorage.removeItem(SESSION_META_KEY);
        return false;
      }
      meta.lastActive = now;
      sessionStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
      return true;
    } catch {
      return false;
    }
  },

  signUp: async (rawUsername, password, inviteCode = '') => {
    if (String(inviteCode || '').trim().toUpperCase() !== 'KAIF-VOXO') {
      throw new Error('Invalid Invite Code.');
    }
    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3-20 chars (letters, numbers, underscore).');
    }
    if (!password || password.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    const unameLower = username.toLowerCase();
    const unameRef = doc(db, 'usernames', unameLower);
    try {
      const existing = await getDoc(unameRef);
      if (existing.exists()) {
        throw new Error('Username already taken.');
      }
    } catch (e) {
      if (e.message === 'Username already taken.') throw e;
    }

    const email = `${unameLower}@voxo.io`;
    const now = Date.now();
    sessionStorage.setItem(SESSION_META_KEY, JSON.stringify({
      uid: 'pending',
      issuedAt: now,
      lastActive: now
    }));

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      sessionStorage.setItem(SESSION_META_KEY, JSON.stringify({
        uid: user.uid,
        issuedAt: now,
        lastActive: now
      }));

      await updateProfile(user, { displayName: username });

      await setDoc(unameRef, {
        uid: user.uid,
        username,
        createdAt: serverTimestamp()
      }).catch(() => {});

      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        username,
        usernameLower: unameLower,
        isOnline: true,
        createdAt: serverTimestamp(),
        lastSeen: serverTimestamp()
      }).catch(() => {});

      return user;
    } catch (err) {
      sessionStorage.removeItem(SESSION_META_KEY);
      if (err.code === 'auth/email-already-in-use') {
        throw new Error('Username already taken.');
      }
      throw err;
    }
  },

  signOut: async () => {
    sessionStorage.removeItem(SESSION_META_KEY);
    const user = auth.currentUser;
    if (user) {
      await updateDoc(doc(db, 'users', user.uid), {
        isOnline: false,
        lastSeen: serverTimestamp()
      }).catch(() => {});
    }
    await fbSignOut(auth);
  },

  updateOnlineStatus: (isOnline) => {
    const user = auth.currentUser;
    if (!user) return;
    updateDoc(doc(db, 'users', user.uid), {
      isOnline: Boolean(isOnline),
      lastSeen: serverTimestamp()
    }).catch(() => {});
  }
};
