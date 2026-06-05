require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;

// Ensure data directory
const dataDir = path.resolve(process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : "./data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// Middleware
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({ windowMs: 60 * 1000, max: 200, message: { success: false, error: "Too many requests" } });
app.use("/api/", limiter);

// API Routes
app.use("/api/leads", require("./routes/leads"));
app.use("/api/whatsapp", require("./routes/whatsapp"));

// Settings API
app.get("/api/settings", (req, res) => {
  const db = require("./db");
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const s = {}; rows.forEach(r => s[r.key] = r.value);
  res.json({ success: true, data: s });
});

app.put("/api/settings", (req, res) => {
  const db = require("./db");
  const allowed = ["business_name","whatsapp_number","whatsapp_phone_number_id","whatsapp_business_account_id","whatsapp_access_token","whatsapp_verify_token","auto_create_lead_from_wa","welcome_message"];
  const upsert = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)");
  Object.keys(req.body).forEach(key => {
    if (allowed.includes(key)) upsert.run(key, String(req.body[key]));
  });
  res.json({ success: true, message: "Settings saved" });
});

// Export API
app.post("/api/export/csv", (req, res) => {
  const db = require("./db");
  const leads = db.prepare("SELECT * FROM leads ORDER BY created_at DESC").all();
  let csv = "Name,Phone,Email,Source,Status,Budget,Location,Assigned To,Follow-up Date,Notes,Created\n";
  leads.forEach(l => { csv += `"${(l.name||"").replace(/"/g,'""')}","${l.phone}","${(l.email||"").replace(/"/g,'""')}","${l.source}","${l.status}","${(l.budget||"").replace(/"/g,'""')}","${(l.location||"").replace(/"/g,'""')}","${(l.assigned_to||"").replace(/"/g,'""')}","${l.follow_up_date||""}","${(l.notes||"").replace(/"/g,'""')}","${l.created_at}"\n`; });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=RayServices_Leads_${new Date().toISOString().split("T")[0]}.csv`);
  res.send("\uFEFF" + csv);
});

app.post("/api/export/backup", (req, res) => {
  const db = require("./db");
  const leads = db.prepare("SELECT * FROM leads ORDER BY created_at DESC").all();
  const history = db.prepare("SELECT * FROM lead_history ORDER BY date DESC").all();
  const settings = db.prepare("SELECT key, value FROM settings").all();
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename=RayServices_Backup_${new Date().toISOString().split("T")[0]}.json`);
  res.json({ leads, history, settings, exportedAt: new Date().toISOString(), version: "2.0" });
});

app.post("/api/import/backup", (req, res) => {
  try {
    const db = require("./db");
    const { leads, history, settings } = req.body;
    if (!Array.isArray(leads)) return res.status(400).json({ success: false, error: "Invalid backup" });
    const insertLead = db.prepare(`INSERT OR REPLACE INTO leads (id,name,phone,email,source,status,budget,location,assigned_to,follow_up_date,notes,from_whatsapp,whatsapp_message_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insertHistory = db.prepare(`INSERT OR REPLACE INTO lead_history (id,lead_id,action,note,date) VALUES (?,?,?,?,?)`);
    const trans = db.transaction(() => {
      leads.forEach(l => insertLead.run(l.id, l.name, l.phone, l.email||"", l.source||"manual", l.status||"new", l.budget||"", l.location||"", l.assigned_to||"", l.follow_up_date||"", l.notes||"", l.from_whatsapp||0, l.whatsapp_message_id||"", l.created_at, l.updated_at));
      if (Array.isArray(history)) history.forEach(h => insertHistory.run(h.id, h.lead_id, h.action, h.note||"", h.date));
    });
    trans();
    res.json({ success: true, message: `Imported ${leads.length} leads` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Serve static frontend
app.use(express.static(path.join(__dirname, "../")));

// SPA fallback
app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "Not found" });
  res.sendFile(path.join(__dirname, "../index.html"));
});

// Start server
app.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  Ray Services Lead Management System`);
  console.log(`  ─────────────────────────────────`);
  console.log(`  Server:    http://localhost:${PORT}`);
  console.log(`  Webhook:   http://localhost:${PORT}/api/whatsapp/webhook`);
  console.log(`  API:       http://localhost:${PORT}/api/leads`);
  console.log(`\n  For WhatsApp Business API, expose via ngrok:`);
  console.log(`  ngrok http ${PORT}`);
  console.log(`  Then set webhook URL in Meta Developer Console\n`);
});
