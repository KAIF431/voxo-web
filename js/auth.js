import { firebaseConfig } from './firebase-config.js';

// Initialize Firebase
if (!firebase.apps.length) {
  firebase.initializeApp(firebaseConfig);
}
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
      // Map username to a dummy email for Firebase Auth
      const email = `${username.toLowerCase()}@voxo.io`;
      const userCredential = await auth.signInWithEmailAndPassword(email, password);

      // Update online status
      await db.collection('users').doc(username).update({
        isOnline: true,
        lastSeen: firebase.firestore.FieldValue.serverTimestamp()
      });

      return userCredential.user;
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        throw new Error('User nahi mila. Pehle Register karein.');
      }
      throw error;
    }
  },

  // Register new user
  signUp: async (username, password) => {
    try {
      const email = `${username.toLowerCase()}@voxo.io`;

      // Check if username already exists in Firestore
      const userDoc = await db.collection('users').doc(username).get();
      if (userDoc.exists) {
        throw new Error('Yeh username pehle se kisi ne le liya hai.');
      }

      // Create Auth User
      const userCredential = await auth.createUserWithEmailAndPassword(email, password);
      const user = userCredential.user;

      // Update Profile
      await user.updateProfile({
        displayName: username,
        photoURL: `https://ui-avatars.com/api/?name=${username}&background=008080&color=fff`
      });

      // Create user document in Firestore
      await db.collection('users').doc(username).set({
        uid: user.uid,
        username: username,
        email: email,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
        isOnline: true,
        avatar: `https://ui-avatars.com/api/?name=${username}&background=008080&color=fff`
      });

      return user;
    } catch (error) {
      if (error.code === 'auth/email-already-in-use') {
        throw new Error('Username pehle se liya gaya hai.');
      }
      throw error;
    }
  },

  // Sign out
  signOut: async () => {
    try {
      if (auth.currentUser) {
        const username = auth.currentUser.displayName;
        if (username) {
          await db.collection('users').doc(username).update({
            isOnline: false,
            lastSeen: firebase.firestore.FieldValue.serverTimestamp()
          });
        }
      }
      await auth.signOut();
      return true;
    } catch (error) {
      throw error;
    }
  },

  // Update online status (ping)
  updateOnlineStatus: (isOnline) => {
    if (auth.currentUser && auth.currentUser.displayName) {
      db.collection('users').doc(auth.currentUser.displayName).update({
        isOnline: isOnline,
        lastSeen: firebase.firestore.FieldValue.serverTimestamp()
      }).catch(err => console.error("Status update error:", err));
    }
  }
};

// Export modules
export { auth, db, storage, customAuth };