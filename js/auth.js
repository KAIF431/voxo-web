// Hardened Auth Module for Voxo (No 2FA; TelecomHub-grade session, brute-force lock, force-logout epoch)
import {
  auth,
  db,
  rtdb,
  rtdbRef,
  rtdbSet,
  rtdbUpdate,
  rtdbOnDisconnect,
  rtdbServerTimestamp,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  fbSignOut,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp
} from './firebase.js?v=80';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const STRONG_PASS_RE = /^(?=.*[A-Za-z])(?=.*\d).{8,50}$/;
const INVITE_SHA256 = '88473ceada18624117f0bd62300ac7cd20f5168d3b151ff8a19a0548b946e6e6';

const SESSION_META_KEY = 'voxo_session_meta';
const IDLE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours idle timeout
const ABS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours max session
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000; // 5 min brute-force lockout

export function normalizeUsername(raw) {
  return String(raw || '').trim();
}

export function getChatId(uid1, uid2) {
  return [uid1, uid2].sort().join('_');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getUaFingerprint() {
  return navigator.userAgent.slice(0, 80);
}

function getLockState(unameLower) {
  try {
    const raw = localStorage.getItem(`voxo_lock_${unameLower}`);
    return raw ? JSON.parse(raw) : { fails: 0, until: 0 };
  } catch {
    return { fails: 0, until: 0 };
  }
}

function recordFail(unameLower) {
  const st = getLockState(unameLower);
  const fails = (st.fails || 0) + 1;
  const until = fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0;
  try {
    localStorage.setItem(`voxo_lock_${unameLower}`, JSON.stringify({ fails, until }));
  } catch {}
  return { fails, until };
}

function clearFails(unameLower) {
  try { localStorage.removeItem(`voxo_lock_${unameLower}`); } catch {}
}

export const customAuth = {
  getCurrentUser: () => auth.currentUser,

  signIn: async (rawUsername, password) => {
    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3-20 chars (letters, numbers, underscore).');
    }
    if (!password) {
      throw new Error('Password is required.');
    }

    const unameLower = username.toLowerCase();
    const lock = getLockState(unameLower);
    if (lock.until && Date.now() < lock.until) {
      const secs = Math.ceil((lock.until - Date.now()) / 1000);
      throw new Error(`Too many failed attempts. Try again in ${secs}s.`);
    }

    const email = `${unameLower}@voxo.io`;
    const now = Date.now();
    localStorage.setItem(SESSION_META_KEY, JSON.stringify({
      uid: 'pending',
      issuedAt: now,
      lastActive: now,
      ua: getUaFingerprint()
    }));

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      clearFails(unameLower);

      localStorage.setItem(SESSION_META_KEY, JSON.stringify({
        uid: user.uid,
        issuedAt: now,
        lastActive: now,
        ua: getUaFingerprint()
      }));

      setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        username: user.displayName || username,
        usernameLower: unameLower,
        isOnline: true,
        lastSeen: serverTimestamp()
      }, { merge: true }).catch(() => {});

      return user;
    } catch (err) {
      localStorage.removeItem(SESSION_META_KEY);
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password') {
        const st = recordFail(unameLower);
        const rem = Math.max(0, MAX_FAILS - st.fails);
        throw new Error(rem > 0 ? `Invalid username or password (${rem} attempts left).` : 'Account locked for 5 minutes due to failed attempts.');
      }
      throw err;
    }
  },

  signUp: async (rawUsername, password, inviteCode = '') => {
    const codeHash = await sha256Hex(String(inviteCode || '').trim().toUpperCase());
    if (codeHash !== INVITE_SHA256) {
      throw new Error('Invalid Invite Code.');
    }

    const username = normalizeUsername(rawUsername);
    if (!USERNAME_RE.test(username)) {
      throw new Error('Username must be 3-20 chars (letters, numbers, underscore).');
    }
    if (!STRONG_PASS_RE.test(password || '')) {
      throw new Error('Password must be 8+ chars with at least 1 letter & 1 number.');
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
    localStorage.setItem(SESSION_META_KEY, JSON.stringify({
      uid: 'pending',
      issuedAt: now,
      lastActive: now,
      ua: getUaFingerprint()
    }));

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      const user = cred.user;
      try {
        await rtdbSet(rtdbRef(rtdb, `members/${user.uid}`), codeHash);
      } catch {
        await user.delete().catch(() => {});
        throw new Error('Invalid Invite Code.');
      }
      localStorage.setItem(SESSION_META_KEY, JSON.stringify({
        uid: user.uid,
        issuedAt: now,
        lastActive: now,
        ua: getUaFingerprint()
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
        notBefore: 0,
        createdAt: serverTimestamp(),
        lastSeen: serverTimestamp()
      }).catch(() => {});

      return user;
    } catch (err) {
      localStorage.removeItem(SESSION_META_KEY);
      if (err.code === 'auth/email-already-in-use') {
        throw new Error('Username already taken.');
      }
      throw err;
    }
  },

  validateSessionTimeout: (touch = false) => {
    try {
      const raw = localStorage.getItem(SESSION_META_KEY);
      if (!raw) return false;
      const meta = JSON.parse(raw);
      const now = Date.now();
      if (meta.ua && meta.ua !== getUaFingerprint()) {
        localStorage.removeItem(SESSION_META_KEY);
        return false;
      }
      if (now - meta.issuedAt > ABS_TTL_MS || now - meta.lastActive > IDLE_TTL_MS) {
        localStorage.removeItem(SESSION_META_KEY);
        return false;
      }
      if (touch) {
        meta.lastActive = now;
        localStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
      }
      return true;
    } catch {
      return false;
    }
  },

  touchSessionActivity: () => {
    const now = Date.now();
    if (customAuth._lastTouch && now - customAuth._lastTouch < 30000) return;
    customAuth._lastTouch = now;
    customAuth.validateSessionTimeout(true);
  },

  getSessionIssuedAt: () => {
    try {
      const raw = localStorage.getItem(SESSION_META_KEY);
      return raw ? Number(JSON.parse(raw).issuedAt || 0) : 0;
    } catch {
      return 0;
    }
  },

  forceLogoutAllDevices: async () => {
    const user = auth.currentUser;
    if (!user) return;
    await Promise.race([
      Promise.all([
        updateDoc(doc(db, 'users', user.uid), {
          notBefore: Date.now() + 500
        }),
        rtdbSet(rtdbRef(rtdb, `notBefore/${user.uid}`), rtdbServerTimestamp())
      ]),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Network timeout while revoking other devices.')), 4000))
    ]).catch((err) => {
      throw err;
    });
    customAuth.updateOnlineStatus(false);
    localStorage.removeItem(SESSION_META_KEY);
    await fbSignOut(auth);
  },

  changePassword: async (currentPass, newPass) => {
    const user = auth.currentUser;
    if (!user || !user.email) throw new Error('Not signed in.');
    if (!STRONG_PASS_RE.test(newPass || '')) {
      throw new Error('New password must be 8+ chars with at least 1 letter & 1 number.');
    }
    const cred = EmailAuthProvider.credential(user.email, currentPass);
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPass);
  },

  signOut: async () => {
    localStorage.removeItem(SESSION_META_KEY);
    customAuth.updateOnlineStatus(false);
    await fbSignOut(auth);
  },

  _getPresenceSessionId: () => {
    try {
      let sid = sessionStorage.getItem('voxo_pres_sid');
      if (!sid) {
        sid = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        sessionStorage.setItem('voxo_pres_sid', sid);
      }
      return sid;
    } catch {
      return customAuth._fallbackSid || (customAuth._fallbackSid = `s_${Date.now().toString(36)}`);
    }
  },

  updateOnlineStatus: (isOnline) => {
    const user = auth.currentUser;
    if (!user) return;
    const next = Boolean(isOnline);
    if (!next && customAuth._lastOnlineState === false) return;
    customAuth._lastOnlineState = next;
    const sid = customAuth._getPresenceSessionId();
    const rootPresRef = rtdbRef(rtdb, `presence/${user.uid}`);
    const presRef = rtdbRef(rtdb, `presence/${user.uid}/${sid}`);
    if (next) {
      rtdbOnDisconnect(presRef).set({
        isOnline: false,
        lastSeen: rtdbServerTimestamp()
      }).catch(() => {});
    } else {
      rtdbOnDisconnect(presRef).cancel().catch(() => {});
    }
    rtdbUpdate(rootPresRef, {
      isOnline: null,
      lastSeen: null,
      [sid]: {
        isOnline: next,
        lastSeen: rtdbServerTimestamp()
      }
    }).catch(() => {});
  }
};
