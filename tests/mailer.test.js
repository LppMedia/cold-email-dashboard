const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveVariables, buildEmailBody } = require('../mailer');

const fakeLead = {
  id: 42,
  company_name: 'Acme Corp',
  first_name: 'Jane',
  personalization: 'Vi que Acme no tiene web activa.',
  follow_up1: 'Retomando sobre Acme...',
  follow_up2: 'Último mensaje sobre Acme...',
  vertical: 'Negocio Local',
  pain_point: 'Sin Web',
};

test('resolveVariables replaces CompanyName', () => {
  const result = resolveVariables('Hola {{CompanyName}}', fakeLead);
  assert.equal(result, 'Hola Acme Corp');
});

test('resolveVariables replaces all known tokens', () => {
  const template = '{{CompanyName}} {{FirstName}} {{Personalization}} {{FollowUp1}} {{FollowUp2}} {{Vertical}} {{PainPoint}}';
  const result = resolveVariables(template, fakeLead);
  assert.ok(!result.includes('{{'), `Unreplaced tokens remain: ${result}`);
});

test('resolveVariables handles missing fields gracefully', () => {
  const result = resolveVariables('Hi {{CompanyName}}', { company_name: '' });
  assert.equal(result, 'Hi ');
});

test('buildEmailBody appends tracking pixel when appUrl provided', () => {
  const body = '<p>Hello</p>';
  const result = buildEmailBody(body, fakeLead, 42, 1, 'https://myapp.railway.app');
  assert.ok(result.includes('<img src="https://myapp.railway.app/t/42/1"'));
  assert.ok(result.includes('width="1" height="1"'));
});

test('buildEmailBody resolves variables in body', () => {
  const body = '<p>{{CompanyName}}</p>';
  const result = buildEmailBody(body, fakeLead, 42, 1, '');
  assert.ok(result.includes('Acme Corp'));
});

test('buildEmailBody omits pixel when no appUrl', () => {
  const body = '<p>Hello</p>';
  const result = buildEmailBody(body, fakeLead, 42, 1, '');
  assert.ok(!result.includes('<img'));
});
