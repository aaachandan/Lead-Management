const express = require("express");
const router = express.Router();
const db = require("../db");
const { v4: uuidv4 } = require("uuid");

function generateId() { return Date.now().toString(36) + Math.random().toString(36).substr(2, 6); }

function formatLead(row) {
  return {
    id: row.id, name: row.name, phone: row.phone, email: row.email,
    source: row.source, status: row.status, budget: row.budget,
    location: row.location, assignedTo: row.assigned_to,
    followUpDate: row.follow_up_date, notes: row.notes,
    fromWhatsApp: !!row.from_whatsapp,
    whatsappMessageId: row.whatsapp_message_id,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

// GET /api/leads - list with search & filter
router.get("/", (req, res) => {
  try {
    let sql = "SELECT * FROM leads WHERE 1=1";
    const params = [];
    if (req.query.status && req.query.status !== "all") {
      sql += " AND status = ?"; params.push(req.query.status);
    }
    if (req.query.search) {
      sql += " AND (name LIKE ? OR phone LIKE ? OR email LIKE ? OR location LIKE ?)";
      const s = `%${req.query.search}%`;
      params.push(s, s, s, s);
    }
    if (req.query.source) {
      sql += " AND source = ?"; params.push(req.query.source);
    }
    if (req.query.from_whatsapp === "true") {
      sql += " AND from_whatsapp = 1";
    }
    sql += " ORDER BY created_at DESC";
    const rows = db.prepare(sql).all(...params);
    res.json({ success: true, data: rows.map(formatLead) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/leads/stats
router.get("/stats", (req, res) => {
  try {
    const total = db.prepare("SELECT COUNT(*) as c FROM leads").get().c;
    const newLeads = db.prepare("SELECT COUNT(*) as c FROM leads WHERE status='new'").get().c;
    const converted = db.prepare("SELECT COUNT(*) as c FROM leads WHERE status='converted'").get().c;
    const today = new Date().toISOString().split("T")[0];
    const followup = db.prepare("SELECT COUNT(*) as c FROM leads WHERE follow_up_date=?").get(today).c;
    const contacted = db.prepare("SELECT COUNT(*) as c FROM leads WHERE status='contacted'").get().c;
    const qualified = db.prepare("SELECT COUNT(*) as c FROM leads WHERE status='qualified'").get().c;
    const lost = db.prepare("SELECT COUNT(*) as c FROM leads WHERE status='lost'").get().c;
    const waLeads = db.prepare("SELECT COUNT(*) as c FROM leads WHERE from_whatsapp=1").get().c;
    res.json({ success: true, data: { total, new: newLeads, converted, followup, contacted, qualified, lost, waLeads } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/leads/:id
router.get("/:id", (req, res) => {
  try {
    const row = db.prepare("SELECT * FROM leads WHERE id=?").get(req.params.id);
    if (!row) return res.status(404).json({ success: false, error: "Lead not found" });
    const history = db.prepare("SELECT * FROM lead_history WHERE lead_id=? ORDER BY date DESC").all(req.params.id);
    res.json({ success: true, data: { ...formatLead(row), history } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/leads
router.post("/", (req, res) => {
  try {
    const { name, phone, email, source, status, budget, location, assignedTo, followUpDate, notes, fromWhatsApp, whatsappMessageId } = req.body;
    if (!name || !phone) return res.status(400).json({ success: false, error: "Name and phone are required" });
    const id = generateId();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO leads (id,name,phone,email,source,status,budget,location,assigned_to,follow_up_date,notes,from_whatsapp,whatsapp_message_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, name, phone, email || "", source || "manual", status || "new", budget || "", location || "", assignedTo || "", followUpDate || "", notes || "", fromWhatsApp ? 1 : 0, whatsappMessageId || "", now, now);
    db.prepare("INSERT INTO lead_history (lead_id,action,note,date) VALUES (?,?,?,?)").run(id, "Lead Created", `New lead added via ${source || "manual"}`, now);
    const lead = db.prepare("SELECT * FROM leads WHERE id=?").get(id);
    res.status(201).json({ success: true, data: formatLead(lead), id });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/leads/:id
router.put("/:id", (req, res) => {
  try {
    const existing = db.prepare("SELECT * FROM leads WHERE id=?").get(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "Lead not found" });
    const { name, phone, email, source, status, budget, location, assignedTo, followUpDate, notes } = req.body;
    const now = new Date().toISOString();
    db.prepare(`UPDATE leads SET name=?,phone=?,email=?,source=?,status=?,budget=?,location=?,assigned_to=?,follow_up_date=?,notes=?,updated_at=? WHERE id=?`).run(name || existing.name, phone || existing.phone, email !== undefined ? email : existing.email, source || existing.source, status || existing.status, budget !== undefined ? budget : existing.budget, location !== undefined ? location : existing.location, assignedTo !== undefined ? assignedTo : existing.assigned_to, followUpDate !== undefined ? followUpDate : existing.follow_up_date, notes !== undefined ? notes : existing.notes, now, req.params.id);
    if (status && status !== existing.status) {
      db.prepare("INSERT INTO lead_history (lead_id,action,note,date) VALUES (?,?,?,?)").run(req.params.id, "Status Changed", `Status changed from ${existing.status} to ${status}`, now);
    }
    const updated = db.prepare("SELECT * FROM leads WHERE id=?").get(req.params.id);
    res.json({ success: true, data: formatLead(updated) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/leads/:id
router.delete("/:id", (req, res) => {
  try {
    const existing = db.prepare("SELECT * FROM leads WHERE id=?").get(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "Lead not found" });
    db.prepare("DELETE FROM leads WHERE id=?").run(req.params.id);
    res.json({ success: true, message: "Lead deleted" });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/leads/:id/history
router.post("/:id/history", (req, res) => {
  try {
    const existing = db.prepare("SELECT * FROM leads WHERE id=?").get(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "Lead not found" });
    const { action, note } = req.body;
    if (!action) return res.status(400).json({ success: false, error: "Action is required" });
    const now = new Date().toISOString();
    const result = db.prepare("INSERT INTO lead_history (lead_id,action,note,date) VALUES (?,?,?,?)").run(req.params.id, action, note || "", now);
    db.prepare("UPDATE leads SET updated_at=? WHERE id=?").run(now, req.params.id);
    res.status(201).json({ success: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
