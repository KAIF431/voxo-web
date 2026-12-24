// Main App Entry Point
import chatEngine from './chat.js';
import { customAuth } from './auth.js';

// Initialize Firebase (if not already done)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/9.6.1/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/9.6.1/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/9.6.1/firebase-firestore.js';

// Initialize Firebase app
const firebaseConfig = {
  apiKey: "AIzaSyB6f5l9pX4jY2k3m4n5o6p7q8r9s0t1u2v3w",
  authDomain: "voxo-chat-app.firebaseapp.com",
  projectId: "voxo-chat-app",
  storageBucket: "voxo-chat-app.appspot.com",
  messagingSenderId: "123456789012",
  appId: "1:123456789012:web:abcdef1234567890abcdef"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth();
const db = getFirestore();

// Set up offline detection
window.addEventListener('online', () => {
  customAuth.updateOnlineStatus(true);
});

window.addEventListener('offline', () => {
  customAuth.updateOnlineStatus(false);
});

// Handle page visibility changes
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    customAuth.updateOnlineStatus(false);
  } else {
    customAuth.updateOnlineStatus(true);
  }
});

// Initialize chat engine
chatEngine.init();

// Export for global access
window.chatEngine = chatEngine;
window.customAuth = customAuth;