const cron = require('node-cron');
const db = require('./db');
const { sendEmail } = require('./mailer');

async function runFollowUps() {
  const campaigns = db.prepare("SELECT * FROM campaigns WHERE status = 'active'").all();

  for (const campaign of campaigns) {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const startIso = todayStart.toISOString();

    const sentToday = db.prepare(`
      SELECT COUNT(*) as n FROM leads
      WHERE campaign_id = ?
      AND (email1_sent_at >= ? OR email2_sent_at >= ? OR email3_sent_at >= ?)
    `).get(campaign.id, startIso, startIso, startIso).n;

    let remaining = campaign.daily_limit - sentToday;
    if (remaining <= 0) continue;

    const email2Due = db.prepare(`
      SELECT * FROM leads
      WHERE campaign_id = ?
        AND status = 'email1_sent'
        AND email2_sent_at IS NULL
        AND datetime(email1_sent_at, '+3 days') <= datetime('now')
      LIMIT ?
    `).all(campaign.id, remaining);

    for (const lead of email2Due) {
      try {
        await sendEmail({ campaign, lead, emailNum: 2 });
        db.prepare("UPDATE leads SET status='email2_sent', email2_sent_at=datetime('now') WHERE id=?").run(lead.id);
        remaining--;
        console.log(`[scheduler] Sent email 2 to ${lead.email}`);
      } catch (err) {
        db.prepare("UPDATE leads SET status='failed' WHERE id=?").run(lead.id);
        console.error(`[scheduler] Failed email 2 for ${lead.email}: ${err.message}`);
      }
      if (remaining <= 0) break;
    }

    if (remaining <= 0) continue;

    const email3Due = db.prepare(`
      SELECT * FROM leads
      WHERE campaign_id = ?
        AND status = 'email2_sent'
        AND email3_sent_at IS NULL
        AND datetime(email1_sent_at, '+7 days') <= datetime('now')
      LIMIT ?
    `).all(campaign.id, remaining);

    for (const lead of email3Due) {
      try {
        await sendEmail({ campaign, lead, emailNum: 3 });
        db.prepare("UPDATE leads SET status='email3_sent', email3_sent_at=datetime('now') WHERE id=?").run(lead.id);
        remaining--;
        console.log(`[scheduler] Sent email 3 to ${lead.email}`);
      } catch (err) {
        db.prepare("UPDATE leads SET status='failed' WHERE id=?").run(lead.id);
        console.error(`[scheduler] Failed email 3 for ${lead.email}: ${err.message}`);
      }
      if (remaining <= 0) break;
    }
  }
}

function startScheduler() {
  cron.schedule('0 * * * *', () => {
    console.log('[scheduler] Checking follow-ups...');
    runFollowUps().catch(console.error);
  });
  console.log('[scheduler] Started — runs every hour at :00');
}

module.exports = { startScheduler, runFollowUps };
