require("dotenv").config();
const express = require("express");
const axios = require("axios");
const crypto = require("crypto");

const app = express();

// ---------- Config (from environment variables) ----------
const {
  PORT = 3000,
  VERIFY_TOKEN,          // Any secret string; must match the one entered in the Meta webhook setup
  APP_SECRET,            // Meta App Secret (used to verify webhook signatures)
  IG_ACCESS_TOKEN,       // Instagram / Graph API access token
  IG_ID,                 // Your Instagram professional account ID
  GEMINI_API_KEY,        // Google AI Studio API key
  GEMINI_MODEL = "gemini-2.5-flash",
  GRAPH_VERSION = "v21.0",
} = process.env;

// EAA... tokens work on graph.facebook.com; IGAA... tokens need GRAPH_HOST=graph.instagram.com
const GRAPH_HOST = process.env.GRAPH_HOST || "graph.facebook.com";
const GRAPH_URL = `https://${GRAPH_HOST}/${GRAPH_VERSION}`;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT =
  "You are a friendly and professional Instagram assistant. Reply in the same language the user writes in. " +
  "Keep answers short, clear and helpful (2-3 sentences at most). If you don't know the answer, " +
  "politely say that the team will get back to them soon.";

const FALLBACK_REPLY = "Thanks for your message! Our team will get back to you soon.";

// ---------- Middleware ----------
// Keep the raw body so the X-Hub-Signature-256 header can be verified
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

function isValidSignature(req) {
  if (!APP_SECRET) return true; // Skipped if not configured; always set APP_SECRET in production
  const signature = req.get("X-Hub-Signature-256");
  if (!signature || !req.rawBody) return false;
  const expected =
    "sha256=" +
    crypto.createHmac("sha256", APP_SECRET).update(req.rawBody).digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Gemini ----------
async function generateReply(userText) {
  try {
    const { data } = await axios.post(
      GEMINI_URL,
      {
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 300 },
      },
      {
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY,
        },
        timeout: 20000,
      }
    );
    const text = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || "")
      .join("")
      .trim();
    return text || FALLBACK_REPLY;
  } catch (err) {
    console.error("Gemini error:", err.response?.data || err.message);
    return FALLBACK_REPLY;
  }
}

// ---------- Instagram Graph API ----------
// Reply to a direct message
async function sendDirectMessage(recipientId, text) {
  await axios.post(
    `${GRAPH_URL}/${IG_ID || "me"}/messages`,
    { recipient: { id: recipientId }, message: { text } },
    { params: { access_token: IG_ACCESS_TOKEN }, timeout: 15000 }
  );
}

// Reply publicly to a comment
async function replyToComment(commentId, text) {
  await axios.post(`${GRAPH_URL}/${commentId}/replies`, null, {
    params: { message: text, access_token: IG_ACCESS_TOKEN },
    timeout: 15000,
  });
}

// ---------- Event handlers ----------
async function handleMessagingEvent(event, ownId) {
  const senderId = event.sender?.id;
  const text = event.message?.text;

  // Ignore echoes (our own messages) and empty / non-text messages
  if (!senderId || !text || event.message?.is_echo || senderId === ownId) return;

  console.log(`DM from ${senderId}: ${text}`);
  const reply = await generateReply(text);
  await sendDirectMessage(senderId, reply);
}

async function handleCommentChange(change, ownId) {
  if (change.field !== "comments") return;
  const { id: commentId, text, from } = change.value || {};

  // Don't reply to our own comments (prevents infinite loops)
  if (!commentId || !text || from?.id === ownId) return;

  console.log(`Comment from @${from?.username}: ${text}`);
  const reply = await generateReply(text);
  await replyToComment(commentId, reply);
}

// ---------- Routes ----------
// GET: Meta webhook verification
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("Webhook verified");
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// POST: incoming messages and comments
app.post("/webhook", (req, res) => {
  if (!isValidSignature(req)) return res.sendStatus(401);

  const body = req.body;
  if (body.object !== "instagram") return res.sendStatus(404);

  // Respond to Meta immediately; process events in the background
  res.sendStatus(200);

  (async () => {
    for (const entry of body.entry || []) {
      const ownId = entry.id; // Your Instagram account ID

      for (const event of entry.messaging || []) {
        try {
          await handleMessagingEvent(event, ownId);
        } catch (err) {
          console.error("DM error:", err.response?.data || err.message);
        }
      }

      for (const change of entry.changes || []) {
        try {
          await handleCommentChange(change, ownId);
        } catch (err) {
          console.error("Comment error:", err.response?.data || err.message);
        }
      }
    }
  })();
});

// Health check
app.get("/", (_req, res) => res.send("Instagram AI Agent is running"));

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  if (!VERIFY_TOKEN || !IG_ACCESS_TOKEN || !GEMINI_API_KEY) {
    console.warn("Warning: set VERIFY_TOKEN, IG_ACCESS_TOKEN and GEMINI_API_KEY in your environment variables.");
  }
});
