import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  buildXCookieHeader,
  decodeCookieRow,
  decryptChromiumCookie,
  extractXUserIdFromTwid,
  isSafeCookieValue,
  isSupportedXCookieHost,
  normalizeCookieValueBuffer,
} from '../src/local-cookies.js';

function encryptCookieValue(value, password, { hostKey = '', hostPrefix = false } = {}) {
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const iv = Buffer.alloc(16, ' ');
  const plain = hostPrefix
    ? Buffer.concat([crypto.createHash('sha256').update(hostKey).digest(), Buffer.from(value)])
    : Buffer.from(value);
  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]).toString('hex');
}

test('Chromium cookie decoding supports old v10 encrypted values', () => {
  const password = 'test safe storage';
  const encryptedHex = encryptCookieValue('csrf123', password);
  const decrypted = decryptChromiumCookie(encryptedHex, password);

  assert.equal(normalizeCookieValueBuffer(decrypted, '.x.com'), 'csrf123');
});

test('Chromium cookie decoding strips newer host hash prefixes', () => {
  const password = 'test safe storage';
  const encryptedHex = encryptCookieValue('auth-token-value', password, {
    hostKey: '.x.com',
    hostPrefix: true,
  });

  const decoded = decodeCookieRow({
    host_key: '.x.com',
    name: 'auth_token',
    value: '',
    encrypted_hex: encryptedHex,
  }, password);

  assert.equal(decoded.value, 'auth-token-value');
  assert.equal(decoded.invalid, false);
});

test('unsafe cookie values are rejected before request headers are built', () => {
  assert.equal(isSafeCookieValue(`bad${String.fromCharCode(0)}value`), false);
  assert.equal(isSafeCookieValue(`bad${String.fromCharCode(256)}value`), false);

  const decoded = decodeCookieRow({
    host_key: '.x.com',
    name: 'ct0',
    value: `bad${String.fromCharCode(0)}value`,
    encrypted_hex: '',
  }, 'unused');

  assert.equal(decoded.invalid, true);
  assert.equal(decoded.value, '');
});

test('X cookie headers use only safe allowlisted cookies', () => {
  const result = buildXCookieHeader([
    { name: 'auth_token', value: 'auth123' },
    { name: 'ct0', value: 'csrf123' },
    { name: 'twid', value: 'u%3D12345' },
    { name: 'unrelated_cookie', value: 'do-not-send' },
  ]);

  assert.equal(result.cookieHeader, 'auth_token=auth123; ct0=csrf123; twid=u%3D12345');
  assert.equal(result.csrfToken, 'csrf123');
  assert.equal(result.rawTwid, 'u%3D12345');
  assert.equal(result.cookieHeader.includes('do-not-send'), false);
});

test('X cookie reading only accepts real X and Twitter cookie domains', () => {
  assert.equal(isSupportedXCookieHost('x.com'), true);
  assert.equal(isSupportedXCookieHost('.x.com'), true);
  assert.equal(isSupportedXCookieHost('twitter.com'), true);
  assert.equal(isSupportedXCookieHost('.twitter.com'), true);
  assert.equal(isSupportedXCookieHost('evilx.com'), false);
  assert.equal(isSupportedXCookieHost('.not-twitter.com'), false);

  const decoded = decodeCookieRow({
    host_key: 'evilx.com',
    name: 'auth_token',
    value: 'wrong-domain-token',
    encrypted_hex: '',
  }, 'unused');

  assert.equal(decoded, null);
});

test('a malformed optional twid cookie does not break a readable X session', () => {
  assert.equal(extractXUserIdFromTwid('u%3D12345'), '12345');
  assert.equal(extractXUserIdFromTwid('%E0%A4%A'), '');
  assert.equal(extractXUserIdFromTwid('not-a-user-id'), '');
});
