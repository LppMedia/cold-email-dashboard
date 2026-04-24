require('dotenv').config();
const nodemailer = require('nodemailer');

const APP_URL = process.env.APP_URL || '';

function resolveVariables(template, lead) {
  return (template || '')
    .replace(/\{\{CompanyName\}\}/g, lead.company_name || '')
    .replace(/\{\{FirstName\}\}/g, lead.first_name || '')
    .replace(/\{\{Personalization\}\}/g, lead.personalization || '')
    .replace(/\{\{FollowUp1\}\}/g, lead.follow_up1 || '')
    .replace(/\{\{FollowUp2\}\}/g, lead.follow_up2 || '')
    .replace(/\{\{Vertical\}\}/g, lead.vertical || '')
    .replace(/\{\{PainPoint\}\}/g, lead.pain_point || '')
    .replace(/\{\{SenderName\}\}/g, lead._senderName || '');
}

function buildEmailBody(bodyTemplate, lead, leadId, emailNum, appUrl) {
  const resolved = resolveVariables(bodyTemplate, lead);
  const url = appUrl || APP_URL;
  const pixel = url
    ? `<img src="${url}/t/${leadId}/${emailNum}" width="1" height="1" style="display:none">`
    : '';
  return resolved + pixel;
}

async function sendEmail({ campaign, lead, emailNum }) {
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    auth: {
      user: campaign.sender_email,
      pass: campaign.gmail_app_password,
    },
  });

  const variant = (lead.variant_ab || 'A').toLowerCase();
  const subjectTemplate =
    campaign[`email${emailNum}_subject_${variant}`] ||
    campaign[`email${emailNum}_subject_a`] ||
    '';
  const bodyTemplate = campaign[`email${emailNum}_body`] || '';

  const leadWithSender = { ...lead, _senderName: campaign.sender_name };
  const subject = resolveVariables(subjectTemplate, leadWithSender).replace(/[\r\n]/g, '');
  const html = buildEmailBody(bodyTemplate, leadWithSender, lead.id, emailNum, APP_URL);
  const safeName = campaign.sender_name.replace(/[\r\n"]/g, '');

  await transporter.sendMail({
    from: `"${safeName}" <${campaign.sender_email}>`,
    to: lead.email,
    subject,
    html,
  });
}

module.exports = { sendEmail, resolveVariables, buildEmailBody };
