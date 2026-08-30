'use strict';

const assert = require('node:assert/strict');
const { PassThrough, Readable } = require('node:stream');
const test = require('node:test');

const {
  getAuthorizationCode,
  getUserId,
  parseArguments,
  retrieveAccountId,
  run,
  userIdToAccountId
} = require('../bin/psn-account-id');

test('extracts the OAuth code from a redirect URL', () => {
  assert.equal(
    getAuthorizationCode('https://example.com/redirect?state=x&code=abc%2B123'),
    'abc+123'
  );
});

test('rejects a redirect URL without a code', () => {
  assert.throws(
    () => getAuthorizationCode('https://example.com/redirect'),
    /does not contain an authorization code/
  );
});

test('converts unsigned 64-bit IDs to little-endian Base64', () => {
  assert.equal(userIdToAccountId('0'), 'AAAAAAAAAAA=');
  assert.equal(userIdToAccountId('1'), 'AQAAAAAAAAA=');
  assert.equal(userIdToAccountId('18446744073709551615'), '//////////8=');
});

test('rejects user IDs outside the unsigned 64-bit range', () => {
  assert.throws(() => userIdToAccountId('-1'), /64-bit range/);
  assert.throws(() => userIdToAccountId('18446744073709551616'), /64-bit range/);
});

test('preserves a large unquoted user ID from JSON', () => {
  const raw = '{"user_id":18446744073709551615}';
  assert.equal(getUserId(JSON.parse(raw), raw), '18446744073709551615');
});

test('performs the same two-request OAuth flow as Chiaki', async () => {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, options });
    const body = requests.length === 1
      ? '{"access_token":"token/with spaces"}'
      : '{"user_id":"1"}';
    return { ok: true, status: 200, text: async () => body };
  };

  const result = await retrieveAccountId('temporary-code', fetch);

  assert.deepEqual(result, { userId: '1', accountId: 'AQAAAAAAAAA=' });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.method, 'POST');
  assert.match(requests[0].options.body, /code=temporary-code/);
  assert.match(requests[0].options.headers.authorization, /^Basic /);
  assert.match(requests[1].url, /token%2Fwith%20spaces$/);
  assert.equal(requests[0].options.headers.authorization, requests[1].options.headers.authorization);
});

test('parses the supported CLI flags and rejects unknown ones', () => {
  assert.deepEqual(parseArguments(['--no-open']), { open: false });
  assert.deepEqual(parseArguments(['--help']), { open: true, help: true });
  assert.throws(() => parseArguments(['--wat']), /Unknown option/);
});

test('runs the complete CLI flow with piped input', async () => {
  const input = Readable.from(['https://example.com/redirect?code=temporary-code\n']);
  const output = new PassThrough();
  let printed = '';
  output.on('data', (chunk) => {
    printed += chunk;
  });

  let request = 0;
  const fetch = async () => {
    request += 1;
    const body = request === 1 ? '{"access_token":"token"}' : '{"user_id":"1"}';
    return { ok: true, status: 200, text: async () => body };
  };

  await run([], { input, output, fetch });

  assert.match(printed, /Your PSN Account ID:\nAQAAAAAAAAA=/);
  assert.equal(request, 2);
});
