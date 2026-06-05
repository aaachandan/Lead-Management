const express = require("express");
const router = express.Router();
const db = require("../db");
const axios = require("axios");

const getSettings = () => {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const s = {};
  rows.forEach(r => s[r.key] = r.value);
  return s;
};

const WHATSAPP_API_BASE = "https://graph.facebook.com/v21.0";

async function sendWhatsAppMessage(to, messageBody) {
  const settings = getSettings();
  const phoneNumberId = settings.whatsapp_phone_number_id;
  const token = settings.whatsapp_access_token;
  if (!phoneNumberId || !token) throw new Error("WhatsApp API not configured");
  const resp = await axios.post(`${WHATSAPP_API_BASE}/${phoneNumberId}/messages`, {
    messaging_product: "whatsapp", to, type: "text", text: { body: messageBody }
  }, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  return resp.data;
}

async function sendTemplateMessage(to, templateName, params) {
  const settings = getSettings();
  const phoneNumberId = settings.whatsapp_phone_number_id;
  const token = settings.whatsapp_access_token;
  if (!phoneNumberId || !token) throw new Error("WhatsApp API not configured");
  const components = params ? [{ type: "body", parameters: params.map(p => ({ type: "text", text: p })) }] : [];
  const resp = await axios.post(`${WHATSAPP_API_BASE}/${phoneNumberId}/messages`, {
    messaging_product: "whatsapp", to, type: "template",
    template: { name: templateName, language: { code: "en" }, components }
  }, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  return resp.data;
}

function processIncomingMessage(message) {
  try {
    if (!message || !message.from) return;
    const fromNumber = message.from;
    const msgBody = (message.text && message.text.body) || (message.caption) || "";
    const msgId = message.id || "";
    const fromName = message.profile && message.profile.name ? message.profile.name : "";

    db.prepare(`INSERT OR IGNORE INTO whatsapp_messages (message_id, from_number, from_name, body, type, processed) VALUES (?,?,?,?,?,0)`).run(msgId, fromNumber, fromName, msgBody, message.type || "text");

    const settings = getSettings();
    if (settings.auto_create_lead_from_wa !== "true") return;

    const existing = db.prepare("SELECT id FROM leads WHERE phone LIKE ?").get(`%${fromNumber.slice(-10)}%`);
    if (existing) {
      db.prepare("INSERT INTO lead_history (lead_id,action,note,date) VALUES (?,?,?,datetime('now'))").run(existing.id, "WhatsApp Message", `Received: ${msgBody.slice(0, 200)}`);
      db.prepare("UPDATE leads SET updated_at=datetime('now') WHERE id=?").run(existing.id);
      db.prepare("UPDATE whatsapp_messages SET lead_id=?, processed=1 WHERE message_id=?").run(existing.id, msgId);
      return;
    }

    let name = fromName;
    let phone = fromNumber;
    let notes = msgBody;

    if (!name) {
      if (msgBody.toLowerCase().startsWith("lead:") || msgBody.toLowerCase().startsWith("lead ")) {
        const clean = msgBody.replace(/^[Ll][Ee][Aa][Dd]\s*[:;\-]\s*/, "");
        if (clean.includes(",")) {
          const parts = clean.split(",").map(s => s.trim());
          name = parts[0];
          phone = fromNumber;
          notes = parts.slice(1).join(", ");
        } else {
          name = clean;
          phone = fromNumber;
          notes = "";
        }
      } else {
        name = `WA-${fromNumber.slice(-6)}`;
        phone = fromNumber;
      }
    }

    const id = Date.now().toString(36) + Math.random().toString(36).substr(2, 6);
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO leads (id,name,phone,email,source,status,notes,from_whatsapp,whatsapp_message_id,created_at,updated_at) VALUES (?,?,?,?,'WhatsApp','new',?,1,?,?,?)`).run(id, name, phone, "", notes, msgId, now, now);
    db.prepare("INSERT INTO lead_history (lead_id,action,note,date) VALUES (?,?,?,?)").run(id, "Lead Created", `Auto-created from WhatsApp message: ${msgBody.slice(0, 200)}`, now);
    db.prepare("UPDATE whatsapp_messages SET lead_id=?, processed=1 WHERE message_id=?").run(id, msgId);

    if (settings.welcome_message) {
      sendWhatsAppMessage(fromNumber, settings.welcome_message).catch(() => {});
    }
  } catch (err) {
    console.error("Error processing WhatsApp message:", err.message);
  }
}

// GET /api/whatsapp/webhook - Verification (Meta/Facebook)
router.get("/webhook", (req, res) => {
  const settings = getSettings();
  const verifyToken = settings.whatsapp_verify_token || process.env.WHATSAPP_VERIFY_TOKEN || "ray_services_verify_2026";
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === verifyToken) {
    console.log("Webhook verified successfully!");
    db.prepare("UPDATE settings SET value='true' WHERE key='webhook_setup_complete'").run();
    return res.status(200).send(challenge);
  }
  console.warn("Webhook verification failed - token mismatch");
  res.status(403).send("Verification failed");
});

// POST /api/whatsapp/webhook - Receive messages
router.post("/webhook", (req, res) => {
  try {
    const body = req.body;
    if (body.object === "whatsapp_business_account") {
      body.entry.forEach(entry => {
        (entry.changes || []).forEach(change => {
          if (change.field === "messages") {
            const value = change.value;
            if (value && value.messages) {
              value.messages.forEach(msg => processIncomingMessage(msg));
            }
            if (value && value.statuses) {
              value.statuses.forEach(status => {
                db.prepare("UPDATE whatsapp_messages SET processed=2 WHERE message_id=?").run(status.id || "");
              });
            }
          }
        });
      });
      res.status(200).json({ success: true });
    } else {
      res.status(404).json({ error: "Unknown webhook" });
    }
  } catch (err) {
    console.error("Webhook error:", err.message);
    res.status(200).json({ success: true });
  }
});

// POST /api/whatsapp/send - Send message
router.post("/send", async (req, res) => {
  try {
    const { to, message } = req.body;
    if (!to || !message) return res.status(400).json({ success: false, error: "Phone and message required" });
    const result = await sendWhatsAppMessage(to, message);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/whatsapp/send-template
router.post("/send-template", async (req, res) => {
  try {
    const { to, templateName, params } = req.body;
    if (!to || !templateName) return res.status(400).json({ success: false, error: "Phone and template required" });
    const result = await sendTemplateMessage(to, templateName, params || []);
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/whatsapp/messages - Recent messages
router.get("/messages", (req, res) => {
  try {
    const msgs = db.prepare("SELECT * FROM whatsapp_messages ORDER BY received_at DESC LIMIT 50").all();
    res.json({ success: true, data: msgs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/whatsapp/test - Test API connection
router.post("/test", async (req, res) => {
  try {
    const settings = getSettings();
    const phoneNumberId = settings.whatsapp_phone_number_id;
    const token = settings.whatsapp_access_token;
    if (!phoneNumberId || !token) return res.json({ success: false, error: "API not configured. Set Phone Number ID and Access Token in Settings." });
    const resp = await axios.get(`${WHATSAPP_API_BASE}/${phoneNumberId}`, { headers: { Authorization: `Bearer ${token}` } });
    res.json({ success: true, data: resp.data });
  } catch (err) {
    res.json({ success: false, error: err.response?.data?.error?.message || err.message });
  }
});

// POST /api/whatsapp/register-webhook - Get webhook URL info
router.get("/register-info", (req, res) => {
  const settings = getSettings();
  res.json({
    success: true,
    data: {
      webhookUrl: `${req.protocol}://${req.get("host")}/api/whatsapp/webhook`,
      verifyToken: settings.whatsapp_verify_token || "ray_services_verify_2026",
      phoneNumberId: settings.whatsapp_phone_number_id || "Not set",
      businessAccountId: settings.whatsapp_business_account_id || "Not set",
      setupComplete: settings.webhook_setup_complete === "true"
    }
  });
});

module.exports = router;
