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
    document.getElementById('chat-screen').classList.add('active');
  },

  // Load chat list
  loadChatList: async () => {
    try {
      const currentUser = customAuth.getCurrentUser();
      if (!currentUser) return;

      // Get all users (for demo, limit to 2 users)
      const usersSnapshot = await db.collection('users').limit(2).get();

      const chatsList = document.getElementById('chats-list');
      chatsList.innerHTML = '';

      usersSnapshot.forEach(doc => {
        const userData = doc.data();
        if (userData.username !== currentUser.uid) {
          const chatItem = document.createElement('div');
          chatItem.className = 'chat-item';
          chatItem.innerHTML = `
            <div class="avatar">${userData.username.charAt(0).toUpperCase()}</div>
            <div class="chat-info">
              <div class="chat-name">${userData.username}</div>
              <div class="chat-last-msg">Start chatting...</div>
            </div>
          `;
          chatItem.addEventListener('click', () => chatEngine.startChat(userData.username));
          chatsList.appendChild(chatItem);
        }
      });
    } catch (error) {
      console.error('Error loading chat list:', error);
    }
  },

  // Start chat with another user
  startChat: async (username) => {
    try {
      const currentUser = customAuth.getCurrentUser();
      if (!currentUser) return;

      // Set current chat
      chatEngine.currentChat = username;

      // Create chat document if it doesn't exist
      const chatId = [currentUser.uid, username].sort().join('_');

      await db.collection('chats').doc(chatId).set({
        participants: [currentUser.uid, username],
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastMessage: null
      }, { merge: true });

      // Load messages
      chatEngine.loadMessages(chatId);

      // Update UI
      document.querySelectorAll('.chat-item').forEach(item => {
        item.classList.remove('active');
      });
      event.currentTarget.classList.add('active');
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
      chatEngine.messages = [];
      const messagesContainer = document.getElementById('messages-container');
      messagesContainer.innerHTML = '';

      snapshot.forEach(doc => {
        const message = doc.data();
        chatEngine.messages.push(message);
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
    const msgElement = document.createElement('div');
    msgElement.className = `msg-bubble ${message.senderId === customAuth.getCurrentUser().uid ? 'sent' : 'received'}`;

    msgElement.innerHTML = `
      <div>${message.text}</div>
      <div class="msg-meta">
        <span>${chatEngine.formatTime(message.timestamp)}</span>
        ${message.status ? `<span class="msg-status">${message.status}</span>` : ''}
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
      const currentUser = customAuth.getCurrentUser();
      const message = {
        senderId: currentUser.uid,
        text: text,
        timestamp: firebase.firestore.FieldValue.serverTimestamp(),
        status: 'sent'
      };

      // Add message to Firestore
      const chatId = [currentUser.uid, chatEngine.currentChat].sort().join('_');
      await db.collection('chats').doc(chatId).collection('messages').add(message);

      // Update last message in chat
      await db.collection('chats').doc(chatId).update({
        lastMessage: text,
        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp()
      });

      // Clear input
      input.value = '';

      // Show typing indicator
      chatEngine.showTypingIndicator();
    } catch (error) {
      console.error('Error sending message:', error);
    }
  },

  // Show typing indicator
  showTypingIndicator: () => {
    const indicator = document.createElement('div');
    indicator.className = 'typing-indicator';
    indicator.innerHTML = '<span>•</span><span>•</span><span>•</span>';
    document.getElementById('messages-container').appendChild(indicator);
  },

  // Format timestamp
  formatTime: (timestamp) => {
    if (!timestamp) return '';

    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit'
    });
  },

  // Setup event listeners
  setupEventListeners: () => {
    // Auth form
    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('username').value;
      const password = document.getElementById('password').value;

      try {
        await customAuth.signIn(username, password);
      } catch (error) {
        document.getElementById('username-error').textContent = error.message;
      }
    });

    // Register form
    document.getElementById('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('reg-username').value;
      const password = document.getElementById('reg-password').value;
      const email = document.getElementById('reg-email').value;

      try {
        await customAuth.signUp(username, password, email);
      } catch (error) {
        document.getElementById('reg-error').textContent = error.message;
      }
    });

    // Message input
    document.getElementById('message-input').addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        chatEngine.sendMessage();
      }
    });

    // Toggle screens
    document.getElementById('show-register').addEventListener('click', () => {
      document.getElementById('auth-screen').classList.add('hidden');
      document.getElementById('register-screen').classList.remove('hidden');
    });

    document.getElementById('show-login').addEventListener('click', () => {
      document.getElementById('register-screen').classList.add('hidden');
      document.getElementById('auth-screen').classList.remove('hidden');
    });

    // Theme toggle
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const html = document.documentElement;
      const currentTheme = html.getAttribute('data-theme');
      const newTheme = currentTheme === 'light' ? 'dark' : 'light';
      html.setAttribute('data-theme', newTheme);
      localStorage.setItem('theme', newTheme);
    });
  },

  // Show auth screen
  showAuthScreen: () => {
    document.getElementById('chat-screen').classList.remove('active');
    document.getElementById('auth-screen').classList.add('active');
    customAuth.updateOnlineStatus(false);
  }
};

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  chatEngine.init();
});

export default chatEngine;