const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

process.env.DB_PATH = path.join(__dirname, 'test.db');

const db = require('../db');

after(() => {
  db.close();
  if (fs.existsSync(process.env.DB_PATH)) fs.unlinkSync(process.env.DB_PATH);
});

test('creates campaigns table', () => {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='campaigns'").get();
  assert.equal(row.name, 'campaigns');
});

test('creates leads table', () => {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='leads'").get();
  assert.equal(row.name, 'leads');
});

test('creates opens table', () => {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='opens'").get();
  assert.equal(row.name, 'opens');
});

test('inserts and retrieves a campaign', () => {
  const info = db.prepare(`
    INSERT INTO campaigns (name, sender_name, sender_email, gmail_app_password)
    VALUES ('Test Camp', 'Bob', 'bob@gmail.com', 'abc123')
  `).run();
  assert.ok(info.lastInsertRowid > 0);

  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(info.lastInsertRowid);
  assert.equal(row.name, 'Test Camp');
  assert.equal(row.status, 'draft');
  assert.equal(row.daily_limit, 100);
});

test('inserts a lead with variant_ab assigned', () => {
  const camp = db.prepare(`
    INSERT INTO campaigns (name, sender_name, sender_email, gmail_app_password)
    VALUES ('C2', 'Ana', 'ana@gmail.com', 'xyz')
  `).run();

  db.prepare(`
    INSERT INTO leads (campaign_id, email, company_name, variant_ab)
    VALUES (?, 'lead@acme.com', 'Acme', 'A')
  `).run(camp.lastInsertRowid);

  const lead = db.prepare('SELECT * FROM leads WHERE email = ?').get('lead@acme.com');
  assert.equal(lead.company_name, 'Acme');
  assert.equal(lead.status, 'pending');
  assert.equal(lead.variant_ab, 'A');
});
