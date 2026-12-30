// Real-Time 1-to-1 Chat Engine for Voxo
import {
  auth,
  db,
  updateProfile,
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
} from './firebase.js?v=91';
import { cloudinaryConfig, pushConfig } from './firebase-config.js?v=91';
import { customAuth, getChatId } from './auth.js?v=91';

const STICKER_PACK = [
  { id: 'stk_love', art: '❤️‍🔥', label: 'Love' },
  { id: 'stk_rose', art: '🌹', label: 'Rose' },
  { id: 'stk_hug', art: '🫂', label: 'Hug' },
  { id: 'stk_laugh', art: '😂', label: 'Haha' },
  { id: 'stk_clap', art: '👏', label: 'Bravo' },
  { id: 'stk_fire', art: '🔥', label: 'Fire' },
  { id: 'stk_sparkles', art: '✨', label: 'Magic' },
  { id: 'stk_moon', art: '🌙', label: 'Good Night' },
  { id: 'stk_coffee', art: '☕', label: 'Chai/Coffee' },
  { id: 'stk_ok', art: '👌', label: 'Perfect' },
  { id: 'stk_celebrate', art: '🥳', label: 'Party' },
  { id: 'stk_heart_hands', art: '🫶', label: 'Always' }
];

function hasUid(val, uid) {
  if (!val || !uid) return false;
  return Array.isArray(val) ? val.includes(uid) : Boolean(val[uid]);
}

function summarizePresence(pData) {
  if (!pData || typeof pData !== 'object') return { isOnline: false, lastSeen: 0 };
  const now = Date.now();
  const FRESH_MS = 65000;
  const sessions = [];
  if (typeof pData.isOnline === 'boolean' || typeof pData.lastSeen === 'number') {
    sessions.push({ isOnline: Boolean(pData.isOnline), lastSeen: Number(pData.lastSeen || 0) });
  }
  Object.values(pData).forEach((v) => {
    if (v && typeof v === 'object' && ('isOnline' in v || 'lastSeen' in v)) {
      sessions.push({ isOnline: Boolean(v.isOnline), lastSeen: Number(v.lastSeen || 0) });
    }
  });
  let anyOnline = false;
  let maxLastSeen = 0;
  sessions.forEach((s) => {
    if (s.lastSeen > maxLastSeen) maxLastSeen = s.lastSeen;
    if (s.isOnline && (s.lastSeen === 0 || (now - s.lastSeen < FRESH_MS))) {
      anyOnline = true;
    }
  });
  return { isOnline: anyOnline, lastSeen: maxLastSeen };
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  const n = new Date(ts).getTime();
  return Number.isFinite(n) ? n : 0;
}

const MAX_MEDIA_BYTES = 50 * 1024 * 1024; // Strict 50MB limit

const EMOJI_DATA = {
  smileys: ['😀','😃','😄','😁','😅','😂','🤣','😊','😇','🙂','😉','😍','🥰','😘','😋','😜','🤪','😎','🤩','🥳','😏','😔','😢','😭','😡','🤯','🤔','🤫','😴'],
  gestures: ['👍','👎','👌','✌️','🤞','🤟','🤘','👏','🙌','🤝','🙏','💪','👋','🫶'],
  hearts: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','💔','❣️','💕','💞','💓','💖','✨','🔥'],
  objects: ['🎉','🎊','🎁','🎈','📸','🎥','🎵','🎶','📌','✅','⚡','💡','🚀','⭐']
};

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

function isAllowedMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return (
    url.startsWith(`https://res.cloudinary.com/${cloudinaryConfig.cloudName}/`) ||
    url.startsWith('https://firebasestorage.googleapis.com/')
  );
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.remove('hidden');
  if (typeof toast.showPopover === 'function') {
    try { toast.showPopover(); } catch {}
  } else {
    const openDlg = document.querySelector('dialog[open]');
    const host = openDlg || document.body;
    if (toast.parentElement !== host) host.appendChild(toast);
  }
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toast.classList.add('hidden');
    if (typeof toast.hidePopover === 'function') {
      try { toast.hidePopover(); } catch {}
    } else if (toast.parentElement !== document.body) {
      document.body.appendChild(toast);
    }
  }, 2800);
}

const chatEngine = {
  currentUser: null,
  currentPeer: null,
  currentChatId: null,
  messages: [],
  peers: [],
  groups: [],
  replyTo: null,
  editingMsgId: null,
  activeContextMsgId: null,
  unsubUsers: null,
  unsubRequests: null,
  unsubSelf: null,
  unsubChat: null,
  unsubMessages: null,
  typingTimer: null,
  initialLoaded: false,
  firstRenderForChat: false,
  knownMsgIds: new Set(),
  renderedMsgIds: new Set(),
  unreadCount: 0,
  sidebarSearch: '',
  chatUnreadMap: {},
  chatInitialLoaded: false,
  knownLastMsgMap: {},
  pendingMediaFile: null,
  presenceTimer: null,
  sidebarTab: 'all',
  userPrefs: {
    pinnedChats: {},
    starredMessages: {},
    manualUnread: {},
    autoClearClipboard: false,
    mutedChats: {},
    chatThemes: {},
    scheduledMessages: {}
  },
  myProfile: { dpUrl: '', dpPrivacy: 'all' },

  setAvatarContent(el, name, dpUrl, dpPrivacy) {
    if (!el) return;
    const initial = (name || 'U').charAt(0).toUpperCase();
    const canShow = Boolean(dpUrl && isAllowedMediaUrl(dpUrl) && dpPrivacy !== 'nobody');
    if (canShow) {
      el.innerHTML = '';
      const img = document.createElement('img');
      img.className = 'avatar-img';
      img.src = dpUrl;
      img.alt = name || 'User';
      img.onerror = () => { el.textContent = initial; };
      el.appendChild(img);
    } else {
      el.textContent = initial;
    }
  },

  init() {
    this.bindUIEvents();
    this.renderEmojiGrid('smileys');
  },

  showScreen(screenId) {
    document.getElementById('boot-splash')?.classList.add('hidden');
    ['auth-screen', 'register-screen', 'chat-screen'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', id !== screenId);
    });
  },

  onUserSignedIn(user) {
    this.currentUser = user;
    this._peersLoaded = false;
    this.sidebarSearch = '';
    const sInput = document.getElementById('sidebar-search-input');
    if (sInput) sInput.value = '';
    this.showScreen('chat-screen');
    this.closeChat();
    customAuth.updateOnlineStatus(!document.hidden && navigator.onLine);

    const myName = user.displayName || 'User';
    const myNameEl = document.getElementById('my-name');
    const myAvatarEl = document.getElementById('my-avatar');
    if (myNameEl) myNameEl.textContent = myName;
    if (myAvatarEl) myAvatarEl.textContent = myName.charAt(0).toUpperCase();

    this.peerAliases = {};
    this._clearedAtMap = {};
    this._rtMetaByChatId = {};
    try {
      this.knownLastMsgMap = JSON.parse(localStorage.getItem(`voxo_notif_ts_${user.uid}`) || '{}');
    } catch { this.knownLastMsgMap = {}; }
    try {
      this._localReadTs = JSON.parse(localStorage.getItem(`voxo_read_ts_${user.uid}`) || '{}');
    } catch { this._localReadTs = {}; }
    try {
      const cachedPrefs = JSON.parse(localStorage.getItem(`voxo_user_prefs_${user.uid}`) || 'null');
      if (cachedPrefs && typeof cachedPrefs === 'object') {
        this.userPrefs = {
          pinnedChats: cachedPrefs.pinnedChats || {},
          starredMessages: cachedPrefs.starredMessages || {},
          manualUnread: cachedPrefs.manualUnread || {},
          autoClearClipboard: Boolean(cachedPrefs.autoClearClipboard),
          mutedChats: cachedPrefs.mutedChats || {},
          chatThemes: cachedPrefs.chatThemes || {},
          scheduledMessages: cachedPrefs.scheduledMessages || {}
        };
      }
    } catch {}
    try {
      const cachedPeers = JSON.parse(localStorage.getItem(`voxo_peers_cache_${user.uid}`) || '[]');
      if (Array.isArray(cachedPeers) && cachedPeers.length > 0) {
        this.peers = cachedPeers.map((p) => ({
          ...p,
          _rtMetaAt: Number(p._rtMetaAt || toMillis(p.lastMessageTime) || 0)
        }));
        this._peersLoaded = true;
        this.renderSidebarPeers();
      }
    } catch {}
    this.listenPeers();
    this.listenUserGroups();
    this.listenPeerAliases();
    this.listenClearedChats();
    this.listenUserPrefs();
    this.listenSelfProfile();
    this.listenChatRequests();
    this.listenSelfSecurity();
    this.startScheduleChecker();
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      this.registerWebPush();
    }
  },

  startScheduleChecker() {
    clearInterval(this._scheduleTimer);
    this._scheduleTimer = setInterval(() => this.processScheduledMessages(), 10000);
  },

  async processScheduledMessages() {
    const me = this.currentUser;
    const items = this.userPrefs?.scheduledMessages || {};
    if (!me) return;
    const now = Date.now();
    for (const [id, item] of Object.entries(items)) {
      if (!item || Number(item.sendAt) > now) continue;
      try {
        await rtdbRemove(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/scheduledMessages/${id}`));
        const myName = me.displayName || 'User';
        await Promise.all([
          rtdbPush(rtdbRef(rtdb, `rtMessages/${item.chatId}`), {
            senderId: me.uid,
            senderName: myName,
            text: item.text,
            type: 'text',
            timestamp: rtdbServerTimestamp(),
            clientTime: Date.now(),
            readBy: { [me.uid]: true },
            reactions: {},
            pinned: false,
            deleted: false,
            edited: false
          }),
          rtdbSet(rtdbRef(rtdb, `rtChatMeta/${item.chatId}`), {
            lastMessage: item.text,
            lastMessageSender: me.uid,
            lastMessageReadBy: { [me.uid]: true },
            lastMessageDeliveredTo: {},
            lastMessageTime: rtdbServerTimestamp()
          })
        ]);
        showToast('Scheduled message sent!');
      } catch {}
    }
  },

  listenUserPrefs() {
    if (this.unsubUserPrefs) this.unsubUserPrefs();
    const me = this.currentUser;
    if (!me) return;
    this.unsubUserPrefs = rtdbOnValue(rtdbRef(rtdb, `rtUserPrefs/${me.uid}`), (snap) => {
      const val = snap.val() || {};
      this.userPrefs = {
        pinnedChats: val.pinnedChats || {},
        starredMessages: val.starredMessages || {},
        manualUnread: val.manualUnread || {},
        autoClearClipboard: Boolean(val.autoClearClipboard),
        mutedChats: val.mutedChats || {},
        chatThemes: val.chatThemes || {},
        scheduledMessages: val.scheduledMessages || {}
      };
      try {
        localStorage.setItem(`voxo_user_prefs_${me.uid}`, JSON.stringify(this.userPrefs));
      } catch {}
      const chk = document.getElementById('auto-clear-clipboard-chk');
      if (chk) chk.checked = this.userPrefs.autoClearClipboard;
      this.applyChatTheme(this.currentChatId);
      this.updatePinChatButton();
      this.renderSidebarPeers();
      if (this.currentChatId && this.messages.length) this.renderMessages();
      if (!document.getElementById('chat-info-panel')?.classList.contains('hidden')) {
        this.renderChatInfoPanel();
      }
      this.renderWelcomeOnlineChips();
    });
  },

  listenSelfProfile() {
    if (this.unsubSelfProfile) this.unsubSelfProfile();
    const me = this.currentUser;
    if (!me) return;
    this.unsubSelfProfile = rtdbOnValue(rtdbRef(rtdb, `rtProfiles/${me.uid}`), (snap) => {
      const val = snap.val() || {};
      this.myProfile = {
        dpUrl: val.dpUrl || '',
        dpPrivacy: val.dpPrivacy || 'all',
        bio: val.bio || ''
      };
      const myName = me.displayName || 'User';
      this.setAvatarContent(document.getElementById('my-avatar'), myName, this.myProfile.dpUrl, 'all');
      this.setAvatarContent(document.getElementById('my-dp-preview'), myName, this.myProfile.dpUrl, 'all');
      const sel = document.getElementById('dp-privacy-select');
      if (sel) sel.value = this.myProfile.dpPrivacy;
      const bioEl = document.getElementById('my-bio-input');
      if (bioEl && document.activeElement !== bioEl) bioEl.value = this.myProfile.bio;
    });
  },

  listenClearedChats() {
    if (this.unsubClearedAll) this.unsubClearedAll();
    const me = this.currentUser;
    if (!me) return;
    this.unsubClearedAll = rtdbOnValue(rtdbRef(rtdb, `rtClearedAt/${me.uid}`), (snap) => {
      this._clearedAtMap = snap.val() || {};
      this.renderSidebarPeers();
    });
  },

  getPeerName(peer) {
    if (!peer) return 'Partner';
    return (this.peerAliases && this.peerAliases[peer.uid]) || peer.displayName || peer.username || 'Partner';
  },

  listenPeerAliases() {
    if (this.unsubAliases) this.unsubAliases();
    const me = this.currentUser;
    if (!me) return;
    this.unsubAliases = rtdbOnValue(rtdbRef(rtdb, `rtAliases/${me.uid}`), (snap) => {
      this.peerAliases = snap.val() || {};
      this.renderSidebarPeers();
      if (this.currentPeer) this.updatePeerHeader(this.currentPeer);
    });
  },

  listenSelfSecurity() {
    if (this.unsubSelf) this.unsubSelf();
    if (this.unsubSelfRtdb) this.unsubSelfRtdb();
    const me = this.currentUser;
    if (!me) return;
    this.unsubSelf = onSnapshot(doc(db, 'users', me.uid), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.disabled) {
        showToast('Account disabled.');
        customAuth.signOut();
        return;
      }
      const notBefore = Number(data.notBefore || 0);
      const issuedAt = customAuth.getSessionIssuedAt();
      if (notBefore > 0 && issuedAt > 0 && issuedAt < notBefore) {
        showToast('Session revoked from another device.');
        customAuth.signOut();
      }
    });
    this.unsubSelfRtdb = rtdbOnValue(rtdbRef(rtdb, `notBefore/${me.uid}`), (snap) => {
      const nb = Number(snap.val() || 0);
      const issuedAt = customAuth.getSessionIssuedAt();
      if (nb > 0 && issuedAt > 0 && issuedAt < nb) {
        showToast('Session revoked from another device.');
        customAuth.signOut();
      }
    });
  },

  onUserSignedOut() {
    this.currentUser = null;
    this.currentPeer = null;
    this.currentChatId = null;
    this.messages = [];
    this.peers = [];
    this.groups = [];
    this._fsPeers = [];
    this._rtPeers = [];
    this._fsReqs = [];
    this._rtReqs = [];
    this._rtSentReqs = [];
    this._lastIncomingReqs = [];
    this.chatUnreadMap = {};
    this.knownLastMsgMap = {};
    this._localReadTs = {};
    this._rtMetaByChatId = {};
    this.peerAliases = {};
    this.unreadCount = 0;
    this.chatInitialLoaded = false;
    this._peersLoaded = false;
    this._clearedAtMap = {};
    this.sidebarTab = 'all';
    this.userPrefs = { pinnedChats: {}, starredMessages: {}, manualUnread: {}, autoClearClipboard: false, mutedChats: {}, chatThemes: {}, scheduledMessages: {} };
    this.myProfile = { dpUrl: '', dpPrivacy: 'all' };
    clearInterval(this._scheduleTimer);
    document.getElementById('chat-info-panel')?.classList.add('hidden');
    this.clearReplyOrEdit();
    this.cleanupListeners();
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    const chatList = document.getElementById('sidebar-chats-list');
    if (chatList) chatList.innerHTML = '';
    const reqList = document.getElementById('sidebar-requests');
    if (reqList) { reqList.innerHTML = ''; reqList.classList.add('hidden'); }
    const msgList = document.getElementById('messages-list');
    if (msgList) msgList.innerHTML = '';
    document.title = 'Voxo — Private Chat';
    this.updateAppAndFaviconBadge(0);
    this.showScreen('auth-screen');
  },

  cleanupListeners() {
    if (this.unsubUsers) { this.unsubUsers(); this.unsubUsers = null; }
    if (this.unsubAliases) { this.unsubAliases(); this.unsubAliases = null; }
    if (this.unsubClearedAll) { this.unsubClearedAll(); this.unsubClearedAll = null; }
    if (this.unsubUserPrefs) { this.unsubUserPrefs(); this.unsubUserPrefs = null; }
    if (this.unsubSelfProfile) { this.unsubSelfProfile(); this.unsubSelfProfile = null; }
    if (this.unsubUserGroups) { this.unsubUserGroups(); this.unsubUserGroups = null; }
    if (this.unsubSelfRtdb) { this.unsubSelfRtdb(); this.unsubSelfRtdb = null; }
    if (this.unsubChatTheme) { this.unsubChatTheme(); this.unsubChatTheme = null; }
    if (this.groupUnsubs) {
      Object.values(this.groupUnsubs).forEach((fn) => fn());
      this.groupUnsubs = {};
    }
    if (this.unsubRequests) { this.unsubRequests(); this.unsubRequests = null; }
    if (this.unsubSelf) { this.unsubSelf(); this.unsubSelf = null; }
    if (this.unsubChat) { this.unsubChat(); this.unsubChat = null; }
    if (this.unsubMessages) { this.unsubMessages(); this.unsubMessages = null; }
    if (this.peerUnsubs) {
      Object.values(this.peerUnsubs).forEach((u) => u && u());
      this.peerUnsubs = {};
    }
  },

  listenPeers() {
    if (this.unsubUsers) this.unsubUsers();
    if (this.peerUnsubs) {
      Object.values(this.peerUnsubs).forEach((u) => u && u());
      this.peerUnsubs = {};
    }
    const me = this.currentUser;
    if (!me) return;

    // Only load chats where THIS user is a participant (never list unrelated accounts)
    const chatsQ = query(
      collection(db, 'chats'),
      where('participants', 'array-contains', me.uid)
    );

    this.peerUnsubs = this.peerUnsubs || {};
    this._fsPeers = [];
    this._rtPeers = [];
    const attachPeerListeners = (peerUid, chatId, fallbackName) => {
      if (this.peerUnsubs[peerUid]) return;
      const u1 = onSnapshot(doc(db, 'users', peerUid), (uSnap) => {
        if (!uSnap.exists()) return;
        const uData = uSnap.data();
        const idx = this.peers.findIndex((p) => p.uid === peerUid);
        if (idx >= 0) {
          const { isOnline: _igO, lastSeen: _igL, ...profileOnly } = uData;
          this.peers[idx] = { ...this.peers[idx], ...profileOnly };
        }
        this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
        if (this.currentPeer?.uid === peerUid) {
          const { isOnline: _igO, lastSeen: _igL, ...profileOnly } = uData;
          this.currentPeer = { ...this.currentPeer, ...profileOnly };
          this.updatePeerHeader(this.currentPeer);
        }
      });
      const u2 = rtdbOnValue(rtdbRef(rtdb, `presence/${peerUid}`), (pSnap) => {
        const patch = summarizePresence(pSnap.val());
        const idx = this.peers.findIndex((p) => p.uid === peerUid);
        if (idx >= 0) this.peers[idx] = { ...this.peers[idx], ...patch };
        this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
        if (this.currentPeer?.uid === peerUid) {
          this.currentPeer = { ...this.currentPeer, ...patch };
          this.updatePeerHeader(this.currentPeer);
        }
      });
      const u3 = rtdbOnValue(rtdbRef(rtdb, `chatSignals/${chatId}/${peerUid}`), (sSnap) => {
        const sData = sSnap.val() || {};
        const typingTs2 = Number(sData.typing || 0);
        const isTyping2 = typingTs2 > 0 && (Date.now() - typingTs2 < 4500);
        const idx = this.peers.findIndex((p) => p.uid === peerUid);
        if (idx >= 0) this.peers[idx].isTyping = isTyping2;
        this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
      });
      let rtMetaInit = false;
      const u4 = rtdbOnValue(rtdbRef(rtdb, `rtChatMeta/${chatId}`), (mSnap) => {
        const mData = mSnap.val();
        if (!mData) { rtMetaInit = true; return; }
        const rtAt = Number(mData.lastMessageTime || 0);
        const rtSender = mData.lastMessageSender || '';
        const rtDelivered = mData.lastMessageDeliveredTo || {};

        if (rtSender && rtSender !== me.uid && !hasUid(rtDelivered, me.uid)) {
          rtdbUpdate(rtdbRef(rtdb, `rtChatMeta/${chatId}/lastMessageDeliveredTo`), {
            [me.uid]: true
          }).catch(() => {});
        }

        if (rtSender && rtSender === me.uid) {
          delete this.chatUnreadMap[chatId];
        }
        if (rtMetaInit && rtAt > 0) {
          const prevAt = this.knownLastMsgMap[chatId] || 0;
          if (rtAt > prevAt && rtSender && rtSender !== me.uid) {
            if (this.currentChatId !== chatId) {
              this.chatUnreadMap[chatId] = (this.chatUnreadMap[chatId] || 0) + 1;
            }
            if (this.currentChatId !== chatId || document.hidden || !document.hasFocus()) {
              this.notifyIncoming({
                chatId,
                senderName: fallbackName,
                text: mData.lastMessage || 'New message'
              }, true);
            }
          }
        }
        rtMetaInit = true;
        if (rtAt > 0) {
          this.knownLastMsgMap[chatId] = Math.max(this.knownLastMsgMap[chatId] || 0, rtAt);
          try { localStorage.setItem(`voxo_notif_ts_${me.uid}`, JSON.stringify(this.knownLastMsgMap)); } catch {}
        }

        const idx = this.peers.findIndex((p) => p.uid === peerUid);
        const metaPatch = {
          _rtMetaAt: rtAt,
          lastMessage: mData.lastMessage ?? '',
          lastMessageSender: rtSender,
          lastMessageReadBy: mData.lastMessageReadBy || {},
          lastMessageDeliveredTo: rtDelivered,
          lastMessageTime: rtAt || null
        };
        this._rtMetaByChatId = this._rtMetaByChatId || {};
        this._rtMetaByChatId[chatId] = metaPatch;
        if (idx >= 0) {
          const existingAt = toMillis(this.peers[idx].lastMessageTime);
          if (rtAt >= existingAt || mData._cleared) {
            this.peers[idx] = { ...this.peers[idx], ...metaPatch };
            this.renderSidebarPeers();
            this.savePeersCache();
          } else if (mData.lastMessageReadBy) {
            const cur = this.peers[idx].lastMessageReadBy;
            const mergedRead = Array.isArray(cur)
              ? Array.from(new Set([...cur, ...Object.keys(mData.lastMessageReadBy).filter((k) => mData.lastMessageReadBy[k])]))
              : { ...(cur || {}), ...mData.lastMessageReadBy };
            this.peers[idx].lastMessageReadBy = mergedRead;
            this.savePeersCache();
            this.renderSidebarPeers();
          }
          if (this._rtSentReqs?.length) {
            this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
          }
        }
        if (this.currentPeer?.uid === peerUid) {
          const existingAt = toMillis(this.currentPeer.lastMessageTime);
          if (rtAt >= existingAt || mData._cleared) {
            this.currentPeer = { ...this.currentPeer, ...metaPatch };
          } else if (mData.lastMessageReadBy) {
            const cur = this.currentPeer.lastMessageReadBy;
            this.currentPeer.lastMessageReadBy = Array.isArray(cur)
              ? Array.from(new Set([...cur, ...Object.keys(mData.lastMessageReadBy).filter((k) => mData.lastMessageReadBy[k])]))
              : { ...(cur || {}), ...mData.lastMessageReadBy };
          }
          if (this.messages.length) this.renderMessages();
        }
      });
      const u5 = rtdbOnValue(rtdbRef(rtdb, `rtProfiles/${peerUid}`), (profSnap) => {
        const prof = profSnap.val();
        if (!prof) return;
        const idx = this.peers.findIndex((p) => p.uid === peerUid);
        if (idx >= 0) {
          if (prof.displayName) this.peers[idx].displayName = prof.displayName;
          this.peers[idx].dpUrl = prof.dpUrl || '';
          this.peers[idx].dpPrivacy = prof.dpPrivacy || 'all';
          this.peers[idx].bio = prof.bio || '';
        }
        this.renderSidebarPeers();
        if (this.currentPeer?.uid === peerUid) {
          if (prof.displayName) this.currentPeer.displayName = prof.displayName;
          this.currentPeer.dpUrl = prof.dpUrl || '';
          this.currentPeer.dpPrivacy = prof.dpPrivacy || 'all';
          this.currentPeer.bio = prof.bio || '';
          this.updatePeerHeader(this.currentPeer);
          if (!document.getElementById('chat-info-panel')?.classList.contains('hidden')) {
            this.renderChatInfoPanel();
          }
        }
      });
      this.peerUnsubs[peerUid] = () => { u1(); u2(); u3(); u4(); u5(); };
    };

    let rtPeersLoaded = false;
    let fsPeersLoaded = false;
    const mergeAllPeers = () => {
      const byUid = new Map();
      [...(this._fsPeers || []), ...(this._rtPeers || [])].forEach((cp) => {
        if (!byUid.has(cp.uid)) byUid.set(cp.uid, cp);
      });
      // Until BOTH Firestore & RTDB load, keep cached peers so neither group flash-disappears
      if (!rtPeersLoaded || !fsPeersLoaded) {
        (this.peers || []).forEach((cp) => {
          if (cp?.uid && !byUid.has(cp.uid)) byUid.set(cp.uid, cp);
        });
      }
      const combined = Array.from(byUid.values());
      combined.forEach((cp) => attachPeerListeners(cp.uid, cp.chatId, cp.username));
      this.chatInitialLoaded = true;
      this._peersLoaded = true;
      this.peers = combined.map((cp) => {
        const prev = this.peers.find((p) => p.uid === cp.uid);
        const rtCached = this._rtMetaByChatId?.[cp.chatId];
        const base = prev ? { ...prev, ...cp } : { ...cp };
        const rtAt = Number(rtCached?._rtMetaAt || prev?._rtMetaAt || 0);
        const fsAt = toMillis(cp.lastMessageTime);
        if (rtCached && (rtAt >= fsAt || rtAt > 0)) {
          return { ...base, ...rtCached };
        }
        if (prev && Number(prev._rtMetaAt || 0) >= fsAt && Number(prev._rtMetaAt || 0) > 0) {
          return {
            ...base,
            _rtMetaAt: prev._rtMetaAt,
            lastMessage: prev.lastMessage,
            lastMessageSender: prev.lastMessageSender,
            lastMessageReadBy: prev.lastMessageReadBy,
            lastMessageDeliveredTo: prev.lastMessageDeliveredTo,
            lastMessageTime: prev.lastMessageTime
          };
        }
        if (prev) {
          const prevRead = prev.lastMessageReadBy;
          const cpRead = cp.lastMessageReadBy;
          base.lastMessageReadBy = Array.isArray(cpRead)
            ? Array.from(new Set([...cpRead, ...(Array.isArray(prevRead) ? prevRead : Object.keys(prevRead || {}).filter((k) => prevRead[k]))]))
            : { ...(prevRead || {}), ...(cpRead || {}) };
        }
        return base;
      });
      this.renderSidebarPeers();
      this.savePeersCache();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }

      if (this.currentPeer) {
        const updated = this.peers.find((p) => p.uid === this.currentPeer.uid);
        if (updated) {
          this.currentPeer = updated;
          this.updatePeerHeader(updated);
        }
      }
    };

    let fsPeersInit = false;
    const unsubFsPeers = onSnapshot(chatsQ, (snap) => {
      const chatPeers = [];
      snap.forEach((d) => {
        const data = d.data();
        const chatId = d.id;
        const peerUid = (data.participants || []).find((u) => u !== me.uid);
        if (!peerUid) return;
        const fallbackName = data.participantNames?.[peerUid] || 'Partner';
        const lastSender = data.lastMessageSender || '';
        const lastAt = data.lastMessageTime?.toDate ? data.lastMessageTime.toDate().getTime() : 0;
        const lastDelivered = Array.isArray(data.lastMessageDeliveredTo) ? data.lastMessageDeliveredTo : [];

        if (fsPeersInit && lastAt > 0) {
          const prevAt = this.knownLastMsgMap[chatId] || 0;
          if (lastAt > prevAt && lastSender && lastSender !== me.uid) {
            if (this.currentChatId !== chatId) {
              this.chatUnreadMap[chatId] = (this.chatUnreadMap[chatId] || 0) + 1;
            }
            if (this.currentChatId !== chatId || document.hidden || !document.hasFocus()) {
              this.notifyIncoming({
                chatId,
                senderName: fallbackName,
                text: data.lastMessage || 'New message'
              }, true);
            }
          }
        }
        if (lastAt > 0) {
          this.knownLastMsgMap[chatId] = Math.max(this.knownLastMsgMap[chatId] || 0, lastAt);
          try { localStorage.setItem(`voxo_notif_ts_${me.uid}`, JSON.stringify(this.knownLastMsgMap)); } catch {}
        }

        const typingTs = Number(data.typing?.[peerUid] || 0);
        const isTyping = typingTs > 0 && (Date.now() - typingTs < 4500);

        chatPeers.push({
          uid: peerUid,
          chatId,
          username: fallbackName,
          lastMessage: data.lastMessage || '',
          lastMessageSender: lastSender,
          lastMessageReadBy: Array.isArray(data.lastMessageReadBy) ? data.lastMessageReadBy : [],
          lastMessageDeliveredTo: lastDelivered,
          lastMessageTime: data.lastMessageTime || null,
          isTyping
        });
      });
      fsPeersInit = true;
      fsPeersLoaded = true;
      this._fsPeers = chatPeers;
      mergeAllPeers();
    });

    const unsubRtPeers = rtdbOnValue(rtdbRef(rtdb, `rtChats/${me.uid}`), (snap) => {
      rtPeersLoaded = true;
      const val = snap.val() || {};
      this._rtPeers = Object.entries(val).map(([peerUid, info]) => ({
        uid: peerUid,
        chatId: getChatId(me.uid, peerUid),
        username: info.username || 'Partner',
        lastMessage: '',
        lastMessageSender: '',
        lastMessageReadBy: {},
        lastMessageDeliveredTo: {},
        lastMessageTime: info.createdAt || null,
        isTyping: false
      }));
      mergeAllPeers();
    });

    this.unsubUsers = () => { unsubFsPeers(); unsubRtPeers(); };
  },

  closeChat() {
    this.sendPresence(false);
    if (this.presenceTimer) { clearInterval(this.presenceTimer); this.presenceTimer = null; }
    if (this.unsubChat) { this.unsubChat(); this.unsubChat = null; }
    if (this.unsubMessages) { this.unsubMessages(); this.unsubMessages = null; }
    this.clearReplyOrEdit();
    const inputEl = document.getElementById('message-input');
    if (inputEl) { inputEl.value = ''; inputEl.style.height = 'auto'; }
    const sendBtnEl = document.getElementById('send-btn');
    if (sendBtnEl) sendBtnEl.disabled = true;
    document.getElementById('presence-bar')?.classList.add('hidden');
    this.currentPeer = null;
    this.currentChatId = null;
    this.messages = [];
    this.renderSidebarPeers();
    document.querySelector('.chat-shell')?.classList.add('no-chat-open');
    document.getElementById('chat-welcome')?.classList.remove('hidden');
    document.getElementById('chat-active-view')?.classList.add('hidden');
  },

  listenChatRequests() {
    if (this.unsubRequests) this.unsubRequests();
    const me = this.currentUser;
    if (!me) return;

    this._fsReqs = [];
    this._rtReqs = [];
    this._rtSentReqs = [];
    let rtReqInit = false;
    const knownReqIds = new Set();

    const syncReqs = () => {
      const byId = new Map();
      [...(this._fsReqs || []), ...(this._rtReqs || [])].forEach((r) => {
        if (!byId.has(r.id)) byId.set(r.id, r);
      });
      this.renderChatRequests(Array.from(byId.values()), this._rtSentReqs || []);
    };

    const reqQ = query(
      collection(db, 'chatRequests'),
      where('participants', 'array-contains', me.uid)
    );
    const uFs = onSnapshot(reqQ, (snap) => {
      const incoming = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.status === 'pending' && data.toUid === me.uid) {
          incoming.push({ id: d.id, ...data });
        }
      });
      this._fsReqs = incoming;
      syncReqs();
    });

    const uRt = rtdbOnValue(rtdbRef(rtdb, `rtRequests/${me.uid}`), (snap) => {
      const val = snap.val() || {};
      const incoming = Object.entries(val)
        .filter(([, data]) => data && data.status === 'pending')
        .map(([id, data]) => ({ id, _isRtdb: true, ...data }));
      if (rtReqInit) {
        incoming.forEach((r) => {
          if (!knownReqIds.has(r.id)) {
            showToast(`New chat request from ${r.fromUsername || 'someone'}!`);
            this.playNotifSound();
            this.showSystemNotification('Voxo — Chat Request', {
              body: `${r.fromUsername || 'Someone'} wants to chat with you`,
              icon: './icon-192.png?v=89',
              badge: './favicon.png?v=89',
              tag: `req-${r.id}`
            });
          }
        });
      }
      incoming.forEach((r) => knownReqIds.add(r.id));
      rtReqInit = true;
      this._rtReqs = incoming;
      syncReqs();
    });

    const uSent = rtdbOnValue(rtdbRef(rtdb, `rtSentRequests/${me.uid}`), (snap) => {
      const val = snap.val() || {};
      this._rtSentReqs = Object.entries(val)
        .filter(([, data]) => data && data.status === 'pending')
        .map(([id, data]) => ({ id, ...data }));
      syncReqs();
    });

    this.unsubRequests = () => { uFs(); uRt(); uSent(); };
  },

  renderChatRequests(requests, sentRequests = []) {
    this._lastIncomingReqs = requests;
    const box = document.getElementById('sidebar-requests');
    if (!box) return;
    const peerUids = new Set((this.peers || []).map((p) => p.uid));
    const activeSent = sentRequests.filter((req) => {
      if (req?.toUid && peerUids.has(req.toUid) && this.currentUser) {
        const cid = getChatId(this.currentUser.uid, req.toUid);
        rtdbRemove(rtdbRef(rtdb, `rtSentRequests/${this.currentUser.uid}/${cid}`)).catch(() => {});
        return false;
      }
      return true;
    });
    box.innerHTML = '';
    box.classList.toggle('hidden', requests.length === 0 && activeSent.length === 0);
    requests.forEach((req) => {
      const card = document.createElement('div');
      card.className = 'req-card';
      const reqLabel = req.fromLoginName
        ? `${req.fromUsername || 'User'} (@${req.fromLoginName})`
        : (req.fromUsername || 'User');
      card.innerHTML = `
        <div class="req-info">
          <span class="req-name">${escapeHtml(reqLabel)}</span>
          <span class="req-sub">wants to chat with you</span>
        </div>
        <div class="req-actions">
          <button type="button" class="btn-accept">Accept</button>
          <button type="button" class="btn-decline">Decline</button>
        </div>
      `;
      card.querySelector('.btn-accept').onclick = () => this.acceptChatRequest(req);
      card.querySelector('.btn-decline').onclick = () => this.declineChatRequest(req);
      box.appendChild(card);
    });
    activeSent.forEach((req) => {
      const card = document.createElement('div');
      card.className = 'req-card';
      card.innerHTML = `
        <div class="req-info">
          <span class="req-name">${escapeHtml(req.toUsername || 'User')}</span>
          <span class="req-sub">Request sent · Waiting approval</span>
        </div>
        <div class="req-actions">
          <button type="button" class="btn-decline">Cancel</button>
        </div>
      `;
      card.querySelector('.btn-decline').onclick = () => this.cancelSentRequest(req);
      box.appendChild(card);
    });
  },

  async cancelSentRequest(req) {
    const me = this.currentUser;
    if (!me || !req?.toUid) return;
    const chatId = getChatId(me.uid, req.toUid);
    await Promise.all([
      rtdbRemove(rtdbRef(rtdb, `rtRequests/${req.toUid}/${chatId}`)),
      rtdbRemove(rtdbRef(rtdb, `rtSentRequests/${me.uid}/${chatId}`))
    ]);
    showToast('Request cancelled.');
  },

  async acceptChatRequest(req) {
    const me = this.currentUser;
    if (!me) return;
    const chatId = getChatId(req.fromUid, me.uid);
    const now = Date.now();
    const updates = {
      [`rtChats/${me.uid}/${req.fromUid}`]: {
        chatId,
        username: req.fromUsername || 'User',
        createdAt: now
      },
      [`rtChats/${req.fromUid}/${me.uid}`]: {
        chatId,
        username: me.displayName || 'User',
        createdAt: now
      },
      [`rtRequests/${me.uid}/${chatId}`]: null,
      [`rtSentRequests/${req.fromUid}/${chatId}`]: null
    };
    if (req.id && req.id !== chatId) {
      updates[`rtRequests/${me.uid}/${req.id}`] = null;
    }
    await rtdbUpdate(rtdbRef(rtdb), updates);
    // Best-effort Firestore sync (non-blocking)
    deleteDoc(doc(db, 'chatRequests', req.id)).catch(() => {});
    showToast(`Accepted ${req.fromUsername}`);
    await this.openChatWith({ uid: req.fromUid, username: req.fromUsername });
  },

  async declineChatRequest(req) {
    const me = this.currentUser;
    if (me) {
      const chatId = getChatId(req.fromUid, me.uid);
      await Promise.all([
        rtdbRemove(rtdbRef(rtdb, `rtRequests/${me.uid}/${chatId}`)),
        rtdbRemove(rtdbRef(rtdb, `rtRequests/${me.uid}/${req.id}`)),
        rtdbRemove(rtdbRef(rtdb, `rtSentRequests/${req.fromUid}/${chatId}`))
      ]);
    }
    deleteDoc(doc(db, 'chatRequests', req.id)).catch(() => {});
    showToast('Request declined.');
  },

  async startChatByUsername(rawUsername) {
    const me = this.currentUser;
    const errEl = document.getElementById('new-chat-error');
    const submitBtn = document.querySelector('#new-chat-form button[type="submit"]');
    if (errEl) errEl.textContent = '';
    const uname = String(rawUsername || '').trim().toLowerCase();
    if (!uname) return;
    const myLoginName = (me?.email || '').split('@')[0].toLowerCase();
    if (myLoginName && uname === myLoginName) {
      if (errEl) errEl.textContent = 'You cannot chat with yourself.';
      return;
    }
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Sending...'; }
    try {
      const snap = await getDoc(doc(db, 'usernames', uname));
      if (!snap.exists()) {
        if (errEl) errEl.textContent = 'User not found. Check exact username.';
        return;
      }
      const data = snap.data();
      if (data.uid === me.uid) {
        if (errEl) errEl.textContent = 'You cannot chat with yourself.';
        return;
      }
      const chatId = getChatId(me.uid, data.uid);

      // If chat already exists in local list, RTDB, or Firestore, open it directly
      const existingPeer = this.peers.find((p) => p.uid === data.uid);
      if (existingPeer) {
        document.getElementById('new-chat-modal')?.close();
        document.getElementById('partner-username-input').value = '';
        await this.openChatWith(existingPeer);
        return;
      }
      const rtChatSnap = await rtdbGet(rtdbRef(rtdb, `rtChats/${me.uid}/${data.uid}`));
      if (rtChatSnap.exists()) {
        document.getElementById('new-chat-modal')?.close();
        document.getElementById('partner-username-input').value = '';
        await this.openChatWith({ uid: data.uid, username: data.username || rawUsername });
        return;
      }
      const existingChat = await getDoc(doc(db, 'chats', chatId)).catch(() => null);
      if (existingChat?.exists()) {
        document.getElementById('new-chat-modal')?.close();
        document.getElementById('partner-username-input').value = '';
        await this.openChatWith({ uid: data.uid, username: data.username || rawUsername });
        return;
      }

      // Check if partner already sent us a request in RTDB
      const incomingSnap = await rtdbGet(rtdbRef(rtdb, `rtRequests/${me.uid}/${chatId}`));
      if (incomingSnap.exists() && incomingSnap.val()?.status === 'pending') {
        await this.acceptChatRequest({ id: chatId, ...incomingSnap.val() });
        document.getElementById('new-chat-modal')?.close();
        document.getElementById('partner-username-input').value = '';
        return;
      }

      // Check if we already sent a pending request
      const sentSnap = await rtdbGet(rtdbRef(rtdb, `rtRequests/${data.uid}/${chatId}`));
      if (sentSnap.exists() && sentSnap.val()?.status === 'pending') {
        if (errEl) errEl.textContent = 'Request already sent. Waiting for approval.';
        return;
      }

      // Send new chat request via RTDB (instant, zero Firestore write quota)
      const reqPayload = {
        fromUid: me.uid,
        fromUsername: me.displayName || myLoginName || 'User',
        fromLoginName: myLoginName || '',
        toUid: data.uid,
        toUsername: data.username || rawUsername,
        status: 'pending',
        createdAt: Date.now()
      };
      await Promise.all([
        rtdbSet(rtdbRef(rtdb, `rtRequests/${data.uid}/${chatId}`), reqPayload),
        rtdbSet(rtdbRef(rtdb, `rtSentRequests/${me.uid}/${chatId}`), reqPayload)
      ]);
      document.getElementById('new-chat-modal')?.close();
      document.getElementById('partner-username-input').value = '';
      showToast(`Chat request sent to ${data.username || rawUsername}!`);
    } catch (err) {
      if (errEl) errEl.textContent = err.message || 'Could not send request.';
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Send Chat Request'; }
    }
  },

  listenUserGroups() {
    if (this.unsubUserGroups) this.unsubUserGroups();
    if (!this.groupUnsubs) this.groupUnsubs = {};
    const me = this.currentUser;
    if (!me) return;
    this.unsubUserGroups = rtdbOnValue(rtdbRef(rtdb, `rtUserGroups/${me.uid}`), (snap) => {
      const val = snap.val() || {};
      const groupIds = Object.keys(val).filter((id) => val[id]);
      Object.keys(this.groupUnsubs).forEach((gid) => {
        if (!groupIds.includes(gid)) {
          this.groupUnsubs[gid]();
          delete this.groupUnsubs[gid];
        }
      });
      this.groups = (this.groups || []).filter((g) => groupIds.includes(g.uid));
      groupIds.forEach((gid) => {
        if (this.groupUnsubs[gid]) return;
        const uGrp = rtdbOnValue(rtdbRef(rtdb, `rtGroups/${gid}`), (gSnap) => {
          const g = gSnap.val();
          if (!g) {
            this.groups = (this.groups || []).filter((x) => x.uid !== gid);
            this.renderSidebarPeers();
            return;
          }
          const idx = (this.groups || []).findIndex((x) => x.uid === gid);
          const existing = idx >= 0 ? this.groups[idx] : {};
          const entry = {
            ...existing,
            uid: gid,
            chatId: gid,
            isGroup: true,
            username: g.name || 'Group',
            displayName: g.name || 'Group',
            dpUrl: g.iconUrl || '',
            dpPrivacy: 'all',
            members: g.members || {},
            admins: g.admins || {}
          };
          if (idx >= 0) this.groups[idx] = entry;
          else this.groups.push(entry);
          if (this.currentPeer?.uid === gid) {
            this.currentPeer = { ...this.currentPeer, ...entry };
            this.updatePeerHeader(this.currentPeer);
          }
          this.renderSidebarPeers();
        });
        const uMeta = rtdbOnValue(rtdbRef(rtdb, `rtChatMeta/${gid}`), (mSnap) => {
          const m = mSnap.val();
          if (!m) return;
          const idx = (this.groups || []).findIndex((x) => x.uid === gid);
          if (idx >= 0) {
            this.groups[idx] = {
              ...this.groups[idx],
              lastMessage: m.lastMessage || '',
              lastMessageSender: m.lastMessageSender || '',
              lastMessageReadBy: m.lastMessageReadBy || {},
              lastMessageTime: m.lastMessageTime || this.groups[idx].lastMessageTime || null
            };
          }
          this.renderSidebarPeers();
        });
        this.groupUnsubs[gid] = () => { uGrp(); uMeta(); };
      });
      this.renderSidebarPeers();
    });
  },

  savePeersCache() {
    try {
      if (!this.currentUser?.uid || !this.peers?.length) return;
      const slim = this.peers.map((p) => ({
        uid: p.uid,
        chatId: p.chatId,
        username: p.username,
        displayName: p.displayName || '',
        dpUrl: p.dpUrl || '',
        dpPrivacy: p.dpPrivacy || 'all',
        bio: p.bio || '',
        lastMessage: p.lastMessage || '',
        lastMessageSender: p.lastMessageSender || '',
        lastMessageReadBy: p.lastMessageReadBy || {},
        lastMessageDeliveredTo: p.lastMessageDeliveredTo || {},
        lastMessageTime: toMillis(p.lastMessageTime) || null,
        _rtMetaAt: Number(p._rtMetaAt || toMillis(p.lastMessageTime) || 0)
      }));
      localStorage.setItem(`voxo_peers_cache_${this.currentUser.uid}`, JSON.stringify(slim));
    } catch {}
  },

  renderSidebarPeers() {
    const list = document.getElementById('sidebar-chats-list');
    if (!list) return;
    const q = (this.sidebarSearch || '').trim().toLowerCase();
    const tab = this.sidebarTab || 'all';
    const pinnedMap = this.userPrefs?.pinnedChats || {};
    const manualUnreadMap = this.userPrefs?.manualUnread || {};
    const combinedList = [...(this.peers || []), ...(this.groups || [])];
    const sorted = combinedList
      .filter((p) => {
        const dName = this.getPeerName(p).toLowerCase();
        const matchesSearch = !q || dName.includes(q) || (p.username || '').toLowerCase().includes(q) || (p.lastMessage || '').toLowerCase().includes(q);
        if (!matchesSearch) return false;
        if (tab === 'groups') return Boolean(p.isGroup);
        if (tab === 'pinned') return Boolean(pinnedMap[p.uid]);
        if (tab === 'unread') {
          const cid = p.chatId || getChatId(this.currentUser?.uid, p.uid);
          const myUid = this.currentUser?.uid;
          const isSent = Boolean(p.lastMessageSender && p.lastMessageSender === myUid);
          const hasUnread = Boolean(manualUnreadMap[cid]) || (this.chatUnreadMap[cid] > 0) || (!isSent && p.lastMessage && !hasUid(p.lastMessageReadBy, myUid));
          return hasUnread;
        }
        return true;
      })
      .sort((a, b) => {
        const pinDiff = (pinnedMap[b.uid] ? 1 : 0) - (pinnedMap[a.uid] ? 1 : 0);
        if (pinDiff !== 0) return pinDiff;
        const aHasMsg = Boolean(a.lastMessage);
        const bHasMsg = Boolean(b.lastMessage);
        const aMs = aHasMsg ? (toMillis(a.lastMessageTime) || 0) : 0;
        const bMs = bHasMsg ? (toMillis(b.lastMessageTime) || 0) : 0;
        if (bMs !== aMs) return bMs - aMs;
        return String(a.uid || '').localeCompare(String(b.uid || ''));
      });

    if (sorted.length === 0) {
      list.innerHTML = this._peersLoaded
        ? '<p class="empty-state">No chats found</p>'
        : '<p class="empty-state">Loading chats...</p>';
      this.renderWelcomeOnlineChips();
      return;
    }

    const existingBtns = new Map();
    list.querySelectorAll('.sidebar-chat-item[data-uid]').forEach((el) => existingBtns.set(el.dataset.uid, el));
    list.querySelector('.empty-state')?.remove();

    const desiredBtns = [];
    sorted.forEach((peer) => {
      const chatId = peer.chatId || getChatId(this.currentUser?.uid, peer.uid);
      const myUid = this.currentUser?.uid;
      const isCurrentlyOpen = this.currentPeer?.uid === peer.uid && !document.hidden;
      const isSentByMe = Boolean(peer.lastMessageSender && peer.lastMessageSender === myUid);
      if (isSentByMe) delete this.chatUnreadMap[chatId];
      const clearedCutoff = Number(this._clearedAtMap?.[chatId] || 0);
      const lastMsgAt = toMillis(peer.lastMessageTime);
      const isClearedPreview = clearedCutoff > 0 && lastMsgAt > 0 && lastMsgAt <= clearedCutoff;
      const effectiveLastMsg = isClearedPreview ? '' : peer.lastMessage;
      const localReadCutoff = Number(this._localReadTs?.[chatId] || 0);
      const isLocallyRead = localReadCutoff > 0 && lastMsgAt > 0 && lastMsgAt <= localReadCutoff;
      const isIncomingUnread = Boolean(
        !isCurrentlyOpen &&
        !isSentByMe &&
        !isLocallyRead &&
        effectiveLastMsg &&
        peer.lastMessageSender &&
        !hasUid(peer.lastMessageReadBy, myUid)
      );
      const unread = (isCurrentlyOpen || (isSentByMe && !manualUnreadMap[chatId]))
        ? 0
        : (this.chatUnreadMap[chatId] || ((isIncomingUnread || manualUnreadMap[chatId]) ? 1 : 0));
      const isPinnedChat = Boolean(pinnedMap[peer.uid]);
      const isActive = this.currentPeer?.uid === peer.uid;
      const preview = peer.isTyping
        ? 'typing...'
        : (effectiveLastMsg ? effectiveLastMsg : (peer.isOnline ? 'Online' : 'Say hello!'));
      const timeStr = (!isClearedPreview && effectiveLastMsg && peer.lastMessageTime) ? this.formatSidebarTime(peer.lastMessageTime) : '';
      let tickHtml = '';
      if (!peer.isTyping && effectiveLastMsg && peer.lastMessageSender === myUid) {
        const lastMs = typeof peer.lastSeen === 'number'
          ? peer.lastSeen
          : (peer.lastSeen?.toDate ? peer.lastSeen.toDate().getTime() : 0);
        const isOnlineFresh = Boolean(peer.isOnline) && (lastMs === 0 || (Date.now() - lastMs < 150000));
        const isRead = hasUid(peer.lastMessageReadBy, peer.uid);
        const isDelivered = isRead || isOnlineFresh || hasUid(peer.lastMessageDeliveredTo, peer.uid);
        tickHtml = `<span class="msg-tick ${isRead ? 'read' : ''}">${isDelivered ? '✓✓' : '✓'}</span> `;
      }
      const previewStyle = peer.isTyping
        ? 'color:var(--accent);font-weight:600;'
        : (unread > 0 ? 'color:var(--text-main);font-weight:600;' : '');
      const displayName = this.getPeerName(peer);
      const rowSig = JSON.stringify([displayName, peer.dpUrl || '', peer.dpPrivacy || 'all', timeStr, preview, tickHtml, unread, isPinnedChat, isActive, previewStyle]);

      let btn = existingBtns.get(peer.uid);
      if (!btn || btn._voxoSidebarSig !== rowSig) {
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.uid = peer.uid;
        }
        btn.className = `sidebar-chat-item ${isActive ? 'active' : ''}`;
        btn.innerHTML = `
          <div class="avatar-sm"></div>
          <div class="sidebar-chat-meta">
            <div class="sidebar-chat-row">
              <span class="sidebar-chat-name">${isPinnedChat ? '<span class="sidebar-pin-badge" title="Pinned">📌</span>' : ''}${escapeHtml(displayName)}</span>
              <span class="sidebar-chat-time">${escapeHtml(timeStr)}</span>
            </div>
            <div class="sidebar-chat-row">
              <span class="sidebar-chat-preview" style="${previewStyle}">${tickHtml}${escapeHtml(preview)}</span>
              ${unread > 0 ? `<span class="unread-badge">${unread}</span>` : ''}
            </div>
          </div>
        `;
        this.setAvatarContent(btn.querySelector('.avatar-sm'), displayName, peer.dpUrl, peer.dpPrivacy);
        btn._voxoSidebarSig = rowSig;
      }
      btn.onclick = () => this.openChatWith(peer);
      desiredBtns.push(btn);
    });
    list.replaceChildren(...desiredBtns);
    this.renderWelcomeOnlineChips();
  },

  renderWelcomeOnlineChips() {
    const box = document.getElementById('welcome-online-chips');
    if (!box) return;
    const onlinePeers = (this.peers || []).filter((p) => {
      const lastMs = typeof p.lastSeen === 'number'
        ? p.lastSeen
        : (p.lastSeen?.toDate ? p.lastSeen.toDate().getTime() : 0);
      return Boolean(p.isOnline) && (lastMs === 0 || (Date.now() - lastMs < 150000));
    });
    box.innerHTML = '';
    box.classList.toggle('hidden', onlinePeers.length === 0);
    onlinePeers.forEach((p) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'online-chip';
      chip.textContent = this.getPeerName(p);
      chip.onclick = () => this.openChatWith(p);
      box.appendChild(chip);
    });

    // Update Welcome Dashboard stats & unread list
    const myUid = this.currentUser?.uid;
    const allPeers = [...(this.peers || []), ...(this.groups || [])];
    const unreadPeers = allPeers.filter((p) => {
      const cid = p.chatId || getChatId(myUid, p.uid);
      const isSent = Boolean(p.lastMessageSender && p.lastMessageSender === myUid);
      return Boolean(this.userPrefs?.manualUnread?.[cid]) || (this.chatUnreadMap[cid] > 0) || (!isSent && p.lastMessage && !hasUid(p.lastMessageReadBy, myUid));
    });
    const setStat = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    setStat('stat-chats-count', allPeers.length);
    setStat('stat-unread-count', unreadPeers.length);
    setStat('stat-online-count', onlinePeers.length);
    setStat('stat-starred-count', Object.keys(this.userPrefs?.starredMessages || {}).length);

    const unreadBox = document.getElementById('welcome-unread-list');
    if (unreadBox) {
      unreadBox.innerHTML = '';
      unreadBox.classList.toggle('hidden', unreadPeers.length === 0);
      unreadPeers.slice(0, 3).forEach((p) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'welcome-unread-chip';
        row.innerHTML = `<span><strong>${escapeHtml(this.getPeerName(p))}</strong> · ${escapeHtml((p.lastMessage || 'New message').slice(0, 32))}</span><span class="unread-badge">1</span>`;
        row.onclick = () => this.openChatWith(p);
        unreadBox.appendChild(row);
      });
    }
  },

  updatePeerHeader(peer) {
    const nameEl = document.getElementById('peer-name');
    const avatarEl = document.getElementById('peer-avatar');
    const statusEl = document.getElementById('peer-status');
    const displayName = this.getPeerName(peer);
    if (nameEl) nameEl.textContent = displayName;
    if (avatarEl) {
      if (peer.isSelf) {
        avatarEl.textContent = '★';
      } else {
        this.setAvatarContent(avatarEl, displayName, peer.dpUrl, peer.dpPrivacy);
      }
    }
    if (statusEl) {
      if (peer.isSelf) {
        statusEl.textContent = 'Personal Saved Notes';
        statusEl.classList.remove('online');
        return;
      }
      if (peer.isGroup) {
        const count = Object.keys(peer.members || {}).filter((k) => peer.members[k]).length;
        statusEl.textContent = `Private Group · ${count} members`;
        statusEl.classList.remove('online');
        return;
      }
      const lastMs = typeof peer.lastSeen === 'number'
        ? peer.lastSeen
        : (peer.lastSeen?.toDate ? peer.lastSeen.toDate().getTime() : 0);
      const isFresh = lastMs === 0 || (Date.now() - lastMs < 150000);
      const isOnline = Boolean(peer.isOnline) && isFresh;
      if (isOnline) {
        statusEl.textContent = peer.isInThisChat ? 'Online • In this chat' : 'Online';
      } else if (lastMs > 0) {
        const dayStr = this.formatDateLabel(peer.lastSeen);
        const tStr = this.formatTime(peer.lastSeen);
        statusEl.textContent = (dayStr && dayStr !== 'Today')
          ? `Last seen ${dayStr}, ${tStr}`
          : `Last seen ${tStr}`;
      } else {
        statusEl.textContent = 'Offline';
      }
      statusEl.classList.toggle('online', isOnline);
    }
  },

  async openChatWith(peer) {
    const me = this.currentUser;
    if (!me || !peer) return;

    document.querySelector('.chat-shell')?.classList.remove('no-chat-open');
    document.getElementById('chat-welcome')?.classList.add('hidden');
    document.getElementById('chat-active-view')?.classList.remove('hidden');
    if (!history.state?.voxoChat) {
      history.pushState({ voxoChat: true }, '');
    }

    this.currentPeer = peer;
    this.updatePeerHeader(peer);

    const chatId = peer.chatId || getChatId(me.uid, peer.uid);
    this.currentChatId = chatId;
    delete this.chatUnreadMap[chatId];
    if (this.userPrefs?.manualUnread?.[chatId]) {
      rtdbRemove(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/manualUnread/${chatId}`)).catch(() => {});
    }
    this.updatePinChatButton();
    this.applyChatTheme(chatId);
    if (!document.getElementById('chat-info-panel')?.classList.contains('hidden')) {
      this.renderChatInfoPanel();
    }
    this.renderSidebarPeers();

    if (this.unsubChat) {
      this.unsubChat();
      this.unsubChat = null;
    }
    if (this.unsubMessages) {
      this.unsubMessages();
      this.unsubMessages = null;
    }
    if (this.unsubChatTheme) {
      this.unsubChatTheme();
      this.unsubChatTheme = null;
    }
    this._sharedChatTheme = {};
    try {
      const cachedThemes = JSON.parse(localStorage.getItem(`voxo_chat_themes_${me.uid}`) || '{}');
      if (cachedThemes[chatId]) this._sharedChatTheme = cachedThemes[chatId];
    } catch {}
    this.applyChatTheme(chatId);
    if (!peer.isSelf) {
      this.unsubChatTheme = rtdbOnValue(rtdbRef(rtdb, `rtChatThemes/${chatId}`), (snap) => {
        if (this.currentChatId !== chatId) return;
        this._sharedChatTheme = snap.val() || {};
        try {
          const cachedThemes = JSON.parse(localStorage.getItem(`voxo_chat_themes_${me.uid}`) || '{}');
          cachedThemes[chatId] = this._sharedChatTheme;
          localStorage.setItem(`voxo_chat_themes_${me.uid}`, JSON.stringify(cachedThemes));
        } catch {}
        this.applyChatTheme(chatId);
        if (!document.getElementById('chat-info-panel')?.classList.contains('hidden')) {
          this.renderChatInfoPanel();
        }
      });
    }
    this.messages = [];
    this.knownMsgIds = new Set();
    this.renderedMsgIds = new Set();
    this.initialLoaded = false;
    this.firstRenderForChat = true;
    this._autoScrollUntil = Date.now() + 2500;
    this._clearedAt = 0;
    this.clearReplyOrEdit();
    const inputEl = document.getElementById('message-input');
    if (inputEl) { inputEl.value = ''; inputEl.style.height = 'auto'; }
    const sendBtnEl = document.getElementById('send-btn');
    if (sendBtnEl) sendBtnEl.disabled = true;
    document.getElementById('presence-bar')?.classList.add('hidden');
    const msgListEl = document.getElementById('messages-list');
    if (msgListEl) {
      msgListEl.innerHTML = '<div class="empty-chat"><p>Loading messages...</p></div>';
    }

    // Best-effort Firestore chat metadata sync (1-to-1 only)
    if (!peer.isSelf && !peer.isGroup) {
      const chatRef = doc(db, 'chats', chatId);
      getDoc(chatRef).then((chatSnap) => {
        if (this.currentChatId !== chatId || chatSnap.exists()) return;
        return setDoc(chatRef, {
          participants: [me.uid, peer.uid],
          participantNames: {
            [me.uid]: me.displayName || 'User',
            [peer.uid]: peer.username || 'Partner'
          },
          createdAt: serverTimestamp(),
          typing: {}
        });
      }).catch(() => {});
    }

    this.sendPresence(true);
    if (this.presenceTimer) clearInterval(this.presenceTimer);
    this.presenceTimer = setInterval(() => {
      if (this.currentChatId && !document.hidden && document.hasFocus()) {
        this.sendPresence(true);
      }
    }, 45000);

    this.unsubChat = rtdbOnValue(rtdbRef(rtdb, `chatSignals/${chatId}/${peer.uid}`), (snap) => {
      if (this.currentChatId !== chatId) return;
      const data = snap.val() || {};
      const presBar = document.getElementById('presence-bar');
      const presLabel = document.getElementById('presence-label');
      const peerTypingTs = Number(data.typing || 0);
      const isTyping = peerTypingTs > 0 && (Date.now() - peerTypingTs < 4500);
      const peerPresTs = Number(data.presence || 0);
      const isHere = Boolean(data.inChat) && (peerPresTs === 0 || Date.now() - peerPresTs < 65000);

      if (this.currentPeer && this.currentPeer.uid === peer.uid) {
        this.currentPeer.isInThisChat = isHere;
        this.updatePeerHeader(this.currentPeer);
      }

      if (presBar && presLabel) {
        if (isTyping) {
          presBar.classList.remove('hidden');
          presLabel.textContent = `${this.getPeerName(peer)} is typing...`;
        } else {
          presBar.classList.add('hidden');
        }
      }
    });

    if (this.unsubMessages) this.unsubMessages();
    this.initialLoaded = false;
    this.firstRenderForChat = true;
    this.knownMsgIds = new Set();
    this.renderedMsgIds = new Set();
    const msgsQuery = query(
      collection(db, 'chats', chatId, 'messages'),
      orderBy('timestamp', 'asc')
    );

    this._fsMessages = [];
    this._rtMessages = [];
    this._fsLoaded = false;
    this._rtLoaded = false;
    const mergeAndSync = () => {
      if (this.currentChatId !== chatId) return;
      // Never flash 4-day-old Firestore messages alone before RTDB latest messages arrive
      if (!this._rtLoaded) return;
      const cutoff = Number(this._clearedAt || 0);
      const merged = [...(this._fsMessages || []), ...(this._rtMessages || [])]
        .filter((m) => cutoff === 0 || toMillis(m.timestamp || m.clientTime) > cutoff)
        .sort((a, b) => toMillis(a.timestamp || a.clientTime) - toMillis(b.timestamp || b.clientTime));
      this.messages = merged;
      if (merged.length > 0 && this.currentPeer) {
        const last = merged[merged.length - 1];
        const idx = this.peers.findIndex((p) => p.uid === this.currentPeer.uid);
        this.currentPeer.lastMessageSender = last.senderId || this.currentPeer.lastMessageSender;
        const rtMetaRead = this._rtMetaByChatId?.[chatId]?.lastMessageReadBy;
        const mergedRead = { ...(Array.isArray(last.readBy) ? Object.fromEntries(last.readBy.map((u) => [u, true])) : (last.readBy || {})), ...(rtMetaRead || {}) };
        this.currentPeer.lastMessageReadBy = mergedRead;
        if (idx >= 0) {
          this.peers[idx].lastMessageSender = this.currentPeer.lastMessageSender;
          this.peers[idx].lastMessageReadBy = mergedRead;
        }
      }
      this.renderMessages();
      if (this._fsLoaded && this._rtLoaded && this.messages.length > 0) {
        this.firstRenderForChat = false;
      }
      this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
      this.updatePinnedBanner();
      this.markMessagesAsRead();
    };

    const unsubFs = onSnapshot(msgsQuery, (snap) => {
      if (this.currentChatId !== chatId) return;
      const list = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      this._fsMessages = list;
      this._fsLoaded = true;
      mergeAndSync();
    }, () => {
      if (this.currentChatId !== chatId) return;
      this._fsLoaded = true;
      mergeAndSync();
    });

    const unsubCleared = rtdbOnValue(rtdbRef(rtdb, `rtClearedAt/${me.uid}/${chatId}`), (cSnap) => {
      if (this.currentChatId !== chatId) return;
      this._clearedAt = Number(cSnap.val() || 0);
      mergeAndSync();
    });

    const unsubRt = rtdbOnValue(rtdbRef(rtdb, `rtMessages/${chatId}`), (snap) => {
      if (this.currentChatId !== chatId) return;
      const val = snap.val() || {};
      const list = Object.entries(val).map(([id, m]) => ({ id, _isRtdb: true, ...m }));
      list.forEach((m) => this.knownMsgIds.add(m.id));
      this._rtMessages = list;
      this._rtLoaded = true;
      mergeAndSync();
    }, () => {
      if (this.currentChatId !== chatId) return;
      this._rtLoaded = true;
      mergeAndSync();
    });

    this.unsubMessages = () => { unsubFs(); unsubRt(); unsubCleared(); };
  },

  renderMessages() {
    const listEl = document.getElementById('messages-list');
    const container = document.getElementById('messages-container');
    if (!listEl || !container) return;

    if (this.messages.length === 0) {
      const doneLoading = Boolean(this._rtLoaded && (this._fsLoaded || this.currentPeer?.isSelf || this.currentPeer?.isGroup));
      listEl.innerHTML = doneLoading
        ? '<div class="empty-chat"><p>No messages yet. Say hello!</p></div>'
        : '<div class="empty-chat"><p>Loading messages...</p></div>';
      return;
    }

    const wasNearBottom = this.firstRenderForChat || Date.now() < (this._autoScrollUntil || 0) || (container.scrollHeight - container.scrollTop - container.clientHeight < 160);
    const myUid = this.currentUser?.uid;
    const peerUid = this.currentPeer?.uid;
    const lastMs = typeof this.currentPeer?.lastSeen === 'number'
      ? this.currentPeer.lastSeen
      : (this.currentPeer?.lastSeen?.toDate ? this.currentPeer.lastSeen.toDate().getTime() : 0);
    const isPeerOnlineFresh = Boolean(this.currentPeer?.isOnline) && (lastMs === 0 || (Date.now() - lastMs < 150000));

    // Index existing DOM nodes by message id for keyed reuse (keeps playing videos & avoids flicker)
    const existingRows = new Map();
    listEl.querySelectorAll('.msg-row[data-id]').forEach((el) => existingRows.set(el.dataset.id, el));
    const existingDividers = new Map();
    listEl.querySelectorAll('.date-divider[data-date]').forEach((el) => existingDividers.set(el.dataset.date, el));
    listEl.querySelector('.empty-chat')?.remove();

    const desiredNodes = [];
    let lastDateLabel = '';
    let prevSenderId = '';

    this.messages.forEach((msg) => {
      const dateLabel = this.formatDateLabel(msg.timestamp || msg.clientTime);
      if (dateLabel && dateLabel !== lastDateLabel) {
        lastDateLabel = dateLabel;
        let divider = existingDividers.get(dateLabel);
        if (!divider) {
          divider = document.createElement('div');
          divider.className = 'date-divider';
          divider.dataset.date = dateLabel;
          divider.textContent = dateLabel;
        }
        desiredNodes.push(divider);
        prevSenderId = '';
      }

      const isSent = msg.senderId === myUid;
      const isNewGroup = msg.senderId !== prevSenderId;
      prevSenderId = msg.senderId;

      const isPending = !msg.timestamp;
      const msgMs = toMillis(msg.timestamp || msg.clientTime);
      const metaMs = toMillis(this.currentPeer?.lastMessageTime);
      const metaCoversMsg = Boolean(metaMs > 0 && msgMs > 0 && msgMs <= metaMs + 5000);
      const isRead = isSent && !msg.deleted && !isPending && Boolean(peerUid && (hasUid(msg.readBy, peerUid) || (metaCoversMsg && hasUid(this.currentPeer?.lastMessageReadBy, peerUid))));
      const isDelivered = isSent && !msg.deleted && (isRead || (!isPending && (isPeerOnlineFresh || Boolean(peerUid && (hasUid(msg.deliveredTo, peerUid) || (metaCoversMsg && hasUid(this.currentPeer?.lastMessageDeliveredTo, peerUid)))))));
      const isViewedByMe = Boolean(msg.viewOnce && hasUid(msg.viewedBy, myUid));
      const isStarred = Boolean(this.userPrefs?.starredMessages?.[`${this.currentChatId}_${msg.id}`]);
      const timeStr = this.formatTime(msg.timestamp || msg.clientTime);
      const sig = JSON.stringify([
        msg.text || '',
        Boolean(msg.deleted),
        Boolean(msg.edited),
        Boolean(msg.pinned),
        isStarred,
        Boolean(msg.viewOnce),
        isViewedByMe,
        msg.mediaUrl || '',
        msg.mediaType || '',
        isSent ? (isPending ? 'P' : (isRead ? 'R' : (isDelivered ? 'D' : 'S'))) : '',
        timeStr,
        msg.reactions || null,
        msg.replyTo || null,
        isNewGroup
      ]);

      const prevRow = existingRows.get(msg.id);
      if (prevRow && prevRow._voxoSig === sig) {
        this.renderedMsgIds.add(msg.id);
        desiredNodes.push(prevRow);
        return;
      }

      const isNewDom = !this.renderedMsgIds.has(msg.id);
      this.renderedMsgIds.add(msg.id);
      const row = document.createElement('div');
      row.className = `msg-row ${isSent ? 'sent' : 'received'} ${isNewGroup ? 'new-group' : ''} ${isNewDom && !this.firstRenderForChat ? 'msg-animate' : ''}`;
      row.dataset.id = msg.id;
      row._voxoSig = sig;

      const bubble = document.createElement('div');
      bubble.className = `msg-bubble ${msg.deleted ? 'deleted' : ''}`;

      if (!isSent && this.currentPeer?.isGroup && !msg.deleted) {
        const senderTag = document.createElement('div');
        senderTag.style.cssText = 'font-size:0.72rem;font-weight:700;color:var(--accent);margin-bottom:2px;';
        senderTag.textContent = msg.senderName || 'Member';
        bubble.appendChild(senderTag);
      }

      if (!msg.deleted && msg.replyTo) {
        const quote = document.createElement('div');
        quote.className = 'msg-reply-quote';
        quote.innerHTML = `<span class="msg-reply-sender">${escapeHtml(msg.replyTo.senderName)}</span><span>${escapeHtml(msg.replyTo.text)}</span>`;
        quote.onclick = () => this.scrollToMessage(msg.replyTo.id);
        bubble.appendChild(quote);
      }

      if (!msg.deleted && msg.mediaUrl && isAllowedMediaUrl(msg.mediaUrl)) {
        const existingMedia = prevRow?.querySelector('.msg-media');
        if (msg.viewOnce && msg.mediaType !== 'video') {
          const mediaWrap = document.createElement('div');
          mediaWrap.className = 'msg-media';
          const voBtn = document.createElement('button');
          voBtn.type = 'button';
          voBtn.className = `view-once-btn ${isViewedByMe ? 'opened' : ''}`;
          voBtn.textContent = isSent
            ? '1️⃣ View-once photo'
            : (isViewedByMe ? '✓ Opened' : '1️⃣ Tap to view photo once');
          if (!isViewedByMe || isSent) {
            voBtn.onclick = () => this.openMediaPreview(msg.mediaUrl, 'image', { viewOnce: true, msgId: msg.id, isSent });
          }
          mediaWrap.appendChild(voBtn);
          bubble.appendChild(mediaWrap);
        } else if (existingMedia && prevRow._voxoMediaUrl === msg.mediaUrl) {
          bubble.appendChild(existingMedia);
        } else {
          const mediaWrap = document.createElement('div');
          mediaWrap.className = 'msg-media';
          if (msg.mediaType === 'video') {
            const video = document.createElement('video');
            video.src = msg.mediaUrl;
            video.controls = true;
            video.preload = 'metadata';
            mediaWrap.appendChild(video);
          } else if (msg.mediaType === 'file') {
            const docLink = document.createElement('a');
            docLink.className = 'msg-doc-card';
            docLink.href = msg.mediaUrl;
            docLink.target = '_blank';
            docLink.rel = 'noopener noreferrer';
            docLink.textContent = `📄 ${msg.fileName || 'Document'}`;
            mediaWrap.appendChild(docLink);
          } else {
            const img = document.createElement('img');
            img.src = msg.mediaUrl;
            img.alt = 'Shared photo';
            img.loading = 'lazy';
            img.onload = () => {
              if (wasNearBottom || Date.now() < (this._autoScrollUntil || 0)) {
                container.scrollTop = container.scrollHeight;
              }
            };
            img.onclick = () => this.openMediaPreview(msg.mediaUrl, 'image');
            mediaWrap.appendChild(img);
          }
          bubble.appendChild(mediaWrap);
        }
        row._voxoMediaUrl = msg.mediaUrl;
      }

      const inlineRow = document.createElement('div');
      inlineRow.className = 'msg-inline-row';

      if (msg.deleted) {
        const textDiv = document.createElement('div');
        textDiv.className = 'msg-text';
        textDiv.textContent = 'This message was deleted';
        inlineRow.appendChild(textDiv);
      } else if (msg.type === 'sticker' && msg.stickerId) {
        const stk = STICKER_PACK.find((s) => s.id === msg.stickerId) || { art: '✨', label: msg.text || 'Sticker' };
        const stkBox = document.createElement('div');
        stkBox.className = 'msg-sticker';
        stkBox.innerHTML = `<span class="msg-sticker-art">${stk.art}</span><span class="msg-sticker-label">${escapeHtml(stk.label)}</span>`;
        inlineRow.appendChild(stkBox);
      } else if (msg.text) {
        const textDiv = document.createElement('div');
        textDiv.className = 'msg-text';
        this.renderMessageTextWithLinks(textDiv, msg.text);
        inlineRow.appendChild(textDiv);
      }

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const flags = [
        isStarred && !msg.deleted ? '★' : '',
        msg.pinned && !msg.deleted ? '📌' : '',
        msg.edited && !msg.deleted ? 'edited' : '',
        timeStr
      ].filter(Boolean).join(' · ');

      const metaSpan = document.createElement('span');
      metaSpan.textContent = flags;
      meta.appendChild(metaSpan);

      if (isSent && !msg.deleted) {
        const tick = document.createElement('span');
        tick.className = `msg-tick ${isRead ? 'read' : ''}`;
        tick.textContent = isPending ? '🕒' : (isDelivered ? '✓✓' : '✓');
        tick.title = isPending ? 'Sending...' : (isRead ? 'Seen' : (isDelivered ? 'Delivered' : 'Sent'));
        meta.appendChild(tick);
      }

      if (!msg.deleted) {
        const menuTrigger = document.createElement('button');
        menuTrigger.type = 'button';
        menuTrigger.className = 'msg-actions-trigger';
        menuTrigger.setAttribute('aria-label', 'Message options');
        menuTrigger.textContent = '⋯';
        menuTrigger.onclick = (e) => {
          e.stopPropagation();
          this.openContextMenu(msg.id, e.clientX, e.clientY);
        };
        meta.appendChild(menuTrigger);
      }

      inlineRow.appendChild(meta);
      bubble.appendChild(inlineRow);
      bubble.addEventListener('contextmenu', (e) => {
        if (msg.deleted) return;
        e.preventDefault();
        this.openContextMenu(msg.id, e.clientX, e.clientY);
      });

      // Mobile swipe-right to reply
      if (!msg.deleted) {
        let sx = 0;
        let sy = 0;
        row.addEventListener('touchstart', (e) => {
          sx = e.touches[0]?.clientX || 0;
          sy = e.touches[0]?.clientY || 0;
        }, { passive: true });
        row.addEventListener('touchend', (e) => {
          const dx = (e.changedTouches[0]?.clientX || 0) - sx;
          const dy = Math.abs((e.changedTouches[0]?.clientY || 0) - sy);
          if (dx > 55 && dy < 35) {
            this.startReply(msg.id);
          }
        }, { passive: true });
      }

      row.appendChild(bubble);

      // Reactions
      if (!msg.deleted && msg.reactions) {
        const entries = Object.entries(msg.reactions).filter(([, uids]) => Array.isArray(uids) && uids.length > 0);
        if (entries.length > 0) {
          const reactBar = document.createElement('div');
          reactBar.className = 'msg-reactions';
          entries.forEach(([emoji, uids]) => {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = `reaction-pill ${uids.includes(myUid) ? 'mine' : ''}`;
            pill.textContent = `${emoji} ${uids.length}`;
            pill.onclick = () => this.toggleReaction(msg.id, emoji);
            reactBar.appendChild(pill);
          });
          row.appendChild(reactBar);
        }
      }

      desiredNodes.push(row);
    });

    const desiredSet = new Set(desiredNodes);
    Array.from(listEl.children).forEach((child) => {
      if (!desiredSet.has(child)) child.remove();
    });
    desiredNodes.forEach((node, i) => {
      if (listEl.children[i] !== node) {
        listEl.insertBefore(node, listEl.children[i] || null);
      }
    });

    if (wasNearBottom) {
      container.scrollTop = container.scrollHeight;
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  },

  appendFormattedSegment(parent, segment) {
    const tokenRe = /(\|\|[^|]+\|\||\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|`[^`\n]+`)/g;
    let last = 0;
    let m;
    while ((m = tokenRe.exec(segment)) !== null) {
      if (m.index > last) {
        parent.appendChild(document.createTextNode(segment.slice(last, m.index)));
      }
      const tok = m[0];
      let el;
      if (tok.startsWith('||') && tok.endsWith('||')) {
        el = document.createElement('span');
        el.className = 'msg-spoiler';
        el.title = 'Tap to reveal';
        el.textContent = tok.slice(2, -2);
        el.onclick = (e) => { e.stopPropagation(); el.classList.toggle('revealed'); };
      } else if (tok.startsWith('*') && tok.endsWith('*')) {
        el = document.createElement('strong');
        el.textContent = tok.slice(1, -1);
      } else if (tok.startsWith('_') && tok.endsWith('_')) {
        el = document.createElement('em');
        el.textContent = tok.slice(1, -1);
      } else if (tok.startsWith('~') && tok.endsWith('~')) {
        el = document.createElement('del');
        el.textContent = tok.slice(1, -1);
      } else if (tok.startsWith('`') && tok.endsWith('`')) {
        el = document.createElement('code');
        el.className = 'msg-code';
        el.textContent = tok.slice(1, -1);
      }
      if (el) parent.appendChild(el);
      last = m.index + tok.length;
    }
    if (last < segment.length) {
      parent.appendChild(document.createTextNode(segment.slice(last)));
    }
  },

  renderMessageTextWithLinks(containerEl, rawText) {
    const text = String(rawText || '');
    const urlRe = /(https?:\/\/[^\s<>"']+)/gi;
    let lastIdx = 0;
    let firstUrl = '';
    let m;
    while ((m = urlRe.exec(text)) !== null) {
      if (m.index > lastIdx) {
        this.appendFormattedSegment(containerEl, text.slice(lastIdx, m.index));
      }
      const url = m[0];
      if (!firstUrl) firstUrl = url;
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'msg-link';
      a.textContent = url;
      containerEl.appendChild(a);
      lastIdx = m.index + url.length;
    }
    if (lastIdx < text.length) {
      this.appendFormattedSegment(containerEl, text.slice(lastIdx));
    }
    if (firstUrl) {
      try {
        const parsed = new URL(firstUrl);
        const card = document.createElement('a');
        card.href = firstUrl;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
        card.className = 'link-preview-card';
        card.innerHTML = `<span class="link-preview-host">${escapeHtml(parsed.hostname)}</span><span class="link-preview-url">${escapeHtml(firstUrl)}</span>`;
        containerEl.appendChild(card);
      } catch {}
    }
  },

  playNotifSound(overrideTone = '') {
    try {
      const tone = overrideTone || localStorage.getItem('voxo-notif-sound') || 'chime';
      if (tone === 'mute') return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const playNote = (freq, startAt, dur, type = 'sine', vol = 0.08) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, ctx.currentTime + startAt);
        gain.gain.setValueAtTime(vol, ctx.currentTime + startAt);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startAt + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + startAt);
        osc.stop(ctx.currentTime + startAt + dur + 0.01);
      };
      if (tone === 'bell') {
        playNote(1318, 0, 0.28, 'triangle', 0.09);
        playNote(1760, 0.07, 0.3, 'sine', 0.06);
      } else if (tone === 'pop') {
        playNote(520, 0, 0.08, 'sine', 0.1);
        playNote(780, 0.05, 0.1, 'sine', 0.08);
      } else if (tone === 'pulse') {
        playNote(660, 0, 0.1, 'sine', 0.08);
        playNote(880, 0.14, 0.12, 'sine', 0.08);
      } else {
        playNote(880, 0, 0.12, 'sine', 0.08);
        playNote(1175, 0.09, 0.16, 'sine', 0.07);
      }
    } catch {}
  },

  async notifyIncoming(msg, force = false) {
    const isAway = force || document.hidden || !document.hasFocus();
    if (!isAway) return;

    this.unreadCount += 1;
    document.title = `(${this.unreadCount}) Voxo — New Message`;
    this.updateAppAndFaviconBadge(this.unreadCount);
    const targetChatId = msg.chatId || this.currentChatId;
    if (targetChatId && this.userPrefs?.mutedChats?.[targetChatId]) return;
    this.playNotifSound();

    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const title = msg.senderName || this.currentPeer?.username || 'Voxo';
    const body = msg.text || (msg.mediaType === 'video' ? 'Sent a video' : 'Sent a photo');
    const opts = {
      body,
      icon: './icon-192.png?v=89',
      badge: './favicon.png?v=89',
      tag: msg.chatId || this.currentChatId || 'voxo-msg',
      renotify: true,
      vibrate: [180, 80, 180]
    };
    await this.showSystemNotification(title, opts);
  },

  urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  },

  async registerWebPush() {
    const me = this.currentUser;
    if (!me || !pushConfig?.workerUrl || !pushConfig?.vapidPublicKey) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if (Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const expectedKey = this.urlBase64ToUint8Array(pushConfig.vapidPublicKey);
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options?.applicationServerKey) {
        const cur = new Uint8Array(sub.options.applicationServerKey);
        const mismatch = cur.length !== expectedKey.length || cur.some((v, i) => v !== expectedKey[i]);
        if (mismatch) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey
        });
      }
      const subJson = sub.toJSON();
      if (!subJson?.endpoint) return;
      const subKey = btoa(subJson.endpoint).replace(/[^a-zA-Z0-9]/g, '').slice(-24);
      await rtdbSet(rtdbRef(rtdb, `rtPushSubs/${me.uid}/${subKey}`), {
        endpoint: subJson.endpoint,
        keys: subJson.keys || {},
        updatedAt: rtdbServerTimestamp()
      });
    } catch {}
  },

  async notifyPeerClosedPush(chatId, bodyText, targetPeer = null) {
    const me = this.currentUser;
    const peer = targetPeer || this.currentPeer;
    if (!me || !peer || peer.isSelf || !pushConfig?.workerUrl) return;
    const targetUids = peer.isGroup
      ? Object.keys(peer.members || {}).filter((u) => peer.members[u] && u !== me.uid)
      : [peer.uid];
    const senderTitle = peer.isGroup ? `${peer.displayName || 'Group'}: ${me.displayName || 'User'}` : (me.displayName || 'Voxo');
    for (const uid of targetUids) {
      rtdbGet(rtdbRef(rtdb, `rtPushSubs/${uid}`)).then((snap) => {
        const subs = snap.val() || {};
        Object.values(subs).forEach((subscription) => {
          if (!subscription?.endpoint) return;
          fetch(pushConfig.workerUrl, {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subscription,
              payload: { title: senderTitle, body: String(bodyText || 'New message').slice(0, 140), chatId }
            })
          }).catch(() => {});
        });
      }).catch(() => {});
    }
  },

  async showSystemNotification(title, opts) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if ('serviceWorker' in navigator) {
      try {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, rej) => setTimeout(() => rej(new Error('sw_timeout')), 1500))
        ]);
        if (reg?.showNotification) {
          await reg.showNotification(title, opts);
          return;
        }
      } catch {}
    }
    try {
      const n = new Notification(title, opts);
      n.onclick = () => { window.focus(); n.close(); };
    } catch {}
  },

  formatDateLabel(ts) {
    const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : new Date());
    const today = new Date();
    const yest = new Date();
    yest.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  },

  updateAppAndFaviconBadge(count) {
    try {
      if ('setAppBadge' in navigator) {
        if (count > 0) navigator.setAppBadge(count).catch(() => {});
        else navigator.clearAppBadge().catch(() => {});
      }
    } catch {}

    const link = document.querySelector('link[rel="icon"]');
    if (!link) return;
    if (!count || count <= 0) {
      link.href = './favicon.png?v=89';
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 64, 64);

      const label = count > 9 ? '9+' : String(count);
      ctx.fillStyle = '#0d9488';
      ctx.beginPath();
      ctx.arc(46, 18, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px Inter, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 46, 19);
      link.href = c.toDataURL('image/png');
    };
    img.src = './favicon.png?v=89';
  },

  updateNotifButton() {
    const btn = document.getElementById('notif-btn');
    if (!btn || !('Notification' in window)) return;
    const granted = Notification.permission === 'granted';
    btn.classList.toggle('notif-active', granted);
    btn.title = granted ? 'Notifications ON' : 'Click to enable Notifications';
  },

  markMessagesAsRead() {
    if (document.hidden || !this.currentChatId || !this.currentUser) return;
    const myUid = this.currentUser.uid;
    let markedRt = false;
    this.messages.forEach((msg) => {
      if (msg.senderId !== myUid && !hasUid(msg.readBy, myUid)) {
        if (msg._isRtdb) {
          markedRt = true;
          msg.readBy = Array.isArray(msg.readBy) ? [...msg.readBy, myUid] : { ...(msg.readBy || {}), [myUid]: true };
          rtdbUpdate(rtdbRef(rtdb, `rtMessages/${this.currentChatId}/${msg.id}/readBy`), {
            [myUid]: true
          }).catch(() => {});
        }
      }
    });
    const chatObj = this.peers.find((p) => (p.chatId || getChatId(myUid, p.uid)) === this.currentChatId);
    const lastTs = Math.max(
      toMillis(chatObj?.lastMessageTime),
      this.messages.length ? toMillis(this.messages[this.messages.length - 1].timestamp || this.messages[this.messages.length - 1].clientTime) : 0
    );
    if (lastTs > 0) {
      this._localReadTs = this._localReadTs || {};
      if ((this._localReadTs[this.currentChatId] || 0) < lastTs) {
        this._localReadTs[this.currentChatId] = lastTs;
        try { localStorage.setItem(`voxo_read_ts_${myUid}`, JSON.stringify(this._localReadTs)); } catch {}
      }
    }
    const needParentSync = chatObj && !hasUid(chatObj.lastMessageReadBy, myUid);
    if (markedRt || needParentSync) {
      delete this.chatUnreadMap[this.currentChatId];
      if (chatObj) {
        chatObj.lastMessageReadBy = Array.isArray(chatObj.lastMessageReadBy)
          ? [...chatObj.lastMessageReadBy, myUid]
          : { ...(chatObj.lastMessageReadBy || {}), [myUid]: true };
      }
      if (this.currentPeer) {
        this.currentPeer.lastMessageReadBy = Array.isArray(this.currentPeer.lastMessageReadBy)
          ? [...this.currentPeer.lastMessageReadBy, myUid]
          : { ...(this.currentPeer.lastMessageReadBy || {}), [myUid]: true };
      }
      rtdbUpdate(rtdbRef(rtdb, `rtChatMeta/${this.currentChatId}/lastMessageReadBy`), {
        [myUid]: true
      }).catch(() => {});
      this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
    }
  },

  scrollToMessage(msgId) {
    const el = document.querySelector(`.msg-row[data-id="${CSS.escape(msgId)}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },

  updatePinnedBanner() {
    const banner = document.getElementById('pinned-banner');
    const textEl = document.getElementById('pinned-banner-text');
    if (!banner || !textEl) return;
    const pinned = this.messages.filter((m) => m.pinned && !m.deleted);
    if (pinned.length === 0) {
      banner.classList.add('hidden');
      return;
    }
    const latest = pinned[pinned.length - 1];
    textEl.textContent = latest.text || (latest.mediaType === 'video' ? 'Pinned Video' : 'Pinned Photo');
    banner.classList.remove('hidden');
  },

  async sendMessage() {
    const input = document.getElementById('message-input');
    const text = (input?.value || '').trim();
    if (!text || !this.currentChatId || !this.currentUser) return;

    const myUid = this.currentUser.uid;
    const chatId = this.currentChatId;

    input.value = '';
    input.style.height = 'auto';
    document.getElementById('send-btn').disabled = true;

    if (this.editingMsgId) {
      const msgId = this.editingMsgId;
      const existing = this.messages.find((m) => m.id === msgId);
      const isLast = this.messages[this.messages.length - 1]?.id === msgId;
      this.clearReplyOrEdit();
      try {
        if (existing?._isRtdb) {
          await rtdbUpdate(rtdbRef(rtdb, `rtMessages/${chatId}/${msgId}`), { text, edited: true });
        } else {
          await updateDoc(doc(db, 'chats', chatId, 'messages', msgId), { text, edited: true });
        }
        if (isLast) {
          rtdbUpdate(rtdbRef(rtdb, `rtChatMeta/${chatId}`), { lastMessage: text }).catch(() => {});
        }
      } catch (err) {
        showToast(`Edit failed: ${err.message}`);
      }
      return;
    }

    const payload = {
      senderId: myUid,
      senderName: this.currentUser.displayName || 'User',
      text,
      type: 'text',
      timestamp: rtdbServerTimestamp(),
      clientTime: Date.now(),
      readBy: { [myUid]: true },
      reactions: {},
      pinned: false,
      deleted: false,
      edited: false
    };

    if (this.replyTo) {
      payload.replyTo = this.replyTo;
      this.clearReplyOrEdit();
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('Offline: message will send when back online.');
    }

    try {
      const box = document.getElementById('messages-container');
      await Promise.all([
        rtdbPush(rtdbRef(rtdb, `rtMessages/${chatId}`), payload),
        rtdbSet(rtdbRef(rtdb, `rtChatMeta/${chatId}`), {
          lastMessage: text,
          lastMessageSender: myUid,
          lastMessageReadBy: { [myUid]: true },
          lastMessageDeliveredTo: {},
          lastMessageTime: rtdbServerTimestamp()
        })
      ]);
      if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      this.sendTyping(false);
      this.notifyPeerClosedPush(chatId, text);
    } catch (err) {
      showToast(`Send failed: ${err.message}`);
    }
  },

  async handleMediaSelect(fileOrList) {
    const files = (fileOrList && typeof fileOrList.length === 'number' && !(fileOrList instanceof File))
      ? Array.from(fileOrList)
      : (fileOrList ? [fileOrList] : []);
    if (!files.length || !this.currentChatId || !this.currentUser) return;
    if (files.length > 1) {
      await this.uploadMultipleFiles(files);
      return;
    }
    const file = files[0];
    const isImg = file.type.startsWith('image/');
    const isVid = file.type.startsWith('video/');
    if (file.size > MAX_MEDIA_BYTES) {
      showToast('File too large! Maximum limit is 50 MB.');
      return;
    }

    const { cloudName, uploadPreset } = cloudinaryConfig || {};
    if (!cloudName || !uploadPreset) {
      showToast('Media upload setup pending: add Cloudinary cloudName & uploadPreset.');
      return;
    }

    this.pendingMediaFile = file;
    this._mediaEdited = false;
    this._mediaEditorState = null;
    if (this._pendingObjUrl) {
      URL.revokeObjectURL(this._pendingObjUrl);
      this._pendingObjUrl = null;
    }
    const previewBox = document.getElementById('media-send-preview');
    const toolbar = document.getElementById('media-edit-toolbar');
    const voChk = document.getElementById('media-view-once-chk');
    const blurBtn = document.getElementById('media-blur-btn');
    const captionInput = document.getElementById('media-caption-input');
    const modal = document.getElementById('media-send-modal');
    if (captionInput) captionInput.value = '';
    if (voChk) voChk.checked = false;
    if (blurBtn) blurBtn.classList.remove('active');
    const objUrl = URL.createObjectURL(file);
    this._pendingObjUrl = objUrl;
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    if (isVid || !isImg) {
      if (toolbar) toolbar.classList.add('hidden');
      if (previewBox) {
        previewBox.innerHTML = isVid
          ? `<video src="${objUrl}" controls></video><span class="media-send-meta">${escapeHtml(file.name)} · ${sizeMb} MB</span>`
          : `<div class="msg-doc-card" style="justify-content:center;padding:18px;">📄 ${escapeHtml(file.name)} · ${sizeMb} MB</div>`;
      }
      modal?.showModal();
      return;
    }

    if (toolbar) toolbar.classList.remove('hidden');
    if (previewBox) {
      previewBox.innerHTML = '<canvas id="media-crop-canvas"></canvas><span class="media-send-meta" id="media-edit-meta">Drag on photo to crop · or toggle Blur Pen</span>';
      const canvas = document.getElementById('media-crop-canvas');
      const img = new Image();
      img.onload = () => {
        const MAX_DIM = 1400;
        const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
        const baseCanvas = document.createElement('canvas');
        baseCanvas.width = Math.max(1, Math.round(img.width * scale));
        baseCanvas.height = Math.max(1, Math.round(img.height * scale));
        baseCanvas.getContext('2d').drawImage(img, 0, 0, baseCanvas.width, baseCanvas.height);

        const state = {
          origCanvas: baseCanvas,
          workCanvas: document.createElement('canvas'),
          blurMode: false,
          sel: null,
          dragging: false,
          sx: 0,
          sy: 0
        };
        state.workCanvas.width = baseCanvas.width;
        state.workCanvas.height = baseCanvas.height;
        state.workCanvas.getContext('2d').drawImage(baseCanvas, 0, 0);
        this._mediaEditorState = state;

        const redraw = () => {
          canvas.width = state.workCanvas.width;
          canvas.height = state.workCanvas.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(state.workCanvas, 0, 0);
          if (state.sel && state.sel.w > 4 && state.sel.h > 4) {
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(state.workCanvas, state.sel.x, state.sel.y, state.sel.w, state.sel.h, state.sel.x, state.sel.y, state.sel.w, state.sel.h);
            ctx.strokeStyle = '#2dd4bf';
            ctx.lineWidth = Math.max(2, canvas.width / 250);
            ctx.strokeRect(state.sel.x, state.sel.y, state.sel.w, state.sel.h);
            ctx.restore();
          }
        };
        state.redraw = redraw;
        redraw();

        const getPt = (e) => {
          const rect = canvas.getBoundingClientRect();
          const clientX = e.touches ? e.touches[0].clientX : e.clientX;
          const clientY = e.touches ? e.touches[0].clientY : e.clientY;
          return {
            x: Math.max(0, Math.min(canvas.width, ((clientX - rect.left) / rect.width) * canvas.width)),
            y: Math.max(0, Math.min(canvas.height, ((clientY - rect.top) / rect.height) * canvas.height))
          };
        };

        const paintBlur = (pt) => {
          const wctx = state.workCanvas.getContext('2d');
          const r = Math.max(14, Math.round(state.workCanvas.width / 28));
          wctx.save();
          wctx.beginPath();
          wctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          wctx.clip();
          wctx.fillStyle = '#0f172a';
          wctx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);
          wctx.restore();
          this._mediaEdited = true;
          redraw();
        };

        const onDown = (e) => {
          const pt = getPt(e);
          state.dragging = true;
          state.sx = pt.x;
          state.sy = pt.y;
          if (state.blurMode) {
            paintBlur(pt);
          } else {
            state.sel = { x: pt.x, y: pt.y, w: 0, h: 0 };
            redraw();
          }
        };
        const onMove = (e) => {
          if (!state.dragging) return;
          const pt = getPt(e);
          if (state.blurMode) {
            paintBlur(pt);
          } else {
            state.sel = {
              x: Math.min(state.sx, pt.x),
              y: Math.min(state.sy, pt.y),
              w: Math.abs(pt.x - state.sx),
              h: Math.abs(pt.y - state.sy)
            };
            redraw();
          }
        };
        const onUp = () => { state.dragging = false; };
        canvas.onmousedown = onDown;
        canvas.onmousemove = onMove;
        window.addEventListener('mouseup', onUp, { once: false });
        canvas.ontouchstart = (e) => { e.preventDefault(); onDown(e); };
        canvas.ontouchmove = (e) => { e.preventDefault(); onMove(e); };
        canvas.ontouchend = onUp;
      };
      img.src = objUrl;
    }
    modal?.showModal();
  },

  async uploadPendingMedia(captionText = '') {
    let file = this.pendingMediaFile;
    this.pendingMediaFile = null;
    const viewOnce = Boolean(document.getElementById('media-view-once-chk')?.checked);
    const editor = this._mediaEditorState;
    const wasEdited = this._mediaEdited;
    this._mediaEditorState = null;
    this._mediaEdited = false;
    if (this._pendingObjUrl) {
      URL.revokeObjectURL(this._pendingObjUrl);
      this._pendingObjUrl = null;
    }
    if (!file || !this.currentChatId || !this.currentUser) return;

    if (wasEdited && editor?.workCanvas && file.type.startsWith('image/')) {
      try {
        const blob = await new Promise((res) => editor.workCanvas.toBlob(res, 'image/jpeg', 0.92));
        if (blob) {
          file = new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
        }
      } catch {}
    }

    const targetChatId = this.currentChatId;
    const myUid = this.currentUser.uid;
    const myName = this.currentUser.displayName || 'User';

    const { cloudName, uploadPreset } = cloudinaryConfig || {};
    const progressWrap = document.getElementById('upload-progress');
    const progressLabel = document.getElementById('upload-label');
    const progressFill = document.getElementById('upload-fill');
    progressWrap.classList.remove('hidden');

    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    formData.append('folder', `voxo/${targetChatId}`);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        progressLabel.textContent = `Uploading... ${pct}%`;
        progressFill.style.width = `${pct}%`;
      }
    };

    xhr.onload = async () => {
      progressWrap.classList.add('hidden');
      progressFill.style.width = '0%';
      if (xhr.status < 200 || xhr.status >= 300) {
        showToast('Upload failed. Check Cloudinary preset.');
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText);
        const url = data.secure_url;
        const mediaType = file.type.startsWith('video/') ? 'video' : (file.type.startsWith('image/') ? 'image' : 'file');
        const cleanCaption = String(captionText || '').trim();
        await Promise.all([
          rtdbPush(rtdbRef(rtdb, `rtMessages/${targetChatId}`), {
            senderId: myUid,
            senderName: myName,
            text: cleanCaption,
            mediaUrl: url,
            mediaType,
            fileName: mediaType === 'file' ? file.name : '',
            type: mediaType,
            viewOnce: mediaType === 'image' && viewOnce,
            timestamp: rtdbServerTimestamp(),
            clientTime: Date.now(),
            readBy: { [myUid]: true },
            reactions: {},
            pinned: false,
            deleted: false,
            edited: false
          }),
          rtdbSet(rtdbRef(rtdb, `rtChatMeta/${targetChatId}`), {
            lastMessage: viewOnce ? '1️⃣ View-once photo' : (cleanCaption || (mediaType === 'video' ? 'Sent a video' : (mediaType === 'file' ? `📄 ${file.name}` : 'Sent a photo'))),
            lastMessageSender: myUid,
            lastMessageReadBy: { [myUid]: true },
            lastMessageDeliveredTo: {},
            lastMessageTime: rtdbServerTimestamp()
          })
        ]);
        this.notifyPeerClosedPush(targetChatId, viewOnce ? 'View-once photo' : (cleanCaption || (mediaType === 'video' ? 'Sent a video' : (mediaType === 'file' ? `📄 ${file.name}` : 'Sent a photo'))));
      } catch (err) {
        showToast(`Upload error: ${err.message}`);
      }
    };

    xhr.onerror = () => {
      progressWrap.classList.add('hidden');
      progressFill.style.width = '0%';
      showToast('Network error during upload.');
    };

    xhr.send(formData);
  },

  async toggleReaction(msgId, emoji) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg || !this.currentUser || !this.currentChatId) return;

    const myUid = this.currentUser.uid;
    const reactions = { ...(msg.reactions || {}) };
    const list = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
    const idx = list.indexOf(myUid);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(myUid);

    if (list.length === 0) delete reactions[emoji];
    else reactions[emoji] = list;

    if (msg._isRtdb) {
      await rtdbUpdate(rtdbRef(rtdb, `rtMessages/${this.currentChatId}/${msgId}`), { reactions });
    } else {
      await updateDoc(doc(db, 'chats', this.currentChatId, 'messages', msgId), { reactions });
    }
  },

  async togglePin(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg || !this.currentChatId) return;
    if (msg._isRtdb) {
      await rtdbUpdate(rtdbRef(rtdb, `rtMessages/${this.currentChatId}/${msgId}`), {
        pinned: !msg.pinned
      });
    } else {
      await updateDoc(doc(db, 'chats', this.currentChatId, 'messages', msgId), {
        pinned: !msg.pinned
      });
    }
    showToast(msg.pinned ? 'Message unpinned' : 'Message pinned');
  },

  async deleteMessage(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg || !this.currentChatId || msg.senderId !== this.currentUser?.uid) return;
    const chatId = this.currentChatId;
    const patch = { deleted: true, text: '', mediaUrl: '', pinned: false };
    if (msg._isRtdb) {
      await rtdbUpdate(rtdbRef(rtdb, `rtMessages/${chatId}/${msgId}`), patch);
    } else {
      await updateDoc(doc(db, 'chats', chatId, 'messages', msgId), patch);
    }
    const last = this.messages[this.messages.length - 1];
    if (last && last.id === msgId) {
      rtdbUpdate(rtdbRef(rtdb, `rtChatMeta/${chatId}`), {
        lastMessage: 'This message was deleted'
      }).catch(() => {});
    }
  },

  startReply(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg) return;
    this.editingMsgId = null;
    this.replyTo = {
      id: msg.id,
      senderName: msg.senderName || 'User',
      text: msg.text || (msg.mediaType === 'video' ? 'Video' : 'Photo')
    };
    document.getElementById('reply-preview-title').textContent = `Replying to ${this.replyTo.senderName}`;
    document.getElementById('reply-preview-text').textContent = this.replyTo.text;
    document.getElementById('reply-preview').classList.remove('hidden');
    document.getElementById('message-input').focus();
  },

  startEdit(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg || msg.senderId !== this.currentUser?.uid || !msg.text) return;
    this.replyTo = null;
    this.editingMsgId = msg.id;
    document.getElementById('reply-preview-title').textContent = 'Editing message';
    document.getElementById('reply-preview-text').textContent = msg.text;
    document.getElementById('reply-preview').classList.remove('hidden');
    const input = document.getElementById('message-input');
    input.value = msg.text;
    input.focus();
    document.getElementById('send-btn').disabled = false;
  },

  clearReplyOrEdit() {
    this.replyTo = null;
    this.editingMsgId = null;
    document.getElementById('reply-preview').classList.add('hidden');
  },

  openContextMenu(msgId, x, y) {
    this.activeContextMsgId = msgId;
    const msg = this.messages.find((m) => m.id === msgId);
    const isMine = msg?.senderId === this.currentUser?.uid;

    const menu = document.getElementById('context-menu');
    const copyBtn = menu.querySelector('[data-action="copy"]');
    const editBtn = menu.querySelector('[data-action="edit"]');
    const delBtn = menu.querySelector('[data-action="delete"]');
    if (copyBtn) copyBtn.classList.toggle('hidden', !msg?.text);
    if (editBtn) editBtn.classList.toggle('hidden', !isMine || !msg?.text);
    if (delBtn) delBtn.classList.toggle('hidden', !isMine);

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 185;
    const mh = menu.offsetHeight || 250;
    const left = Math.min(x, window.innerWidth - mw - 8);
    const top = Math.min(y, window.innerHeight - mh - 8);
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  },

  openReactionPicker(msgId) {
    this.activeContextMsgId = msgId;
    const picker = document.getElementById('reaction-picker');
    const menu = document.getElementById('context-menu');
    picker.classList.remove('hidden');
    const rawLeft = parseFloat(menu.style.left || '20') || 20;
    const rawTop = parseFloat(menu.style.top || '120') || 120;
    const pw = picker.offsetWidth || 240;
    const ph = picker.offsetHeight || 48;
    picker.style.left = `${Math.max(8, Math.min(rawLeft, window.innerWidth - pw - 8))}px`;
    picker.style.top = `${Math.max(8, Math.min(rawTop, window.innerHeight - ph - 8))}px`;
  },

  openMediaPreview(url, type, meta = null) {
    if (!isAllowedMediaUrl(url)) {
      showToast('Blocked untrusted media URL.');
      return;
    }
    const modal = document.getElementById('media-modal');
    const box = document.getElementById('media-container');
    const dlBtn = document.getElementById('media-download-btn');
    const copyBtn = document.getElementById('media-copy-btn');
    const isViewOnce = Boolean(meta?.viewOnce);
    this.activeMediaPreview = { url, type };
    if (copyBtn) copyBtn.classList.toggle('hidden', type === 'video' || isViewOnce);
    if (dlBtn) {
      dlBtn.classList.toggle('hidden', isViewOnce);
      dlBtn.dataset.url = url;
    }
    box.innerHTML = '';
    const el = document.createElement(type === 'video' ? 'video' : 'img');
    el.src = url;
    if (type === 'video') {
      el.controls = true;
      el.autoplay = true;
    } else {
      el.crossOrigin = 'anonymous';
      el.alt = 'Preview';
    }
    box.appendChild(el);
    modal.showModal();
    if (isViewOnce && !meta?.isSent && meta?.msgId && this.currentChatId && this.currentUser) {
      rtdbUpdate(rtdbRef(rtdb, `rtMessages/${this.currentChatId}/${meta.msgId}/viewedBy`), {
        [this.currentUser.uid]: true
      }).catch(() => {});
    }
  },

  updatePinChatButton() {
    const btn = document.getElementById('pin-chat-btn');
    if (!btn) return;
    const isPinned = Boolean(this.currentPeer && this.userPrefs?.pinnedChats?.[this.currentPeer.uid]);
    btn.classList.toggle('active', isPinned);
  },

  async togglePinChat() {
    const me = this.currentUser;
    const peer = this.currentPeer;
    if (!me || !peer || peer.isSelf) return;
    const isPinned = Boolean(this.userPrefs?.pinnedChats?.[peer.uid]);
    try {
      if (isPinned) {
        await rtdbRemove(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/pinnedChats/${peer.uid}`));
        showToast('Chat unpinned');
      } else {
        await rtdbSet(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/pinnedChats/${peer.uid}`), true);
        showToast('Chat pinned to top!');
      }
    } catch {
      showToast('Failed to update pin');
    }
  },

  async markCurrentChatUnread() {
    const me = this.currentUser;
    const chatId = this.currentChatId;
    if (!me || !chatId) return;
    try {
      await rtdbSet(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/manualUnread/${chatId}`), true);
      this.closeChat();
      showToast('Marked as unread');
    } catch {
      showToast('Failed to mark unread');
    }
  },

  openSavedMessages() {
    const me = this.currentUser;
    if (!me) return;
    this.openChatWith({
      uid: me.uid,
      username: 'Saved Messages',
      displayName: 'Saved Messages',
      chatId: `self_${me.uid}`,
      isSelf: true
    });
  },

  async toggleStarMessage(msgId) {
    const me = this.currentUser;
    const chatId = this.currentChatId;
    const msg = this.messages.find((m) => m.id === msgId);
    if (!me || !chatId || !msg || msg.deleted) return;
    const key = `${chatId}_${msgId}`;
    const isStarred = Boolean(this.userPrefs?.starredMessages?.[key]);
    try {
      if (isStarred) {
        await rtdbRemove(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/starredMessages/${key}`));
        showToast('Removed from Starred');
      } else {
        await rtdbSet(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/starredMessages/${key}`), {
          chatId,
          msgId,
          senderName: msg.senderName || 'User',
          text: msg.text || (msg.mediaType ? `[${msg.mediaType}]` : ''),
          timestamp: Date.now()
        });
        showToast('Message starred!');
      }
    } catch {
      showToast('Failed to star message');
    }
  },

  openStarredModal() {
    const list = document.getElementById('starred-list');
    const empty = document.getElementById('starred-empty');
    if (!list || !empty) return;
    const items = Object.values(this.userPrefs?.starredMessages || {})
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    list.innerHTML = '';
    empty.classList.toggle('hidden', items.length > 0);
    items.forEach((item) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong>${escapeHtml(item.senderName || 'User')}:</strong> ${escapeHtml(item.text || '')}`;
      li.onclick = () => {
        document.getElementById('starred-modal')?.close();
        const peer = this.peers.find((p) => (p.chatId || getChatId(this.currentUser?.uid, p.uid)) === item.chatId);
        if (peer) {
          this.openChatWith(peer).then(() => setTimeout(() => this.scrollToMessage(item.msgId), 250));
        } else if (item.chatId === `self_${this.currentUser?.uid}`) {
          this.openSavedMessages();
        }
      };
      list.appendChild(li);
    });
    document.getElementById('starred-modal')?.showModal();
  },

  async uploadProfileDp(file) {
    const me = this.currentUser;
    if (!me || !file || !file.type?.startsWith('image/')) return;
    showToast('Uploading profile photo...');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', cloudinaryConfig.uploadPreset);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudinaryConfig.cloudName}/image/upload`, {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (!data.secure_url || !isAllowedMediaUrl(data.secure_url)) {
        showToast('DP upload failed');
        return;
      }
      await rtdbUpdate(rtdbRef(rtdb, `rtProfiles/${me.uid}`), { dpUrl: data.secure_url });
      showToast('Profile photo updated!');
    } catch {
      showToast('DP upload error');
    }
  },

  async removeProfileDp() {
    const me = this.currentUser;
    if (!me) return;
    try {
      await rtdbUpdate(rtdbRef(rtdb, `rtProfiles/${me.uid}`), { dpUrl: '' });
      showToast('Profile photo removed');
    } catch {
      showToast('Failed to remove photo');
    }
  },

  async uploadMultipleFiles(files) {
    const { cloudName, uploadPreset } = cloudinaryConfig || {};
    const targetChatId = this.currentChatId;
    const me = this.currentUser;
    if (!cloudName || !uploadPreset || !targetChatId || !me) return;
    let sent = 0;
    for (const file of files) {
      if (file.size > MAX_MEDIA_BYTES) continue;
      showToast(`Uploading ${sent + 1}/${files.length}...`);
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', uploadPreset);
      fd.append('folder', `voxo/${targetChatId}`);
      try {
        const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`, {
          method: 'POST',
          body: fd
        });
        const data = await res.json();
        if (!data.secure_url || !isAllowedMediaUrl(data.secure_url)) continue;
        const mediaType = file.type.startsWith('video/') ? 'video' : (file.type.startsWith('image/') ? 'image' : 'file');
        await Promise.all([
          rtdbPush(rtdbRef(rtdb, `rtMessages/${targetChatId}`), {
            senderId: me.uid,
            senderName: me.displayName || 'User',
            text: '',
            mediaUrl: data.secure_url,
            mediaType,
            fileName: mediaType === 'file' ? file.name : '',
            type: mediaType,
            timestamp: rtdbServerTimestamp(),
            clientTime: Date.now(),
            readBy: { [me.uid]: true },
            reactions: {},
            pinned: false,
            deleted: false,
            edited: false
          }),
          rtdbSet(rtdbRef(rtdb, `rtChatMeta/${targetChatId}`), {
            lastMessage: mediaType === 'file' ? `📄 ${file.name}` : (mediaType === 'video' ? 'Sent a video' : 'Sent a photo'),
            lastMessageSender: me.uid,
            lastMessageReadBy: { [me.uid]: true },
            lastMessageDeliveredTo: {},
            lastMessageTime: rtdbServerTimestamp()
          })
        ]);
        sent += 1;
      } catch {}
    }
    if (sent > 0) {
      showToast(`Sent ${sent} file(s)!`);
      this.notifyPeerClosedPush(targetChatId, `Sent ${sent} file(s)`);
    }
  },

  applyChatTheme(chatId) {
    const view = document.getElementById('chat-active-view');
    if (!view) return;
    const shared = (chatId && this.currentChatId === chatId && this._sharedChatTheme) || {};
    const theme = (shared.wallpaper || shared.color) ? shared : ((chatId && this.userPrefs?.chatThemes?.[chatId]) || {});
    view.setAttribute('data-wallpaper', theme.wallpaper || 'default');
    view.setAttribute('data-chat-color', theme.color || 'default');
  },

  toggleChatInfoPanel(forceOpen) {
    const panel = document.getElementById('chat-info-panel');
    if (!panel) return;
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !shouldOpen);
    if (shouldOpen) this.renderChatInfoPanel();
  },

  renderChatInfoPanel() {
    const peer = this.currentPeer;
    const chatId = this.currentChatId;
    if (!peer || !chatId) return;
    const displayName = this.getPeerName(peer);
    const nameEl = document.getElementById('info-peer-name');
    const statusEl = document.getElementById('info-peer-status');
    const avatarEl = document.getElementById('info-peer-avatar');
    if (nameEl) nameEl.textContent = displayName;
    if (statusEl) {
      const mCount = Object.keys(peer.members || {}).filter((k) => peer.members[k]).length;
      statusEl.textContent = peer.isSelf
        ? 'Personal Saved Notes'
        : (peer.isGroup ? `Private Group · ${mCount} members` : (peer.isOnline ? 'Online' : 'Offline'));
    }
    const bioInfoEl = document.getElementById('info-peer-bio');
    if (bioInfoEl) {
      const bio = (!peer.isSelf && !peer.isGroup && peer.bio) ? String(peer.bio).trim() : '';
      bioInfoEl.textContent = bio;
      bioInfoEl.classList.toggle('hidden', !bio);
    }
    if (avatarEl) {
      if (peer.isSelf) avatarEl.textContent = '★';
      else this.setAvatarContent(avatarEl, displayName, peer.dpUrl, peer.dpPrivacy);
    }

    const grpSec = document.getElementById('group-admin-section');
    const grpMgr = document.getElementById('group-members-manage');
    if (grpSec) grpSec.classList.toggle('hidden', !peer.isGroup);
    if (peer.isGroup && grpMgr) {
      const meUid = this.currentUser?.uid;
      const isAdmin = Boolean(peer.admins?.[meUid]);
      const iconBtn = document.getElementById('group-icon-edit-btn');
      if (iconBtn) iconBtn.classList.toggle('hidden', !isAdmin);
      grpMgr.innerHTML = '';
      const members = Object.keys(peer.members || {}).filter((k) => peer.members[k]);
      members.forEach((uid) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
        const peerObj = uid === meUid ? { username: `${this.currentUser?.displayName || 'You'} (You)` } : (this.peers.find((p) => p.uid === uid) || { uid, username: uid.slice(0, 8) });
        const label = document.createElement('span');
        label.textContent = `${this.getPeerName(peerObj)}${peer.admins?.[uid] ? ' · Admin' : ''}`;
        row.appendChild(label);
        if (isAdmin && uid !== meUid) {
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'btn btn-secondary btn-sm';
          rmBtn.textContent = 'Remove';
          rmBtn.onclick = () => this.removeGroupMember(peer.uid, uid);
          row.appendChild(rmBtn);
        }
        grpMgr.appendChild(row);
      });
    }
    const muteChk = document.getElementById('chat-mute-chk');
    if (muteChk) muteChk.checked = Boolean(this.userPrefs?.mutedChats?.[chatId]);
    const shared = this._sharedChatTheme || {};
    const theme = (shared.wallpaper || shared.color) ? shared : (this.userPrefs?.chatThemes?.[chatId] || {});
    const wpSel = document.getElementById('chat-wallpaper-select');
    if (wpSel) wpSel.value = theme.wallpaper || 'default';
    document.querySelectorAll('#chat-color-swatches .color-swatch').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.color === (theme.color || 'default'));
    });

    const grid = document.getElementById('chat-info-media-grid');
    if (grid) {
      grid.innerHTML = '';
      const mediaMsgs = this.messages.filter((m) => !m.deleted && !m.viewOnce && m.mediaUrl && isAllowedMediaUrl(m.mediaUrl));
      if (!mediaMsgs.length) {
        grid.innerHTML = '<span class="hint" style="grid-column:1/-1;">No shared media yet</span>';
      } else {
        mediaMsgs.slice(-18).reverse().forEach((m) => {
          if (m.mediaType === 'image') {
            const img = document.createElement('img');
            img.className = 'chat-info-media-thumb';
            img.src = m.mediaUrl;
            img.alt = 'Shared photo';
            img.onclick = () => this.openMediaPreview(m.mediaUrl, 'image');
            grid.appendChild(img);
          } else {
            const badge = document.createElement('a');
            badge.className = 'chat-info-media-thumb';
            badge.style.display = 'flex';
            badge.style.alignItems = 'center';
            badge.style.justifyContent = 'center';
            badge.style.fontSize = '1.2rem';
            badge.style.textDecoration = 'none';
            badge.href = m.mediaUrl;
            badge.target = '_blank';
            badge.rel = 'noopener noreferrer';
            badge.textContent = m.mediaType === 'video' ? '🎬' : '📄';
            grid.appendChild(badge);
          }
        });
      }
    }
  },

  openMessageInfoModal(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    const body = document.getElementById('msg-info-body');
    const modal = document.getElementById('msg-info-modal');
    if (!msg || !body || !modal) return;
    const peerUid = this.currentPeer?.uid;
    const isRead = Boolean(peerUid && hasUid(msg.readBy, peerUid));
    const isDelivered = isRead || Boolean(peerUid && hasUid(msg.deliveredTo, peerUid));
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:8px;font-size:0.9rem;">
        <div><strong>Sender:</strong> ${escapeHtml(msg.senderName || 'User')}</div>
        <div><strong>Sent:</strong> ${escapeHtml(this.formatTime(msg.timestamp || msg.clientTime))}</div>
        <div><strong>Delivered:</strong> ${isDelivered ? '✓✓ Yes' : '⏳ Pending'}</div>
        <div><strong>Seen:</strong> ${isRead ? '✓✓ Read' : 'Not yet'}</div>
        ${msg.edited ? '<div><strong>Edited:</strong> Yes</div>' : ''}
      </div>
    `;
    modal.showModal();
  },

  openScheduleModal() {
    const modal = document.getElementById('schedule-modal');
    const textEl = document.getElementById('schedule-text-input');
    const timeEl = document.getElementById('schedule-time-input');
    const composer = document.getElementById('message-input');
    if (!modal || !textEl || !timeEl) return;
    textEl.value = composer?.value?.trim() || '';
    const d = new Date(Date.now() + 5 * 60000);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    timeEl.value = d.toISOString().slice(0, 16);
    modal.showModal();
  },

  async scheduleCurrentMessage() {
    const me = this.currentUser;
    const chatId = this.currentChatId;
    const text = document.getElementById('schedule-text-input')?.value?.trim();
    const dtVal = document.getElementById('schedule-time-input')?.value;
    if (!me || !chatId || !text || !dtVal) return;
    const sendAt = new Date(dtVal).getTime();
    if (Number.isNaN(sendAt)) return;
    try {
      await rtdbPush(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/scheduledMessages`), {
        chatId,
        text,
        sendAt
      });
      document.getElementById('schedule-modal')?.close();
      const composer = document.getElementById('message-input');
      if (composer) composer.value = '';
      showToast(`Scheduled for ${new Date(sendAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    } catch {
      showToast('Failed to schedule message');
    }
  },

  openNewGroupModal() {
    const list = document.getElementById('group-members-checklist');
    const nameInput = document.getElementById('group-name-input');
    const iconInput = document.getElementById('group-icon-file');
    const modal = document.getElementById('new-group-modal');
    if (!list || !modal) return;
    if (nameInput) nameInput.value = '';
    if (iconInput) iconInput.value = '';
    list.innerHTML = '';
    (this.peers || []).forEach((p) => {
      const lbl = document.createElement('label');
      lbl.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.88rem;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.uid;
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(this.getPeerName(p)));
      list.appendChild(lbl);
    });
    modal.showModal();
  },

  async createGroup(name, memberUids, iconFile) {
    const me = this.currentUser;
    const cleanName = String(name || '').trim();
    if (!me || !cleanName) return;
    let iconUrl = '';
    if (iconFile && iconFile.type?.startsWith('image/')) {
      try {
        const fd = new FormData();
        fd.append('file', iconFile);
        fd.append('upload_preset', cloudinaryConfig.uploadPreset);
        const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudinaryConfig.cloudName}/image/upload`, {
          method: 'POST',
          body: fd
        });
        const data = await res.json();
        if (data.secure_url && isAllowedMediaUrl(data.secure_url)) iconUrl = data.secure_url;
      } catch {}
    }
    const groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const members = { [me.uid]: true };
    (memberUids || []).forEach((uid) => { if (uid) members[uid] = true; });
    try {
      await rtdbSet(rtdbRef(rtdb, `rtGroups/${groupId}`), {
        name: cleanName,
        iconUrl,
        createdBy: me.uid,
        createdAt: rtdbServerTimestamp(),
        admins: { [me.uid]: true },
        members
      });
      await Promise.all(
        Object.keys(members).map((uid) => rtdbSet(rtdbRef(rtdb, `rtUserGroups/${uid}/${groupId}`), true))
      );
      document.getElementById('new-group-modal')?.close();
      showToast(`Group "${cleanName}" created!`);
    } catch {
      showToast('Failed to create group');
    }
  },

  async updateGroupIcon(file) {
    const peer = this.currentPeer;
    if (!peer?.isGroup || !file || !file.type?.startsWith('image/')) return;
    showToast('Updating group icon...');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', cloudinaryConfig.uploadPreset);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudinaryConfig.cloudName}/image/upload`, {
        method: 'POST',
        body: fd
      });
      const data = await res.json();
      if (!data.secure_url || !isAllowedMediaUrl(data.secure_url)) return;
      await rtdbUpdate(rtdbRef(rtdb, `rtGroups/${peer.uid}`), { iconUrl: data.secure_url });
      showToast('Group icon updated!');
    } catch {
      showToast('Failed to update group icon');
    }
  },

  async removeGroupMember(groupId, targetUid) {
    try {
      await rtdbRemove(rtdbRef(rtdb, `rtGroups/${groupId}/members/${targetUid}`));
      await rtdbRemove(rtdbRef(rtdb, `rtUserGroups/${targetUid}/${groupId}`));
      showToast('Member removed');
    } catch {
      showToast('Failed to remove member');
    }
  },

  async leaveCurrentGroup() {
    const me = this.currentUser;
    const peer = this.currentPeer;
    if (!me || !peer?.isGroup) return;
    try {
      await rtdbRemove(rtdbRef(rtdb, `rtUserGroups/${me.uid}/${peer.uid}`));
      await rtdbRemove(rtdbRef(rtdb, `rtGroups/${peer.uid}/members/${me.uid}`)).catch(() => {});
      this.closeChat();
      this.toggleChatInfoPanel(false);
      showToast('Left group');
    } catch {
      showToast('Failed to leave group');
    }
  },

  openForwardModal(msgId) {
    const msg = this.messages.find((m) => m.id === msgId);
    if (!msg || msg.deleted || msg.viewOnce) {
      showToast('This message cannot be forwarded.');
      return;
    }
    const list = document.getElementById('forward-peer-list');
    const modal = document.getElementById('forward-modal');
    if (!list || !modal) return;
    list.innerHTML = '';
    (this.peers || []).forEach((peer) => {
      const li = document.createElement('li');
      li.textContent = this.getPeerName(peer);
      li.onclick = async () => {
        modal.close();
        await this.forwardMessageTo(msg, peer);
      };
      list.appendChild(li);
    });
    modal.showModal();
  },

  async forwardMessageTo(msg, peer) {
    const me = this.currentUser;
    if (!me || !peer) return;
    const chatId = peer.chatId || getChatId(me.uid, peer.uid);
    const payload = {
      senderId: me.uid,
      senderName: me.displayName || 'User',
      text: msg.text || '',
      type: msg.type || 'text',
      timestamp: rtdbServerTimestamp(),
      clientTime: Date.now(),
      readBy: { [me.uid]: true },
      reactions: {},
      pinned: false,
      deleted: false,
      edited: false
    };
    if (msg.mediaUrl && isAllowedMediaUrl(msg.mediaUrl)) {
      payload.mediaUrl = msg.mediaUrl;
      payload.mediaType = msg.mediaType || 'image';
    }
    const preview = payload.text || (payload.mediaType === 'video' ? 'Forwarded video' : 'Forwarded photo');
    await Promise.all([
      rtdbPush(rtdbRef(rtdb, `rtMessages/${chatId}`), payload),
      rtdbSet(rtdbRef(rtdb, `rtChatMeta/${chatId}`), {
        lastMessage: preview,
        lastMessageSender: me.uid,
        lastMessageReadBy: { [me.uid]: true },
        lastMessageDeliveredTo: {},
        lastMessageTime: rtdbServerTimestamp()
      })
    ]);
    this.notifyPeerClosedPush(chatId, preview, peer);
    showToast(`Forwarded to ${this.getPeerName(peer)}`);
  },

  async downloadActiveMedia() {
    const { url, type } = this.activeMediaPreview || {};
    if (!url) return;
    try {
      showToast('Downloading...');
      const res = await fetch(url);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      const ext = type === 'video' ? 'mp4' : 'png';
      a.download = `voxo-${Date.now()}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  },

  async copyActiveImage() {
    const { url, type } = this.activeMediaPreview || {};
    if (!url || type === 'video') return;
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      showToast('Image copied to clipboard!');
    } catch {
      showToast('Copy failed — use Download instead.');
    }
  },

  sendPresence(isPresent) {
    if (!this.currentChatId || !this.currentUser) return;
    const sigRef = rtdbRef(rtdb, `chatSignals/${this.currentChatId}/${this.currentUser.uid}`);
    if (isPresent) {
      rtdbOnDisconnect(sigRef).update({ inChat: false, presence: 0, typing: 0 }).catch(() => {});
    }
    rtdbUpdate(sigRef, {
      inChat: Boolean(isPresent),
      presence: isPresent ? Date.now() : 0
    }).catch(() => {});
  },

  renderEmojiGrid(category, searchTerm = '') {
    const grid = document.getElementById('emoji-grid');
    if (!grid) return;
    grid.innerHTML = '';
    if (category === 'stickers') {
      grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
      STICKER_PACK.forEach((stk) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sticker-cell';
        btn.innerHTML = `${stk.art}<span>${escapeHtml(stk.label)}</span>`;
        btn.onclick = () => {
          document.getElementById('emoji-picker')?.classList.add('hidden');
          this.sendSticker(stk);
        };
        grid.appendChild(btn);
      });
      return;
    }
    grid.style.gridTemplateColumns = '';
    const list = searchTerm
      ? Object.values(EMOJI_DATA).flat()
      : (EMOJI_DATA[category] || EMOJI_DATA.smileys);
    list.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emoji-cell';
      btn.textContent = emoji;
      btn.onclick = () => {
        const input = document.getElementById('message-input');
        input.value += emoji;
        document.getElementById('send-btn').disabled = !input.value.trim();
        input.focus();
      };
      grid.appendChild(btn);
    });
  },

  async sendSticker(stk) {
    const me = this.currentUser;
    const chatId = this.currentChatId;
    if (!me || !chatId || !stk) return;
    const previewText = `${stk.art} ${stk.label}`;
    try {
      await Promise.all([
        rtdbPush(rtdbRef(rtdb, `rtMessages/${chatId}`), {
          senderId: me.uid,
          senderName: me.displayName || 'User',
          text: previewText,
          type: 'sticker',
          stickerId: stk.id,
          timestamp: rtdbServerTimestamp(),
          clientTime: Date.now(),
          readBy: { [me.uid]: true },
          reactions: {},
          pinned: false,
          deleted: false,
          edited: false
        }),
        rtdbSet(rtdbRef(rtdb, `rtChatMeta/${chatId}`), {
          lastMessage: previewText,
          lastMessageSender: me.uid,
          lastMessageReadBy: { [me.uid]: true },
          lastMessageDeliveredTo: {},
          lastMessageTime: rtdbServerTimestamp()
        })
      ]);
      this.notifyPeerClosedPush(chatId, previewText);
    } catch {
      showToast('Failed to send sticker');
    }
  },

  sendTyping(isTyping) {
    if (!this.currentChatId || !this.currentUser) return;
    const now = Date.now();
    if (isTyping && this._lastTypingSent && (now - this._lastTypingSent < 2500)) return;
    this._lastTypingSent = isTyping ? now : 0;
    rtdbUpdate(rtdbRef(rtdb, `chatSignals/${this.currentChatId}/${this.currentUser.uid}`), {
      typing: isTyping ? now : 0
    }).catch(() => {});
  },

  openPinnedModal() {
    const listEl = document.getElementById('pinned-list');
    const emptyEl = document.getElementById('pinned-empty');
    const pinned = this.messages.filter((m) => m.pinned && !m.deleted);
    listEl.innerHTML = '';
    emptyEl.classList.toggle('hidden', pinned.length > 0);
    pinned.forEach((m) => {
      const li = document.createElement('li');
      li.className = 'list-item-card';
      li.innerHTML = `<div>${escapeHtml(m.text || m.mediaType || 'Media')}</div><div class="list-item-meta">${escapeHtml(m.senderName || '')} · ${this.formatTime(m.timestamp)}</div>`;
      li.onclick = () => {
        document.getElementById('pinned-modal').close();
        this.scrollToMessage(m.id);
      };
      listEl.appendChild(li);
    });
    document.getElementById('pinned-modal').showModal();
  },

  renderSearchResults(term) {
    const listEl = document.getElementById('search-results');
    const emptyEl = document.getElementById('search-empty');
    const isGlobal = Boolean(document.getElementById('search-scope-global')?.checked);
    const q = term.trim().toLowerCase();
    listEl.innerHTML = '';
    if (!q) {
      emptyEl.classList.add('hidden');
      return;
    }
    const matches = this.messages
      .filter((m) => !m.deleted && (m.text || '').toLowerCase().includes(q))
      .map((m) => ({
        text: m.text,
        meta: `${m.senderName || ''} · ${this.formatTime(m.timestamp)}`,
        onClick: () => {
          document.getElementById('search-modal').close();
          this.scrollToMessage(m.id);
        }
      }));
    if (isGlobal) {
      (this.peers || []).forEach((p) => {
        const preview = (p.lastMessage || '').toLowerCase();
        if (preview.includes(q) || this.getPeerName(p).toLowerCase().includes(q)) {
          matches.push({
            text: `${this.getPeerName(p)}: ${p.lastMessage || ''}`,
            meta: 'Chat Preview',
            onClick: () => {
              document.getElementById('search-modal').close();
              this.openChatWith(p);
            }
          });
        }
      });
    }
    emptyEl.classList.toggle('hidden', matches.length > 0);
    matches.forEach((m) => {
      const li = document.createElement('li');
      li.className = 'list-item-card';
      li.innerHTML = `<div>${escapeHtml(m.text)}</div><div class="list-item-meta">${escapeHtml(m.meta)}</div>`;
      li.onclick = m.onClick;
      listEl.appendChild(li);
    });
  },

  exportChat() {
    if (this.messages.length === 0) {
      showToast('Nothing to export yet.');
      return;
    }
    const lines = this.messages.map((m) => {
      const t = this.formatTime(m.timestamp);
      const body = m.deleted ? '[Deleted]' : (m.text || `[${m.mediaType || 'Media'}]`);
      return `[${t}] ${m.senderName || 'User'}: ${body}`;
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `voxo-chat-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  },

  toggleDrawer(open) {
    const drawer = document.getElementById('drawer');
    if (drawer) drawer.classList.toggle('hidden', !open);
  },

  togglePrivacyShield() {
    const scr = document.getElementById('chat-screen');
    const btn = document.getElementById('privacy-btn');
    if (!scr) return;
    const on = scr.classList.toggle('privacy-on');
    btn?.classList.toggle('privacy-active', on);
    localStorage.setItem('voxo-privacy', on ? '1' : '0');
    showToast(on ? 'Privacy Shield ON (hover/tap message to read)' : 'Privacy Shield OFF');
  },

  formatTime(ts) {
    if (!ts) return '...';
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  },

  formatSidebarTime(ts) {
    if (!ts) return '';
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - targetStart) / 86400000);
    if (diffDays === 0) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (diffDays === 1) return 'Yesterday';
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    }
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: '2-digit' });
  },

  bindUIEvents() {
    // Auth <-> Register switch
    document.getElementById('show-register')?.addEventListener('click', () => this.showScreen('register-screen'));
    document.getElementById('show-login')?.addEventListener('click', () => this.showScreen('auth-screen'));

    // Sign in
    document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-error');
      const btn = document.getElementById('auth-submit');
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        await customAuth.signIn(
          document.getElementById('username').value,
          document.getElementById('password').value
        );
      } catch (err) {
        errEl.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });

    // Register
    document.getElementById('register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('reg-error');
      const btn = document.getElementById('register-submit');
      errEl.textContent = '';
      const pass = document.getElementById('reg-password').value;
      const conf = document.getElementById('reg-confirm').value;
      if (pass !== conf) {
        errEl.textContent = 'Passwords do not match.';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Creating...';
      try {
        await customAuth.signUp(
          document.getElementById('reg-username').value,
          pass,
          document.getElementById('reg-invite')?.value || ''
        );
      } catch (err) {
        errEl.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    });

    // Message input & typing
    const msgInput = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    msgInput?.addEventListener('input', () => {
      sendBtn.disabled = !msgInput.value.trim();
      msgInput.style.height = 'auto';
      msgInput.style.height = `${Math.min(msgInput.scrollHeight, 110)}px`;
      this.sendTyping(true);
      clearTimeout(this.typingTimer);
      this.typingTimer = setTimeout(() => this.sendTyping(false), 2500);
    });
    msgInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });
    sendBtn?.addEventListener('click', () => this.sendMessage());

    // Media attach + Clipboard Paste (Ctrl+V photo/screenshot) + Drag & Drop
    const mediaInput = document.getElementById('media-input');
    document.getElementById('attach-btn')?.addEventListener('click', () => mediaInput?.click());
    mediaInput?.addEventListener('change', (e) => {
      const files = e.target.files;
      if (files?.length) this.handleMediaSelect(files);
      mediaInput.value = '';
    });

    document.addEventListener('paste', (e) => {
      if (!this.currentChatId || document.querySelector('dialog[open]')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/') || item.type.startsWith('video/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            this.handleMediaSelect(file);
            return;
          }
        }
      }
    });

    document.getElementById('media-download-btn')?.addEventListener('click', () => this.downloadActiveMedia());
    document.getElementById('media-copy-btn')?.addEventListener('click', () => this.copyActiveImage());

    const msgContainer = document.getElementById('messages-container');
    msgContainer?.addEventListener('dragover', (e) => {
      e.preventDefault();
      msgContainer.classList.add('drag-over');
    });
    msgContainer?.addEventListener('dragleave', () => msgContainer.classList.remove('drag-over'));
    msgContainer?.addEventListener('drop', (e) => {
      e.preventDefault();
      msgContainer.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) this.handleMediaSelect(file);
    });

    // Reply cancel
    document.getElementById('cancel-reply-btn')?.addEventListener('click', () => this.clearReplyOrEdit());

    // Sidebar search
    document.getElementById('sidebar-search-input')?.addEventListener('input', (e) => {
      this.sidebarSearch = e.target.value;
      this.renderSidebarPeers();
      if (this._rtSentReqs?.length) {
        this.renderChatRequests(this._lastIncomingReqs || [], this._rtSentReqs);
      }
    });

    // Media Send Preview Modal + Crop/Rotate/Blur actions
    const closeMediaSend = () => {
      this.pendingMediaFile = null;
      this._mediaEditorState = null;
      this._mediaEdited = false;
      if (this._pendingObjUrl) {
        URL.revokeObjectURL(this._pendingObjUrl);
        this._pendingObjUrl = null;
      }
      document.getElementById('media-send-modal')?.close();
    };
    document.getElementById('media-send-cancel')?.addEventListener('click', closeMediaSend);
    document.getElementById('media-send-cancel-x')?.addEventListener('click', closeMediaSend);
    document.getElementById('media-send-confirm')?.addEventListener('click', () => {
      const cap = document.getElementById('media-caption-input')?.value || '';
      document.getElementById('media-send-modal')?.close();
      this.uploadPendingMedia(cap);
    });
    document.getElementById('media-rotate-btn')?.addEventListener('click', () => {
      const st = this._mediaEditorState;
      if (!st?.workCanvas) return;
      const tmp = document.createElement('canvas');
      tmp.width = st.workCanvas.height;
      tmp.height = st.workCanvas.width;
      const ctx = tmp.getContext('2d');
      ctx.translate(tmp.width / 2, tmp.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(st.workCanvas, -st.workCanvas.width / 2, -st.workCanvas.height / 2);
      st.workCanvas = tmp;
      st.sel = null;
      this._mediaEdited = true;
      st.redraw?.();
    });
    document.getElementById('media-blur-btn')?.addEventListener('click', (e) => {
      const st = this._mediaEditorState;
      if (!st) return;
      st.blurMode = !st.blurMode;
      st.sel = null;
      e.currentTarget.classList.toggle('active', st.blurMode);
      st.redraw?.();
    });
    document.getElementById('media-crop-apply-btn')?.addEventListener('click', () => {
      const st = this._mediaEditorState;
      if (!st?.sel || st.sel.w < 12 || st.sel.h < 12) {
        showToast('Drag a box on the image first to crop.');
        return;
      }
      const { x, y, w, h } = st.sel;
      const tmp = document.createElement('canvas');
      tmp.width = Math.round(w);
      tmp.height = Math.round(h);
      tmp.getContext('2d').drawImage(st.workCanvas, x, y, w, h, 0, 0, tmp.width, tmp.height);
      st.workCanvas = tmp;
      st.sel = null;
      this._mediaEdited = true;
      st.redraw?.();
      showToast('Cropped!');
    });
    document.getElementById('media-crop-reset-btn')?.addEventListener('click', () => {
      const st = this._mediaEditorState;
      if (!st?.origCanvas) return;
      st.workCanvas.width = st.origCanvas.width;
      st.workCanvas.height = st.origCanvas.height;
      st.workCanvas.getContext('2d').drawImage(st.origCanvas, 0, 0);
      st.sel = null;
      st.blurMode = false;
      document.getElementById('media-blur-btn')?.classList.remove('active');
      this._mediaEdited = false;
      st.redraw?.();
    });

    // Resizable sidebar on desktop
    const sidebarEl = document.getElementById('chat-sidebar');
    const resizerEl = document.getElementById('sidebar-resizer');
    const savedW = localStorage.getItem('voxo-sidebar-width');
    if (sidebarEl && savedW) sidebarEl.style.width = `${savedW}px`;
    if (sidebarEl && resizerEl) {
      let dragging = false;
      resizerEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        dragging = true;
        resizerEl.classList.add('dragging');
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const w = Math.min(520, Math.max(240, e.clientX));
        sidebarEl.style.width = `${w}px`;
      });
      window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        resizerEl.classList.remove('dragging');
        localStorage.setItem('voxo-sidebar-width', parseInt(sidebarEl.style.width, 10) || 300);
      });
    }

    // Mobile keyboard & viewport resize scroll polish
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        const appEl = document.getElementById('app');
        if (appEl) appEl.style.height = `${window.visualViewport.height}px`;
        const box = document.getElementById('messages-container');
        if (box) box.scrollTop = box.scrollHeight;
      });
    }
    msgInput?.addEventListener('focus', () => {
      setTimeout(() => {
        const box = document.getElementById('messages-container');
        if (box) box.scrollTop = box.scrollHeight;
      }, 250);
    });

    // Drawer
    document.getElementById('menu-btn')?.addEventListener('click', () => this.toggleDrawer(true));
    document.getElementById('sidebar-menu-btn')?.addEventListener('click', () => this.toggleDrawer(true));
    document.getElementById('close-chat-btn')?.addEventListener('click', () => this.closeChat());
    document.getElementById('welcome-new-chat-btn')?.addEventListener('click', () => {
      document.getElementById('new-chat-error').textContent = '';
      document.getElementById('new-chat-modal').showModal();
      document.getElementById('partner-username-input').focus();
    });
    document.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        this.togglePrivacyShield();
        return;
      }
      if (e.key === 'Escape' && this.currentChatId && !document.querySelector('dialog[open]')) {
        this.closeChat();
      }
    });

    if (localStorage.getItem('voxo-privacy') === '1') {
      document.getElementById('chat-screen')?.classList.add('privacy-on');
      document.getElementById('privacy-btn')?.classList.add('privacy-active');
    }
    document.getElementById('privacy-btn')?.addEventListener('click', () => this.togglePrivacyShield());
    window.addEventListener('popstate', () => {
      const openModal = document.querySelector('dialog[open]');
      if (openModal) { openModal.close(); return; }
      const drawer = document.getElementById('drawer');
      if (drawer && !drawer.classList.contains('hidden')) { this.toggleDrawer(false); return; }
      if (this.currentChatId) { this.closeChat(); }
    });
    document.getElementById('close-drawer')?.addEventListener('click', () => this.toggleDrawer(false));
    document.getElementById('drawer-backdrop')?.addEventListener('click', () => this.toggleDrawer(false));
    document.getElementById('logout-btn')?.addEventListener('click', () => {
      this.toggleDrawer(false);
      customAuth.signOut();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.sendPresence(false);
      } else {
        this.unreadCount = 0;
        document.title = 'Voxo — Private Chat';
        this.updateAppAndFaviconBadge(0);
        this.sendPresence(true);
        this.markMessagesAsRead();
      }
    });
    window.addEventListener('focus', () => {
      this.unreadCount = 0;
      document.title = 'Voxo — Private Chat';
      this.updateAppAndFaviconBadge(0);
      this.sendPresence(true);
      this.markMessagesAsRead();
    });
    window.addEventListener('blur', () => this.sendPresence(false));
    window.addEventListener('pagehide', () => this.sendPresence(false));

    this.updateNotifButton();
    document.getElementById('notif-btn')?.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        showToast('Browser notifications not supported.');
        return;
      }
      if (Notification.permission === 'granted') {
        this.registerWebPush();
        this.playNotifSound();
        await this.showSystemNotification('Voxo', {
          body: 'Notifications are active!',
          icon: './icon-192.png',
          badge: './favicon.png',
          tag: 'voxo-test'
        });
        showToast('Notifications are ON!');
        return;
      }
      const perm = await Notification.requestPermission();
      this.updateNotifButton();
      if (perm === 'granted') {
        this.registerWebPush();
        this.playNotifSound();
        await this.showSystemNotification('Voxo', {
          body: 'Notifications enabled!',
          icon: './icon-192.png',
          badge: './favicon.png',
          tag: 'voxo-test'
        });
        showToast('Notifications enabled!');
      } else {
        showToast('Please allow notifications in browser site settings.');
      }
    });

    // Drawer items
    document.querySelectorAll('.drawer-item[data-screen]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toggleDrawer(false);
        const target = btn.dataset.screen;
        if (target === 'starred') this.openStarredModal();
        if (target === 'pinned') this.openPinnedModal();
        if (target === 'search') document.getElementById('search-modal').showModal();
        if (target === 'settings') {
          document.getElementById('settings-modal').showModal();
        }
      });
    });

    document.getElementById('saved-messages-btn')?.addEventListener('click', () => this.openSavedMessages());
    document.getElementById('drawer-saved-btn')?.addEventListener('click', () => {
      this.toggleDrawer(false);
      this.openSavedMessages();
    });
    document.getElementById('pin-chat-btn')?.addEventListener('click', () => this.togglePinChat());
    document.getElementById('mark-unread-btn')?.addEventListener('click', () => this.markCurrentChatUnread());

    document.querySelectorAll('#sidebar-tabs .sidebar-tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        document.querySelectorAll('#sidebar-tabs .sidebar-tab').forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        tabBtn.classList.add('active');
        tabBtn.setAttribute('aria-selected', 'true');
        this.sidebarTab = tabBtn.dataset.tab || 'all';
        this.renderSidebarPeers();
      });
    });

    document.getElementById('my-dp-upload-btn')?.addEventListener('click', () => {
      document.getElementById('my-dp-file')?.click();
    });
    document.getElementById('my-dp-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.uploadProfileDp(f);
      e.target.value = '';
    });
    document.getElementById('my-dp-remove-btn')?.addEventListener('click', () => this.removeProfileDp());
    document.getElementById('dp-privacy-select')?.addEventListener('change', (e) => {
      const me = this.currentUser;
      if (!me) return;
      rtdbUpdate(rtdbRef(rtdb, `rtProfiles/${me.uid}`), { dpPrivacy: e.target.value || 'all' })
        .then(() => showToast('DP privacy updated'))
        .catch(() => {});
    });
    document.getElementById('my-bio-save-btn')?.addEventListener('click', () => {
      const me = this.currentUser;
      if (!me) return;
      const bio = (document.getElementById('my-bio-input')?.value || '').trim().slice(0, 50);
      rtdbUpdate(rtdbRef(rtdb, `rtProfiles/${me.uid}`), { bio })
        .then(() => showToast('Mood / Bio saved!'))
        .catch(() => showToast('Failed to save bio'));
    });
    document.getElementById('auto-clear-clipboard-chk')?.addEventListener('change', (e) => {
      const me = this.currentUser;
      if (!me) return;
      rtdbSet(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/autoClearClipboard`), Boolean(e.target.checked))
        .then(() => showToast(e.target.checked ? 'Auto-clear clipboard ON (30s)' : 'Auto-clear clipboard OFF'))
        .catch(() => {});
    });
    const toneSel = document.getElementById('notif-sound-select');
    if (toneSel) {
      toneSel.value = localStorage.getItem('voxo-notif-sound') || 'chime';
      toneSel.addEventListener('change', (e) => {
        const v = e.target.value || 'chime';
        localStorage.setItem('voxo-notif-sound', v);
        this.playNotifSound(v);
        showToast('Notification tone saved!');
      });
    }
    document.getElementById('notif-sound-test-btn')?.addEventListener('click', () => {
      this.playNotifSound(document.getElementById('notif-sound-select')?.value || 'chime');
    });

    document.getElementById('new-group-btn')?.addEventListener('click', () => this.openNewGroupModal());
    document.getElementById('drawer-new-group-btn')?.addEventListener('click', () => {
      this.toggleDrawer(false);
      this.openNewGroupModal();
    });
    document.getElementById('new-group-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('group-name-input')?.value || '';
      const iconFile = document.getElementById('group-icon-file')?.files?.[0] || null;
      const memberUids = Array.from(document.querySelectorAll('#group-members-checklist input[type="checkbox"]:checked')).map((c) => c.value);
      this.createGroup(name, memberUids, iconFile);
    });
    document.getElementById('group-icon-edit-btn')?.addEventListener('click', () => document.getElementById('group-icon-edit-file')?.click());
    document.getElementById('group-icon-edit-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.updateGroupIcon(f);
      e.target.value = '';
    });
    document.getElementById('group-leave-btn')?.addEventListener('click', () => this.leaveCurrentGroup());

    document.getElementById('new-chat-btn')?.addEventListener('click', () => {
      document.getElementById('new-chat-error').textContent = '';
      document.getElementById('new-chat-modal').showModal();
      document.getElementById('partner-username-input').focus();
    });
    document.getElementById('drawer-new-chat-btn')?.addEventListener('click', () => {
      this.toggleDrawer(false);
      document.getElementById('new-chat-error').textContent = '';
      document.getElementById('new-chat-modal').showModal();
      document.getElementById('partner-username-input').focus();
    });
    document.getElementById('new-chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.startChatByUsername(document.getElementById('partner-username-input').value);
    });

    // Header shortcuts
    document.getElementById('pinned-open-btn')?.addEventListener('click', () => this.openPinnedModal());
    document.getElementById('pinned-banner')?.addEventListener('click', () => this.openPinnedModal());
    document.getElementById('search-open-btn')?.addEventListener('click', () => {
      document.getElementById('search-modal').showModal();
      document.getElementById('search-input').focus();
    });
    document.getElementById('search-input')?.addEventListener('input', (e) => {
      this.renderSearchResults(e.target.value);
    });
    document.getElementById('search-scope-global')?.addEventListener('change', () => {
      this.renderSearchResults(document.getElementById('search-input')?.value || '');
    });
    document.getElementById('chat-more-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = document.getElementById('chat-more-menu');
      const open = menu ? menu.classList.toggle('hidden') === false : false;
      e.currentTarget?.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.getElementById('chat-more-menu')?.addEventListener('click', () => {
      document.getElementById('chat-more-menu')?.classList.add('hidden');
      document.getElementById('chat-more-btn')?.setAttribute('aria-expanded', 'false');
    });
    document.getElementById('chat-info-btn')?.addEventListener('click', () => this.toggleChatInfoPanel());
    document.getElementById('chat-info-close-btn')?.addEventListener('click', () => this.toggleChatInfoPanel(false));
    document.getElementById('chat-mute-chk')?.addEventListener('change', (e) => {
      const me = this.currentUser;
      const cid = this.currentChatId;
      if (!me || !cid) return;
      rtdbSet(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/mutedChats/${cid}`), Boolean(e.target.checked))
        .then(() => showToast(e.target.checked ? 'Chat muted' : 'Chat unmuted'))
        .catch(() => {});
    });
    document.getElementById('welcome-saved-btn')?.addEventListener('click', () => this.openSavedMessages());
    document.getElementById('chat-wallpaper-select')?.addEventListener('change', (e) => {
      const me = this.currentUser;
      const cid = this.currentChatId;
      if (!me || !cid) return;
      const wallpaper = e.target.value || 'default';
      if (this.currentPeer?.isSelf) {
        rtdbUpdate(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/chatThemes/${cid}`), { wallpaper }).catch(() => {});
        return;
      }
      rtdbUpdate(rtdbRef(rtdb, `rtChatThemes/${cid}`), { wallpaper, updatedBy: me.uid, updatedAt: rtdbServerTimestamp() })
        .then(() => showToast('Shared wallpaper updated for both!'))
        .catch(() => {});
    });
    document.querySelectorAll('#chat-color-swatches .color-swatch').forEach((sw) => {
      sw.addEventListener('click', () => {
        const me = this.currentUser;
        const cid = this.currentChatId;
        if (!me || !cid) return;
        const color = sw.dataset.color || 'default';
        if (this.currentPeer?.isSelf) {
          rtdbUpdate(rtdbRef(rtdb, `rtUserPrefs/${me.uid}/chatThemes/${cid}`), { color }).catch(() => {});
          return;
        }
        rtdbUpdate(rtdbRef(rtdb, `rtChatThemes/${cid}`), { color, updatedBy: me.uid, updatedAt: rtdbServerTimestamp() })
          .then(() => showToast('Shared theme color updated for both!'))
          .catch(() => {});
      });
    });
    document.getElementById('schedule-open-btn')?.addEventListener('click', () => this.openScheduleModal());
    document.getElementById('schedule-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.scheduleCurrentMessage();
    });

    // Close modals
    document.querySelectorAll('.modal-close-btn').forEach((btn) => {
      btn.addEventListener('click', () => document.getElementById(btn.dataset.close)?.close());
    });

    // Emoji picker
    const emojiPicker = document.getElementById('emoji-picker');
    document.getElementById('emoji-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      emojiPicker.classList.toggle('hidden');
    });
    document.querySelectorAll('.emoji-categories button').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.emoji-categories button').forEach((t) => t.setAttribute('aria-selected', 'false'));
        tab.setAttribute('aria-selected', 'true');
        this.renderEmojiGrid(tab.dataset.category);
      });
    });

    // Context menu actions
    document.querySelectorAll('#context-menu .context-menu-item').forEach((item) => {
      item.addEventListener('click', () => {
        const msgId = this.activeContextMsgId;
        const action = item.dataset.action;
        document.getElementById('context-menu').classList.add('hidden');
        if (!msgId) return;
        if (action === 'reply') this.startReply(msgId);
        if (action === 'forward') this.openForwardModal(msgId);
        if (action === 'copy') {
          const msg = this.messages.find((m) => m.id === msgId);
          if (msg?.text) {
            navigator.clipboard?.writeText(msg.text).then(() => {
              showToast(this.userPrefs?.autoClearClipboard ? 'Copied! (Clears in 30s)' : 'Copied!');
              if (this.userPrefs?.autoClearClipboard) {
                clearTimeout(this._clipClearTimer);
                this._clipClearTimer = setTimeout(() => {
                  navigator.clipboard?.writeText('').catch(() => {});
                }, 30000);
              }
            }).catch(() => {});
          }
        }
        if (action === 'react') this.openReactionPicker(msgId);
        if (action === 'star') this.toggleStarMessage(msgId);
        if (action === 'pin') this.togglePin(msgId);
        if (action === 'info') this.openMessageInfoModal(msgId);
        if (action === 'edit') this.startEdit(msgId);
        if (action === 'delete') this.deleteMessage(msgId);
      });
    });

    // Reaction picker
    document.querySelectorAll('#reaction-picker .reaction-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msgId = this.activeContextMsgId;
        document.getElementById('reaction-picker').classList.add('hidden');
        if (msgId) this.toggleReaction(msgId, btn.dataset.reaction);
      });
    });

    // Close popups on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#context-menu')) document.getElementById('context-menu')?.classList.add('hidden');
      if (!e.target.closest('#reaction-picker') && !e.target.closest('#context-menu')) {
        document.getElementById('reaction-picker')?.classList.add('hidden');
      }
      if (!e.target.closest('#emoji-picker') && !e.target.closest('#emoji-btn')) {
        emojiPicker?.classList.add('hidden');
      }
      if (!e.target.closest('#chat-more-menu') && !e.target.closest('#chat-more-btn')) {
        document.getElementById('chat-more-menu')?.classList.add('hidden');
        document.getElementById('chat-more-btn')?.setAttribute('aria-expanded', 'false');
      }
    });

    // Scroll to bottom button
    const container = document.getElementById('messages-container');
    const scrollBtn = document.getElementById('scroll-bottom-btn');
    container?.addEventListener('wheel', () => { this._autoScrollUntil = 0; }, { passive: true });
    container?.addEventListener('touchstart', () => { this._autoScrollUntil = 0; }, { passive: true });
    container?.addEventListener('scroll', () => {
      const dist = container.scrollHeight - container.scrollTop - container.clientHeight;
      scrollBtn.classList.toggle('hidden', dist < 180);
    });
    scrollBtn?.addEventListener('click', () => {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    });

    // Force Logout All Devices
    document.getElementById('force-logout-all-btn')?.addEventListener('click', async () => {
      try {
        await customAuth.forceLogoutAllDevices();
      } catch (err) {
        showToast(err.message);
      }
    });

    // Rename Partner Contact (Private Local Alias)
    document.getElementById('edit-peer-name-btn')?.addEventListener('click', () => {
      if (!this.currentPeer) return;
      const input = document.getElementById('rename-peer-input');
      if (input) input.value = this.peerAliases?.[this.currentPeer.uid] || '';
      document.getElementById('rename-peer-modal')?.showModal();
      input?.focus();
    });
    document.getElementById('rename-peer-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.currentPeer || !this.currentUser) return;
      const customName = (document.getElementById('rename-peer-input')?.value || '').trim();
      const ref = rtdbRef(rtdb, `rtAliases/${this.currentUser.uid}/${this.currentPeer.uid}`);
      if (customName) {
        await rtdbSet(ref, customName);
        showToast(`Renamed to ${customName}`);
      } else {
        await rtdbRemove(ref);
        showToast('Reset to original name');
      }
      document.getElementById('rename-peer-modal')?.close();
    });
    document.getElementById('rename-peer-reset')?.addEventListener('click', async () => {
      if (!this.currentPeer || !this.currentUser) return;
      await rtdbRemove(rtdbRef(rtdb, `rtAliases/${this.currentUser.uid}/${this.currentPeer.uid}`));
      document.getElementById('rename-peer-modal')?.close();
      showToast('Reset to original name');
    });

    // Change Password
    document.getElementById('change-pass-btn')?.addEventListener('click', async () => {
      const curr = document.getElementById('curr-pass-input')?.value || '';
      const next = document.getElementById('new-pass-input')?.value || '';
      try {
        await customAuth.changePassword(curr, next);
        document.getElementById('curr-pass-input').value = '';
        document.getElementById('new-pass-input').value = '';
        showToast('Password updated!');
      } catch (err) {
        showToast(err.message);
      }
    });
  }
};

export default chatEngine;
