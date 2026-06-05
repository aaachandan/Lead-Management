const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const DB_PATH = process.env.DB_PATH || "./data/ray_services.db";
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

let db;
try {
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
} catch (err) {
  console.error("Database connection failed:", err.message);
  process.exit(1);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT DEFAULT '',
    source TEXT DEFAULT 'manual',
    status TEXT DEFAULT 'new',
    budget TEXT DEFAULT '',
    location TEXT DEFAULT '',
    assigned_to TEXT DEFAULT '',
    follow_up_date TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    from_whatsapp INTEGER DEFAULT 0,
    whatsapp_message_id TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lead_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id TEXT NOT NULL,
    action TEXT NOT NULL,
    note TEXT DEFAULT '',
    date TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS whatsapp_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE,
    from_number TEXT,
    from_name TEXT DEFAULT '',
    body TEXT,
    type TEXT DEFAULT 'text',
    lead_id TEXT,
    processed INTEGER DEFAULT 0,
    received_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
  CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
  CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at);
  CREATE INDEX IF NOT EXISTS idx_history_lead ON lead_history(lead_id);
  CREATE INDEX IF NOT EXISTS idx_wa_messages_from ON whatsapp_messages(from_number);
`);

function initDefaultSettings() {
  const insert = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  insert.run("business_name", "Ray Services");
  insert.run("whatsapp_number", "917746969000");
  insert.run("whatsapp_phone_number_id", "");
  insert.run("whatsapp_business_account_id", "");
  insert.run("whatsapp_access_token", "");
  insert.run("whatsapp_verify_token", "ray_services_verify_2026");
  insert.run("auto_create_lead_from_wa", "true");
  insert.run("welcome_message", "Thank you for contacting Ray Services! We have received your message and will get back to you shortly.");
  insert.run("webhook_setup_complete", "false");
}

initDefaultSettings();
console.log("Database initialized successfully at:", DB_PATH);

module.exports = db;
