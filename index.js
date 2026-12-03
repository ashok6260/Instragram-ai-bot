import express from 'express';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || "my_secret_token_123";
const PAGE_ACCESS_TOKEN = "EAAeiD4DKHpMBTGL3apLcbWsoEeXPmvVcEdrLSgB8uTNSDYsPfkmNqYoZBVUtuz9xncXWNHdjqi9mEaUBAbOjgCgfXZBngTx0tLZBoOE0DZBl0r4NPdlU2i0cBbgAHZAbUakZCdjuYdalNiUXeZAVT6g4ZBVq8ZAUYQZAjOkZBKIlYyOth4nuSzTDl5UEntXhPK7";
const INSTAGRAM_ACCOUNT_ID = "17841467993747035";
const GEMINI_API_KEY = "AQ.Ab8RN6Lt5N_kDA17QkCOQlFKxacwZ_75aRZhwRV-AcrfRh04mg";

app.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('WEBHOOK_VERIFIED');
            res.status(200).send(challenge);
        } else {
            res.sendStatus(403);
        }
    }
});

app.post('/webhook', async (req, res) => {
    const body = req.body;

    if (body.object === 'instagram') {
        for (const entry of body.entry) {
            const webhookEvent = entry.messaging ? entry.messaging[0] : entry.changes[0];
            
            if (webhookEvent.message && !webhookEvent.message.is_echo) {
                const senderId = webhookEvent.sender.id;
                const messageText = webhookEvent.message.text;
                await handleMessage(senderId, messageText);
            }
        }
        res.status(200).send('EVENT_RECEIVED');
    } else {
        res.sendStatus(404);
    }
});

async function handleMessage(senderId, messageText) {
    try {
        const geminiResponse = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`, {
            contents: [{ parts: [{ text: `तुम एक Instagram असिस्टेंट हो। यूजर का मैसेज है: "${messageText}"। इसका एक छोटा और दोस्ताना जवाब दो।` }] }]
        });

        const replyText = geminiResponse.data.candidates[0].content.parts[0].text;

        await axios.post(`https://graph.facebook.com/v19.0/${INSTAGRAM_ACCOUNT_ID}/messages`, {
            recipient: { id: senderId },
            message: { text: replyText },
            access_token: PAGE_ACCESS_TOKEN
        });
    } catch (error) {
        console.error('Error handling message:', error.response ? error.response.data : error.message);
    }
}

app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
