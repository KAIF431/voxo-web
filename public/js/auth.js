// Firebase Configuration
const firebaseConfig = {
  apiKey: "AIzaSyB6f5l9pX4jY2k3m4n5o6p7q8r9s0t1u2v3w",
  authDomain: "voxo-chat-app.firebaseapp.com",
  projectId: "voxo-chat-app",
  storageBucket: "voxo-chat-app.appspot.com",
  messagingSenderId: "123456789012",
  appId: "1:123456789012:web:abcdef1234567890abcdef"
};

// Initialize Firebase
const app = firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();

// Custom Auth Module
const customAuth = {
  // Check if user is logged in
  getCurrentUser: () => {
    return auth.currentUser;
  },

  // Sign in with username/password
  signIn: async (username, password) => {
    try {
      // Check if user exists in Firestore
      const userDoc = await db.collection('users').doc(username).get();

      if (!userDoc.exists) {
        throw new Error('User not found');
      }

      const userData = userDoc.data();

      // Verify password (in real app, use proper hashing)
      if (userData.password !== password) {
        throw new Error('Invalid password');
      }

      // Create custom auth token (in real app, use Cloud Functions)
      const customToken = await generateCustomToken(username);

      // Sign in with custom token
      const userCredential = await auth.signInWithCustomToken(customToken);

      return userCredential.user;
    } catch (error) {
      throw error;
    }
  },

  // Register new user
  signUp: async (username, password, email) => {
    try {
      // Check if username already exists
      const userDoc = await db.collection('users').doc(username).get();

      if (userDoc.exists) {
        throw new Error('Username already exists');
      }

      // Create user document
      await db.collection('users').doc(username).set({
        username: username,
        email: email || '',
        password: password, // In production, hash this!
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
        isOnline: true
      });

      // Create user profile
      await db.collection('userProfiles').doc(username).set({
        username: username,
        displayName: username,
        avatar: `https://ui-avatars.com/api/?name=${username}&background=008080&color=fff`,
        email: email || '',
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      // Sign in the new user
      return await customAuth.signIn(username, password);
    } catch (error) {
      throw error;
    }
  },

  // Sign out
  signOut: async () => {
    try {
      await auth.signOut();
      return true;
    } catch (error) {
      throw error;
    }
  },

  // Update online status
  updateOnlineStatus: (isOnline) => {
    if (auth.currentUser) {
      db.collection('users').doc(auth.currentUser.uid || auth.currentUser.email).update({
        isOnline: isOnline,
        lastSeen: isOnline ? firebase.firestore.FieldValue.serverTimestamp() : null
      });
    }
  }
};

// Generate custom token (placeholder - in production, use Cloud Functions)
async function generateCustomToken(uid) {
  // This should be implemented in Cloud Functions for security
  // For now, return a mock token
  return 'mock-custom-token-' + uid;
}

// Export modules
export { auth, db, storage, customAuth };