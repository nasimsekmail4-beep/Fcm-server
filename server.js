const express = require("express");
const cors = require("cors");
const admin = require("firebase-admin");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

let firebaseReady = false;
let firebaseInitError = null;

function initFirebaseAdmin() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw || !raw.trim()) {
    firebaseInitError = "Missing FIREBASE_SERVICE_ACCOUNT environment variable.";
    console.error(`[FCM Server] ${firebaseInitError}`);
    return;
  }

  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(parsed)
      });
    }
    firebaseReady = true;
    firebaseInitError = null;
    console.log(`[FCM Server] Firebase Admin initialized for project: ${parsed.project_id || "unknown"}`);
  } catch (err) {
    firebaseInitError = `Invalid FIREBASE_SERVICE_ACCOUNT JSON: ${err.message}`;
    console.error(`[FCM Server] ${firebaseInitError}`);
  }
}

initFirebaseAdmin();

app.get("/", (_req, res) => {
  if (!firebaseReady) {
    return res.status(500).json({
      status: "ERROR",
      message: firebaseInitError || "Firebase Admin is not initialized."
    });
  }
  return res.status(200).json({
    status: "OK",
    message: "Fire Arena FCM Server is running!"
  });
});

app.post("/send-fcm", async (req, res) => {
  if (!firebaseReady) {
    return res.status(500).json({
      error: firebaseInitError || "Firebase Admin is not initialized. Set FIREBASE_SERVICE_ACCOUNT in Railway Variables."
    });
  }

  try {
    const {
      tokens,
      title,
      body,
      channelId = "general_alerts_channel",
      priority = "HIGH",
      imageUrl = ""
    } = req.body || {};

    if (!Array.isArray(tokens)) {
      return res.status(400).json({
        error: "Request body must include a 'tokens' array."
      });
    }

    const cleanTokens = Array.from(
      new Set(
        tokens
          .filter((t) => typeof t === "string")
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
      )
    );

    if (cleanTokens.length === 0) {
      return res.status(400).json({
        error: "No valid non-empty FCM tokens provided.",
        successCount: 0,
        failureCount: 0,
        total: 0
      });
    }

    const cleanTitle = typeof title === "string" ? title.trim() : "";
    const cleanBody = typeof body === "string" ? body.trim() : "";
    if (!cleanTitle || !cleanBody) {
      return res.status(400).json({
        error: "Both 'title' and 'body' are required."
      });
    }

    const resolvedChannelId =
      typeof channelId === "string" && channelId.trim().length > 0
        ? channelId.trim()
        : "general_alerts_channel";
    const resolvedPriority =
      typeof priority === "string" && priority.trim().length > 0
        ? priority.trim().toUpperCase()
        : "HIGH";
    const cleanImageUrl =
      typeof imageUrl === "string" && /^https?:\/\//i.test(imageUrl.trim())
        ? imageUrl.trim()
        : "";

    let successCount = 0;
    let failureCount = 0;

    const batchSize = 500;
    for (let i = 0; i < cleanTokens.length; i += batchSize) {
      const batchTokens = cleanTokens.slice(i, i + batchSize);

      const androidNotification = {
        channelId: resolvedChannelId,
        sound: "default",
        defaultSound: true,
        defaultVibrateTimings: true,
        priority: "max",
        visibility: "public"
      };
      if (cleanImageUrl) {
        androidNotification.imageUrl = cleanImageUrl;
      }

      const notificationPayload = {
        title: cleanTitle,
        body: cleanBody
      };
      if (cleanImageUrl) {
        notificationPayload.imageUrl = cleanImageUrl;
      }

      const dataPayload = {
        title: cleanTitle,
        body: cleanBody,
        message: cleanBody,
        channelId: resolvedChannelId,
        channel_id: resolvedChannelId,
        priority: resolvedPriority
      };
      if (cleanImageUrl) {
        dataPayload.imageUrl = cleanImageUrl;
      }

      const message = {
        tokens: batchTokens,
        notification: notificationPayload,
        android: {
          priority: "high",
          notification: androidNotification
        },
        data: dataPayload
      };

      const response = await admin.messaging().sendEachForMulticast(message);
      successCount += response.successCount;
      failureCount += response.failureCount;
    }

    return res.status(200).json({
      successCount,
      failureCount,
      total: cleanTokens.length
    });
  } catch (err) {
    console.error("[FCM Server] /send-fcm error:", err);
    return res.status(500).json({
      error: err.message || "Failed to send FCM multicast notification."
    });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`[FCM Server] Listening on port ${PORT}`);
});
