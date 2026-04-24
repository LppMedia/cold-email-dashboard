require('dotenv').config();
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode=WAL');
db.exec('PRAGMA foreign_keys=ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_email TEXT NOT NULL,
    gmail_app_password TEXT NOT NULL,
    daily_limit INTEGER DEFAULT 100,
    status TEXT DEFAULT 'draft',
    email1_subject_a TEXT DEFAULT 'idea rápida para {{CompanyName}}',
    email1_subject_b TEXT DEFAULT '{{CompanyName}} + presencia digital',
    email1_body TEXT DEFAULT '<p>Hola,</p><p>{{Personalization}}</p><p>Si te parece relevante, con gusto te muestro cómo funcionaría — sin compromiso, solo una llamada corta de 15 min.</p><p>Saludos,<br>{{SenderName}}</p>',
    email2_subject_a TEXT DEFAULT 're: {{CompanyName}}',
    email2_subject_b TEXT DEFAULT 'números reales para {{CompanyName}}',
    email2_body TEXT DEFAULT '<p>{{FollowUp1}}</p><p>Saludos,<br>{{SenderName}}</p>',
    email3_subject_a TEXT DEFAULT 'cerrando el ciclo',
    email3_subject_b TEXT DEFAULT '¿no es el momento?',
    email3_body TEXT DEFAULT '<p>{{FollowUp2}}</p><p>{{SenderName}}</p>',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    first_name TEXT DEFAULT '',
    company_name TEXT DEFAULT '',
    website TEXT DEFAULT '',
    vertical TEXT DEFAULT '',
    pain_point TEXT DEFAULT '',
    offer_type TEXT DEFAULT '',
    personalization TEXT DEFAULT '',
    follow_up1 TEXT DEFAULT '',
    follow_up2 TEXT DEFAULT '',
    variant_ab TEXT DEFAULT 'A',
    status TEXT DEFAULT 'pending',
    email1_sent_at TEXT,
    email2_sent_at TEXT,
    email3_sent_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(campaign_id, email)
  );

  CREATE TABLE IF NOT EXISTS opens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    email_num INTEGER NOT NULL,
    opened_at TEXT DEFAULT (datetime('now')),
    ip TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_leads_campaign ON leads(campaign_id);
  CREATE INDEX IF NOT EXISTS idx_leads_status   ON leads(status);
  CREATE INDEX IF NOT EXISTS idx_opens_lead     ON opens(lead_id);
`);

module.exports = db;
