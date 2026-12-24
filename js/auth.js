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

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

export function normalizeUsername(raw) {
  return String(raw || '').trim();
}

export function getChatId(uid1, uid2) {
  return [uid1, uid2].sort().join('_');
}

export const customAuth = {
  getCurrentUser: () => auth.currentUser,

  signIn: async (rawUsername, password) => {
    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3-20 chars (letters, numbers, underscore).');
    }
    const email = `${username.toLowerCase()}@voxo.io`;
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        username: user.displayName || username,
        usernameLower: username.toLowerCase(),
        isOnline: true,
        lastSeen: serverTimestamp()
      }, { merge: true });
      return user;
    } catch (err) {
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        throw new Error('Invalid username or password.');
      }
      throw err;
    }
  },

  signUp: async () => {
    throw new Error('Registration is locked. Private 1-to-1 access only.');
  },

  signOut: async () => {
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
