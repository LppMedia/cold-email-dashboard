require('dotenv').config();
const express = require('express');
const path = require('path');
const db = require('./db');
const { sendEmail } = require('./mailer');
const { startScheduler } = require('./scheduler');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

// ─── HEALTH ───────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ ok: true }));

// ─── CAMPAIGNS ────────────────────────────────────────────

function scrubCampaign(c) {
  if (!c) return c;
  const { gmail_app_password, ...safe } = c;
  return safe;
}

app.get('/api/campaigns', (req, res) => {
  const campaigns = db.prepare('SELECT * FROM campaigns ORDER BY created_at DESC').all();
  const result = campaigns.map(c => {
    const total = db.prepare('SELECT COUNT(*) as n FROM leads WHERE campaign_id = ?').get(c.id).n;
    const sent = db.prepare("SELECT COUNT(*) as n FROM leads WHERE campaign_id = ? AND status != 'pending' AND status != 'failed'").get(c.id).n;
    const opened = db.prepare('SELECT COUNT(DISTINCT lead_id) as n FROM opens WHERE lead_id IN (SELECT id FROM leads WHERE campaign_id = ?)').get(c.id).n;
    return { ...scrubCampaign(c), stats: { total, sent, opened } };
  });
  res.json(result);
});

app.get('/api/campaigns/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  res.json(scrubCampaign(c));
});

app.post('/api/campaigns', (req, res) => {
  const { name, sender_name, sender_email, gmail_app_password, daily_limit } = req.body;
  if (!name || !sender_name || !sender_email || !gmail_app_password) {
    return res.status(400).json({ error: 'name, sender_name, sender_email, gmail_app_password are required' });
  }
  const info = db.prepare(`
    INSERT INTO campaigns (name, sender_name, sender_email, gmail_app_password, daily_limit)
    VALUES (?, ?, ?, ?, ?)
  `).run(name, sender_name, sender_email, gmail_app_password, daily_limit || 100);
  res.status(201).json(scrubCampaign(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(info.lastInsertRowid)));
});

app.put('/api/campaigns/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  const fields = [
    'name','sender_name','sender_email','gmail_app_password','daily_limit','status',
    'email1_subject_a','email1_subject_b','email1_body',
    'email2_subject_a','email2_subject_b','email2_body',
    'email3_subject_a','email3_subject_b','email3_body',
  ];
  const updates = fields.filter(f => req.body[f] !== undefined);
  if (updates.length === 0) return res.json(scrubCampaign(c));
  db.prepare(`UPDATE campaigns SET ${updates.map(f => `${f} = ?`).join(', ')} WHERE id = ?`)
    .run(...updates.map(f => req.body[f]), req.params.id);
  res.json(scrubCampaign(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id)));
});

app.delete('/api/campaigns/:id', (req, res) => {
  db.prepare('DELETE FROM campaigns WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ─── LEADS ────────────────────────────────────────────────

const SKIP_PATTERNS = [
  'support@','help@','info@','contact@','privacy@','legal@',
  'noreply@','no-reply@','webmaster@','admin@','returns@','customerservice@',
];
function shouldSkipEmail(email) {
  return SKIP_PATTERNS.some(p => email.toLowerCase().includes(p));
}
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (const char of line) {
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ',' && !inQuotes) { result.push(current.trim()); current = ''; }
    else current += char;
  }
  result.push(current.trim());
  return result;
}

app.get('/api/campaigns/:id/leads', (req, res) => {
  const leads = db.prepare('SELECT * FROM leads WHERE campaign_id = ? ORDER BY created_at').all(req.params.id);
  const result = leads.map(lead => {
    const openCount = db.prepare('SELECT COUNT(*) as n FROM opens WHERE lead_id = ?').get(lead.id).n;
    return { ...lead, open_count: openCount };
  });
  res.json(result);
});

app.post('/api/campaigns/:id/leads/import', express.text({ type: 'text/plain', limit: '10mb' }), (req, res) => {
  const campaignId = parseInt(req.params.id);
  const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId);
  if (!c) return res.status(404).json({ error: 'Campaign not found' });
  const csvText = req.body;
  if (!csvText) return res.status(400).json({ error: 'CSV body required' });

  const lines = csvText.trim().split('\n');
  const headers = parseCSVLine(lines[0]).map(h => h.trim());
  const COL = (name) => {
    for (const v of [name, name.toLowerCase(), name.toUpperCase()]) {
      const idx = headers.indexOf(v);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const emailIdx = COL('Email') >= 0 ? COL('Email') : COL('email');
  if (emailIdx < 0) return res.status(400).json({ error: 'CSV must have an Email column' });

  const insert = db.prepare(`
    INSERT OR IGNORE INTO leads
    (campaign_id, email, first_name, company_name, website, vertical, pain_point, offer_type, personalization, follow_up1, follow_up2, variant_ab)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const { aCount } = db.prepare("SELECT COUNT(*) as aCount FROM leads WHERE campaign_id=? AND variant_ab='A'").get(campaignId);
  const { bCount } = db.prepare("SELECT COUNT(*) as bCount FROM leads WHERE campaign_id=? AND variant_ab='B'").get(campaignId);
  let imported = 0, skipped = 0;
  let abCounter = aCount <= bCount ? 0 : 1;
  const importMany = db.transaction(() => {
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const vals = parseCSVLine(lines[i]);
      const email = vals[emailIdx]?.trim().toLowerCase();
      if (!email || !email.includes('@') || shouldSkipEmail(email)) { skipped++; continue; }
      const get = (name) => vals[COL(name)]?.trim() || '';
      const variant = abCounter % 2 === 0 ? 'A' : 'B';
      abCounter++;
      insert.run(campaignId, email,
        get('FirstName') || get('first_name'),
        get('CompanyName') || get('company_name'),
        get('Website') || get('website'),
        get('Vertical') || get('vertical'),
        get('PainPoint') || get('pain_point'),
        get('OfferType') || get('offer_type'),
        get('Personalization') || get('personalization'),
        get('FollowUp1') || get('follow_up1'),
        get('FollowUp2') || get('follow_up2'),
        variant,
      );
      imported++;
    }
  });
  importMany();
  res.json({ imported, skipped });
});

app.put('/api/leads/:id', (req, res) => {
  const fields = ['first_name','company_name','personalization','follow_up1','follow_up2','status','variant_ab'];
  const updates = fields.filter(f => req.body[f] !== undefined);
  if (updates.length === 0) return res.json({ ok: true });
  db.prepare(`UPDATE leads SET ${updates.map(f => `${f} = ?`).join(', ')} WHERE id = ?`)
    .run(...updates.map(f => req.body[f]), req.params.id);
  res.json(db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id));
});

app.delete('/api/campaigns/:id/leads', (req, res) => {
  const info = db.prepare('DELETE FROM leads WHERE campaign_id = ?').run(req.params.id);
  res.json({ deleted: info.changes });
});

// ─── SEND ─────────────────────────────────────────────────

app.post('/api/send/:leadId/:emailNum', async (req, res) => {
  const leadId = parseInt(req.params.leadId);
  const emailNum = parseInt(req.params.emailNum);
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(lead.campaign_id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  try {
    await sendEmail({ campaign, lead, emailNum });
    const statusMap = { 1:'email1_sent', 2:'email2_sent', 3:'email3_sent' };
    const sentAtMap = { 1:'email1_sent_at', 2:'email2_sent_at', 3:'email3_sent_at' };
    db.prepare(`UPDATE leads SET status = ?, ${sentAtMap[emailNum]} = datetime('now') WHERE id = ?`)
      .run(statusMap[emailNum], leadId);
    res.json({ ok: true });
  } catch (err) {
    db.prepare("UPDATE leads SET status = 'failed' WHERE id = ?").run(leadId);
    res.status(500).json({ error: err.message });
  }
});

// ─── TRACKING PIXEL ───────────────────────────────────────

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

app.get('/t/:leadId/:emailNum', (req, res) => {
  const { leadId, emailNum } = req.params;
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
  const recent = db.prepare(`
    SELECT id FROM opens WHERE lead_id = ? AND email_num = ? AND ip = ?
    AND opened_at >= datetime('now', '-1 hour')
  `).get(leadId, emailNum, ip);
  if (!recent) {
    db.prepare('INSERT INTO opens (lead_id, email_num, ip) VALUES (?, ?, ?)').run(leadId, emailNum, ip);
  }
  res.set('Content-Type', 'image/gif');
  res.set('Cache-Control', 'no-store, no-cache');
  res.send(PIXEL);
});

// ─── BULK SEND EMAIL 1 ────────────────────────────────────

app.post('/api/campaigns/:id/send-all', async (req, res) => {
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  const pending = db.prepare("SELECT * FROM leads WHERE campaign_id = ? AND status = 'pending'").all(campaign.id);
  if (pending.length === 0) return res.json({ sent: 0, failed: 0 });

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const alreadySentToday = db.prepare(`
    SELECT COUNT(*) as n FROM leads
    WHERE campaign_id = ? AND (email1_sent_at >= ? OR email2_sent_at >= ? OR email3_sent_at >= ?)
  `).get(campaign.id, todayStart.toISOString(), todayStart.toISOString(), todayStart.toISOString()).n;

  let remaining = campaign.daily_limit - alreadySentToday;
  if (remaining <= 0) return res.json({ sent: 0, failed: 0, message: 'Daily limit reached' });

  let sent = 0, failed = 0;
  const errors = [];
  for (const lead of pending) {
    try {
      await sendEmail({ campaign, lead, emailNum: 1 });
      db.prepare("UPDATE leads SET status = 'email1_sent', email1_sent_at = datetime('now') WHERE id = ?").run(lead.id);
      sent++;
      if (sent >= remaining) break;
    } catch (err) {
      failed++;
      db.prepare("UPDATE leads SET status = 'failed' WHERE id = ?").run(lead.id);
      const msg = err.message;
      if (!errors.includes(msg)) errors.push(msg);
    }
  }
  res.json({ sent, failed, errors });
});

// ─── START ────────────────────────────────────────────────

const server = app.listen(PORT, () => {
  console.log(`Dashboard running on http://localhost:${PORT}`);
  if (process.env.NODE_ENV !== 'test') startScheduler();
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});

module.exports = app;
