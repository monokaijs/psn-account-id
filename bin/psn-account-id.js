#!/usr/bin/env node

'use strict';

const { spawn } = require('node:child_process');
const readline = require('node:readline/promises');
const { version } = require('../package.json');

// Credentials used by the official PlayStation Remote Play client, matching Chiaki's script.
const CLIENT_ID = 'ba495a24-818c-472b-b12d-ff231c1b5745';
const CLIENT_SECRET = 'mvaiZkRsAsI1IBkY';
const REDIRECT_URI = 'https://remoteplay.dl.playstation.net/remoteplay/redirect';
const TOKEN_URL = 'https://auth.api.sonyentertainmentnetwork.com/2.0/oauth/token';
const AUTHORIZE_URL =
  'https://auth.api.sonyentertainmentnetwork.com/2.0/oauth/authorize' +
  '?service_entity=urn:service-entity:psn' +
  '&response_type=code' +
  `&client_id=${CLIENT_ID}` +
  `&redirect_uri=${REDIRECT_URI}` +
  '&scope=psn:clientapp' +
  '&request_locale=en_US' +
  '&ui=pr' +
  '&service_logo=ps' +
  '&layout_type=popup' +
  '&smcid=remoteplay' +
  '&prompt=always' +
  '&PlatformPrivacyWs1=minimal';

const MAX_UINT64 = (1n << 64n) - 1n;
const REQUEST_TIMEOUT_MS = 30_000;

function getAuthorizationCode(value) {
  let url;

  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('That is not a valid redirect URL. Copy the full URL from the address bar.');
  }

  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    const description = url.searchParams.get('error_description');
    throw new Error(`PlayStation sign-in failed: ${description || oauthError}`);
  }

  const code = url.searchParams.get('code');
  if (!code) {
    throw new Error('The redirect URL does not contain an authorization code.');
  }

  return code;
}

function getUserId(json, rawJson = '') {
  const value = json && json.user_id;

  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return value;
  }

  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }

  // JSON.parse rounds large unquoted integers. Recover the exact digits from the response.
  if (typeof value === 'number') {
    const match = rawJson.match(/"user_id"\s*:\s*(\d+)/);
    if (match) return match[1];
  }

  throw new Error('The PlayStation response did not contain a valid user ID.');
}

function userIdToAccountId(userId) {
  let id;

  try {
    id = BigInt(userId);
  } catch {
    throw new Error('The PlayStation response contained an invalid user ID.');
  }

  if (id < 0n || id > MAX_UINT64) {
    throw new Error('The PlayStation user ID is outside the expected 64-bit range.');
  }

  const bytes = Buffer.allocUnsafe(8);
  bytes.writeBigUInt64LE(id);
  return bytes.toString('base64');
}

async function fetchText(fetchImpl, url, options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  timeout.unref?.();

  let response;
  try {
    response = await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('The PlayStation request timed out. Please try again.');
    }
    throw new Error('Could not connect to PlayStation. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
  }

  const text = await response.text();
  if (!response.ok) {
    let detail = '';
    try {
      const body = JSON.parse(text);
      const message = body.error_description || body.error;
      if (typeof message === 'string' && message.length <= 200) detail = `: ${message}`;
    } catch {
      // Avoid printing the raw response because it may contain sensitive OAuth data.
    }
    throw new Error(`PlayStation returned HTTP ${response.status}${detail}`);
  }

  return text;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('PlayStation returned an invalid response. Please try again.');
  }
}

async function retrieveAccountId(code, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('This tool requires Node.js 18 or newer.');
  }

  const authorization = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
  const tokenBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI
  });

  const tokenText = await fetchText(fetchImpl, TOKEN_URL, {
    method: 'POST',
    headers: {
      authorization,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: tokenBody.toString()
  });
  const token = parseJson(tokenText).access_token;

  if (typeof token !== 'string' || !token) {
    throw new Error('The PlayStation response did not contain an access token.');
  }

  const accountText = await fetchText(
    fetchImpl,
    `${TOKEN_URL}/${encodeURIComponent(token)}`,
    { headers: { authorization } }
  );
  const userId = getUserId(parseJson(accountText), accountText);

  return { userId, accountId: userIdToAccountId(userId) };
}

function openBrowser(url) {
  let command;
  let args;

  if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else {
    command = 'xdg-open';
    args = [url];
  }

  const child = spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });
  child.on('error', () => {});
  child.unref();
}

function printHelp(output) {
  output.write(
    `psn-account-id ${version}\n\n` +
      'Get the PSN Account ID used by Chiaki and Chiaki-ng.\n\n' +
      'Usage:\n' +
      '  psn-account-id [--no-open]\n\n' +
      'Options:\n' +
      '  --no-open     Do not try to open the sign-in page\n' +
      '  -h, --help    Show help\n' +
      '  -v, --version Show version\n'
  );
}

function parseArguments(args) {
  const options = { open: true };

  for (const arg of args) {
    if (arg === '--no-open') options.open = false;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '-v' || arg === '--version') options.version = true;
    else throw new Error(`Unknown option: ${arg}`);
  }

  return options;
}

async function run(args = process.argv.slice(2), io = {}) {
  const input = io.input || process.stdin;
  const output = io.output || process.stdout;
  const options = parseArguments(args);

  if (options.help) {
    printHelp(output);
    return;
  }
  if (options.version) {
    output.write(`${version}\n`);
    return;
  }

  output.write('\nPSN Account ID for Chiaki\n\n');
  output.write('1. Sign in to PlayStation at this URL:\n\n');
  output.write(`${AUTHORIZE_URL}\n\n`);

  if (options.open && input.isTTY && output.isTTY) openBrowser(AUTHORIZE_URL);

  output.write('2. When the page says "redirect", copy its full address-bar URL.\n');
  const prompt = readline.createInterface({ input, output });
  let redirectUrl;
  try {
    redirectUrl = await prompt.question('3. Paste that URL here: ');
  } finally {
    prompt.close();
  }

  const code = getAuthorizationCode(redirectUrl);
  output.write('\nRequesting your account ID...\n');
  const result = await retrieveAccountId(code, io.fetch);

  output.write(`\nYour PSN Account ID:\n${result.accountId}\n`);
  output.write('\nCopy this value into Chiaki. It is not your PSN username.\n');
}

if (require.main === module) {
  run().catch((error) => {
    process.stderr.write(`\nError: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  AUTHORIZE_URL,
  getAuthorizationCode,
  getUserId,
  parseArguments,
  retrieveAccountId,
  run,
  userIdToAccountId
};
