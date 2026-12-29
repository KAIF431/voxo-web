// Voxo Firebase & Free Media Config
export const firebaseConfig = {
  apiKey: "AIzaSyApqUowOBllRyFsxqEGsU1kKCNS6h-4oqQ",
  authDomain: "voxo-web.firebaseapp.com",
  databaseURL: "https://voxo-web-default-rtdb.firebaseio.com",
  projectId: "voxo-web",
  storageBucket: "voxo-web.firebasestorage.app",
  messagingSenderId: "15553763738",
  appId: "1:15553763738:web:89e5f4350455a925400223",
  measurementId: "G-7TLH17SXFC"
};

// Free Cloudinary (₹0, No Card) for Photos & Videos (up to 50MB)
export const cloudinaryConfig = {
  cloudName: "lvkle7cc",
  uploadPreset: "voxo_unsigned"
};

// Closed-App Web Push Relay (Cloudflare Worker + VAPID)
export const pushConfig = {
  workerUrl: "https://voxo-push-worker.kaifofficial4.workers.dev",
  vapidPublicKey: "BMOPizBpbRpLRrW-0SS4AosacO5gJLlWL_pJ5L1qFr26f3IOjXHATK_BYzzMVvIZUiBTLZpvktxoLWZOMXzrl84"
};
