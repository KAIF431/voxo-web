// Chat Engine for Voxo App
import { auth, db, customAuth } from './auth.js';

const chatEngine = {
  currentChat: null,
  messages: [],
  unsubscribers: [],

  // Initialize chat
  init: () => {
    // Listen for auth state changes
    auth.onAuthStateChanged(user => {
      if (user) {
        chatEngine.setupChatForUser(user);
      } else {
        chatEngine.showAuthScreen();
      }
    });

    // Setup UI event listeners
    chatEngine.setupEventListeners();
  },

  // Setup chat for authenticated user
  setupChatForUser: (user) => {
    // Update online status
    customAuth.updateOnlineStatus(true);

    // Load chat list
    chatEngine.loadChatList();

    // Show chat screen
    document.getElementById('auth-screen').classList.remove('active');
    document.getElementById('register-screen').classList.remove('active');
    document.getElementById('chat-screen').classList.add('active');

    // Set user info in UI
    const myName = document.getElementById('my-name');
    if (myName) myName.textContent = user.displayName;
  },

  // Load chat list
  loadChatList: async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;

      const myUsername = user.displayName;

      // Listen for all users (Voxo initially for 2 users)
      db.collection('users').onSnapshot(snapshot => {
        const chatsList = document.getElementById('chats-list');
        chatsList.innerHTML = '';

        snapshot.forEach(doc => {
          const userData = doc.data();
          if (userData.username !== myUsername) {
            const chatItem = document.createElement('div');
            chatItem.className = `chat-item ${chatEngine.currentChat === userData.username ? 'active' : ''}`;
            chatItem.innerHTML = `
              <div class="avatar-container">
                <img src="${userData.avatar}" class="avatar" alt="${userData.username}">
                <span class="status-dot ${userData.isOnline ? 'online' : 'offline'}"></span>
              </div>
              <div class="chat-info">
                <div class="chat-name">${userData.username}</div>
                <div class="chat-last-msg">${userData.isOnline ? 'Online' : 'Offline'}</div>
              </div>
            `;
            chatItem.onclick = () => chatEngine.startChat(userData.username);
            chatsList.appendChild(chatItem);
          }
        });
      });
    } catch (error) {
      console.error('Error loading chat list:', error);
    }
  },

  // Start chat with another user
  startChat: async (username) => {
    try {
      const user = auth.currentUser;
      if (!user) return;

      const myUsername = user.displayName;
      chatEngine.currentChat = username;

      // Update UI Header
      document.getElementById('chat-with-name').textContent = username;
      document.getElementById('welcome-screen').classList.add('hidden');
      document.getElementById('messages-area').classList.remove('hidden');

      // Create unique chatId
      const chatId = [myUsername, username].sort().join('_');

      // Load messages
      chatEngine.loadMessages(chatId);

      // Highlight active chat
      document.querySelectorAll('.chat-item').forEach(item => {
        const name = item.querySelector('.chat-name').textContent;
        if (name === username) item.classList.add('active');
        else item.classList.remove('active');
      });
    } catch (error) {
      console.error('Error starting chat:', error);
    }
  },

  // Load messages for a chat
  loadMessages: (chatId) => {
    // Clear previous listeners
    chatEngine.unsubscribers.forEach(unsub => unsub());
    chatEngine.unsubscribers = [];

    // Listen to messages
    const messagesRef = db.collection('chats').doc(chatId).collection('messages')
      .orderBy('timestamp', 'asc');

    const unsubscribe = messagesRef.onSnapshot(snapshot => {
      const messagesContainer = document.getElementById('messages-container');
      messagesContainer.innerHTML = '';

      snapshot.forEach(doc => {
        const message = doc.data();
        chatEngine.displayMessage(message);
      });

      // Scroll to bottom
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    });

    chatEngine.unsubscribers.push(unsubscribe);
  },

  // Display message
  displayMessage: (message) => {
    const messagesContainer = document.getElementById('messages-container');
    const myUsername = auth.currentUser.displayName;
    const isSent = message.senderId === myUsername;

    const msgElement = document.createElement('div');
    msgElement.className = `msg-bubble ${isSent ? 'sent' : 'received'}`;

    msgElement.innerHTML = `
      <div class="msg-text">${message.text}</div>
      <div class="msg-meta">
        <span>${chatEngine.formatTime(message.timestamp)}</span>
        ${isSent ? `<span class="msg-status">✓</span>` : ''}
      </div>
    `;

    messagesContainer.appendChild(msgElement);
  },

  // Send message
  sendMessage: async () => {
    const input = document.getElementById('message-input');
    const text = input.value.trim();

    if (!text || !chatEngine.currentChat) return;

    try {
      const myUsername = auth.currentUser.displayName;
      const chatId = [myUsername, chatEngine.currentChat].sort().join('_');

      const message = {
        senderId: myUsername,
        text: text,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
        type: 'text'
      };

      // Clear input first for speed
      input.value = '';

      // Add message to Firestore
      await db.collection('chats').doc(chatId).collection('messages').add(message);

      // Update last message in main chat doc
      await db.collection('chats').doc(chatId).set({
        lastMessage: text,
        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
        participants: [myUsername, chatEngine.currentChat]
      }, { merge: true });

    } catch (error) {
      console.error('Error sending message:', error);
    }
  },

  // Format timestamp
  formatTime: (timestamp) => {
    if (!timestamp) return '...';
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  },

  // Setup event listeners
  setupEventListeners: () => {
    // Auth form (Login)
    const authForm = document.getElementById('auth-form');
    if (authForm) {
      authForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('username').value;
        const password = document.getElementById('password').value;
        const btn = e.target.querySelector('button');

        try {
          btn.disabled = true;
          btn.textContent = 'Connecting...';
          await customAuth.signIn(username, password);
        } catch (error) {
          alert(error.message);
          btn.disabled = false;
          btn.textContent = 'Login';
        }
      });
    }

    // Register form
    const regForm = document.getElementById('register-form');
    if (regForm) {
      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('reg-username').value;
        const password = document.getElementById('reg-password').value;
        const btn = e.target.querySelector('button');

        try {
          btn.disabled = true;
          btn.textContent = 'Creating...';
          await customAuth.signUp(username, password);
        } catch (error) {
          alert(error.message);
          btn.disabled = false;
          btn.textContent = 'Register';
        }
      });
    }

    // Message input
    const msgInput = document.getElementById('message-input');
    if (msgInput) {
      msgInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          chatEngine.sendMessage();
        }
      });
    }

    // Send button
    const sendBtn = document.getElementById('send-btn');
    if (sendBtn) {
      sendBtn.onclick = () => chatEngine.sendMessage();
    }

    // Logout
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.onclick = () => customAuth.signOut();
    }

    // Screen Toggles
    const showReg = document.getElementById('show-register');
    if (showReg) {
      showReg.onclick = () => {
        document.getElementById('auth-screen').classList.remove('active');
        document.getElementById('register-screen').classList.add('active');
      };
    }

    const showLogin = document.getElementById('show-login');
    if (showLogin) {
      showLogin.onclick = () => {
        document.getElementById('register-screen').classList.remove('active');
        document.getElementById('auth-screen').classList.add('active');
      };
    }
  },

  // Show auth screen
  showAuthScreen: () => {
    document.getElementById('chat-screen').classList.remove('active');
    document.getElementById('register-screen').classList.remove('active');
    document.getElementById('auth-screen').classList.add('active');
    customAuth.updateOnlineStatus(false);
  }
};

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  chatEngine.init();
});

export default chatEngine;