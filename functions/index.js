// chat-app/functions/index.js
const { onCall, onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();
const messaging = admin.messaging();

// TODO: createCustomToken, sendNotification, cleanupDisappearing
module.exports = {};