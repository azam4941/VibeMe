/**
 * Login e-mail + phone OTP, with MsGate MOCKED: `axios.post` is replaced, so nothing here can send a real SMS or
 * e-mail, and no network is used. Run from backend/:  npm test
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { Logger } from '@nestjs/common';
import axios from 'axios';
import * as admin from 'firebase-admin';

process.env.MSGATE_URL = 'https://msgate.test';
process.env.MSGATE_KEY = 'test-key-not-real';
process.env.APP_NAME = 'Vibloom';
delete process.env.TRUST_PROXY_HOPS;

import { AuthService } from './auth.service';
import { MsGateService } from '../msgate/msgate.service';

type Call = { url: string; body: any; headers: Record<string, string> };
const calls: Call[] = [];
let answers: Array<{ status: number; data: any; headers?: Record<string, string> } | Error> = [];
const warnings: string[] = [];
const realPost = axios.post;
const realWarn = Logger.prototype.warn;

const ok202 = { status: 202, data: { id: 'msg_1', status: 'queued' } };
const msgGateError = (status: number, code: string, details?: unknown) => ({
  status,
  data: { error: { code, message: 'x', request_id: 'req_test', details } },
});
const emails = () => calls.filter((c) => c.url.endsWith('/v1/messages'));
/** The e-mail is queued in the background after the login answered: give it a moment. */
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => {
  calls.length = 0;
  warnings.length = 0;
  answers = [];
  (axios as any).post = async (url: string, body: any, cfg: any) => {
    calls.push({ url, body, headers: cfg.headers });
    const next = answers.shift() ?? ok202;
    if (next instanceof Error) throw next;
    return { headers: {}, ...next };
  };
  Logger.prototype.warn = function (msg: any) {
    warnings.push(String(msg));
  } as any;
});
afterEach(() => {
  (axios as any).post = realPost;
  Logger.prototype.warn = realWarn;
});

const googleToken = { firebase: { sign_in_provider: 'google.com' }, email: 'Rani@Example.com', email_verified: true, name: 'Rani' };

function build(opts: { existing?: any; blocked?: boolean } = {}) {
  const created: any[] = [];
  const store: any = opts.existing ? { ...opts.existing, isBlocked: !!opts.blocked } : null;
  const users: any = {
    findByEmail: async () => store,
    findByPhone: async () => store,
    create: async (data: any) => {
      const u = { _id: { toString: () => 'new-user-id' }, name: 'New User', ...data };
      created.push(u);
      return u;
    },
    update: async (_id: string, patch: any) => ({ ...store, ...patch }),
    updateLastActive: async () => undefined,
    withPhotos: async (u: any) => u,
    getPasswordHash: async () => null,
  };
  const jwt: any = { signAsync: async () => 'app-jwt-token' };
  const msgate = new MsGateService();
  (msgate as any).sleep = async () => undefined; // no real waiting in retries
  admin.auth().verifyIdToken = (async () => googleToken) as any;
  return { auth: new AuthService(users, jwt, msgate), created };
}
const existingUser = { _id: { toString: () => 'user-1' }, email: 'rani@example.com', name: 'Rani Sharma', phoneNumber: undefined };

describe('Google login e-mail', () => {
  it('sends ONE "you have signed in" e-mail to a returning user, after the login worked', async () => {
    const { auth } = build({ existing: existingUser });
    const result = await auth.verifyGoogleLogin('the-firebase-id-token');
    await settle();
    assert.equal(result.token, 'app-jwt-token');
    assert.equal(result.isNewUser, false);
    assert.equal(emails().length, 1);
    const m = emails()[0];
    assert.equal(m.url, 'https://msgate.test/v1/messages');
    assert.equal(m.headers.Authorization, 'Bearer test-key-not-real');
    assert.deepEqual(Object.keys(m.body).sort(), ['body', 'channel', 'subject', 'to']);
    assert.equal(m.body.channel, 'email');
    assert.equal(m.body.to, 'rani@example.com');
    assert.match(m.body.subject, /signed in/i);
    assert.match(m.body.body, /just signed in to Vibloom/);
    assert.match(m.body.body, /GMT/); // the login time
    assert.match(m.body.body, /If this was not you/);
    assert.ok(!m.body.body.includes('the-firebase-id-token') && !m.body.body.includes('app-jwt-token'), 'no token in the e-mail');
    assert.ok(!/https?:\/\//.test(m.body.body), 'no link in the e-mail');
  });

  it('sends one e-mail PER login (a second login sends a second e-mail, with a different Idempotency-Key)', async () => {
    const { auth } = build({ existing: existingUser });
    await auth.verifyGoogleLogin('t');
    await auth.verifyGoogleLogin('t');
    await settle();
    assert.equal(emails().length, 2);
    assert.notEqual(emails()[0].headers['Idempotency-Key'], emails()[1].headers['Idempotency-Key']);
  });

  it('sends the welcome (and no login e-mail) when the account is created', async () => {
    const { auth, created } = build();
    const result = await auth.verifyGoogleLogin('t');
    await settle();
    assert.equal(result.isNewUser, true);
    assert.equal(created.length, 1);
    assert.equal(emails().length, 1);
    assert.match(emails()[0].body.subject, /Welcome/);
    assert.equal(emails()[0].headers['Idempotency-Key'], 'welcome-new-user-id');
  });

  it('a failed e-mail never breaks the login, and only the error code and request id are logged', async () => {
    const { auth } = build({ existing: existingUser });
    answers = [msgGateError(422, 'channel_unavailable')];
    const result = await auth.verifyGoogleLogin('t');
    await settle();
    assert.equal(result.token, 'app-jwt-token');
    const line = warnings.find((w) => w.includes('login e-mail'));
    assert.ok(line, 'the failure is logged');
    assert.match(line!, /422 channel_unavailable \(request req_test\)/);
    assert.ok(!line!.includes('example.com') && !line!.includes('test-key-not-real'), 'no address or key in the log');
  });

  it('survives MsGate being unreachable (network error, retried, still no effect on the login)', async () => {
    const { auth } = build({ existing: existingUser });
    const down: any = new Error('connect ECONNREFUSED');
    down.code = 'ECONNREFUSED';
    answers = [down, down, down];
    const result = await auth.verifyGoogleLogin('t');
    await settle();
    assert.equal(result.token, 'app-jwt-token');
    assert.equal(emails().length, 3); // 3 attempts with the SAME Idempotency-Key
    assert.equal(new Set(emails().map((c) => c.headers['Idempotency-Key'])).size, 1);
  });

  it('sends no e-mail when the login itself fails (suspended account)', async () => {
    const { auth } = build({ existing: existingUser, blocked: true });
    await assert.rejects(() => auth.verifyGoogleLogin('t'), /suspended/);
    await settle();
    assert.equal(calls.length, 0);
  });

  it('sends nothing while MsGate is not set up, and the login still works', async () => {
    const { auth } = build({ existing: existingUser });
    const url = process.env.MSGATE_URL;
    delete process.env.MSGATE_URL;
    try {
      const result = await auth.verifyGoogleLogin('t');
      await settle();
      assert.equal(result.token, 'app-jwt-token');
      assert.equal(calls.length, 0);
    } finally {
      process.env.MSGATE_URL = url;
    }
  });
});

describe('phone login: the code is made and checked by MsGate', () => {
  it('send: normalises to E.164, asks MsGate once, returns no code', async () => {
    const { auth } = build();
    answers = [{ status: 202, data: { otp_id: 'o1', channel: 'sms', expires_in: 300, resend_after: 30 } }];
    const out = await auth.sendOtp('98765 43210', '10.0.0.5');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://msgate.test/v1/otp/send');
    assert.equal(calls[0].body.to, '+919876543210');
    assert.equal(calls[0].body.app_name, 'Vibloom');
    assert.equal('client_ip' in calls[0].body, false); // TRUST_PROXY_HOPS is unset
    assert.deepEqual(Object.keys(out), ['sent', 'message', 'expiresIn', 'resendAfter']);
    assert.deepEqual([out.expiresIn, out.resendAfter], [300, 30]); // MsGate's timers, passed on
    assert.ok(!JSON.stringify(out).match(/\d{6}/), 'no code in the answer');
  });

  it('send: no retry when MsGate fails (a retry could text the person twice)', async () => {
    const { auth } = build();
    answers = [msgGateError(503, 'unavailable'), ok202];
    await assert.rejects(() => auth.sendOtp('9876543210'), (e: any) => e.getResponse().code === 'SMS_FALLBACK');
    assert.equal(calls.length, 1);
  });

  it('send: the app may fall back to Firebase only when nothing was sent and no limit refused it', async () => {
    const { auth } = build();
    const noAnswer = (code: string) => Object.assign(new Error('x'), { code });
    const cases: Array<[any, number, string | undefined]> = [
      [msgGateError(422, 'channel_unavailable'), 503, 'SMS_FALLBACK'],
      [msgGateError(401, 'unauthorized'), 503, 'SMS_FALLBACK'],
      [noAnswer('ECONNREFUSED'), 503, 'SMS_FALLBACK'],
      [msgGateError(429, 'quota_exceeded'), 429, undefined],
      [msgGateError(429, 'rate_limited'), 429, undefined],
      [msgGateError(429, 'otp_rate_limited'), 429, undefined],
      [msgGateError(422, 'recipient_suppressed'), 400, undefined],
      [msgGateError(422, 'something_new'), 424, undefined],
      [noAnswer('ECONNABORTED'), 424, 'SEND_UNCERTAIN'],
      [noAnswer('ECONNRESET'), 424, 'SEND_UNCERTAIN'],
      [msgGateError(500, 'internal'), 424, 'SEND_UNCERTAIN'],
    ];
    for (const [i, [answer, status, code]] of cases.entries()) {
      answers = [answer];
      await assert.rejects(
        () => auth.sendOtp(`98765432${10 + i}`),
        (e: any) => e.getStatus() === status && e.getResponse().code === code,
        `case ${i}`,
      );
    }
    assert.equal(calls.length, cases.length);
  });

  it('send: requests made at the same moment cannot pass the per-number limit', async () => {
    const { auth } = build();
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => auth.sendOtp('9876543210')));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
    assert.equal(calls.length, 5);
  });

  it('send: a failed send gives its slot back, an unconfirmed one keeps it', async () => {
    const { auth } = build();
    answers = Array.from({ length: 6 }, () => msgGateError(422, 'channel_unavailable'));
    for (let i = 0; i < 6; i++) await assert.rejects(() => auth.sendOtp('9876543210'), (e: any) => e.getStatus() === 503);
    answers = Array.from({ length: 5 }, () => msgGateError(500, 'internal'));
    for (let i = 0; i < 5; i++) await assert.rejects(() => auth.sendOtp('9876543210'), (e: any) => e.getStatus() === 424);
    await assert.rejects(() => auth.sendOtp('9876543210'), (e: any) => e.getStatus() === 429);
    assert.equal(calls.length, 11);
  });

  it('send: cooldown -> 429, bad number -> 400', async () => {
    const { auth } = build();
    answers = [msgGateError(429, 'otp_cooldown')];
    await assert.rejects(() => auth.sendOtp('9876543210'), (e: any) => e.getStatus() === 429);
    await assert.rejects(() => auth.sendOtp('12'), (e: any) => e.getStatus() === 400);
    assert.equal(calls.length, 1); // the bad number never reached MsGate
  });

  it('verify ok: logs in as the number MsGate verified, creates the user, sends no e-mail', async () => {
    const { auth, created } = build();
    answers = [{ status: 200, data: { verified: true, to: '+919876543210', otp_id: 'o1' } }];
    const result = await auth.verifyOtp('9876543210', '482913');
    await settle();
    assert.equal(calls[0].url, 'https://msgate.test/v1/otp/verify');
    assert.deepEqual(calls[0].body, { to: '+919876543210', code: '482913' });
    assert.equal(result.token, 'app-jwt-token');
    assert.equal(result.isNewUser, true);
    assert.equal(created[0].phoneNumber, '9876543210');
    assert.equal(emails().length, 0);
  });

  it('verify: wrong code -> 401 with the tries left, nobody is logged in or created', async () => {
    const { auth, created } = build();
    answers = [msgGateError(400, 'otp_incorrect', [{ attempts_left: 4 }])];
    await assert.rejects(
      () => auth.verifyOtp('9876543210', '000000'),
      (e: any) => e.getStatus() === 401 && /4 attempts remaining/.test(e.message),
    );
    assert.equal(created.length, 0);
  });

  it('verify: a 200 without verified:true is NOT a login', async () => {
    const { auth, created } = build();
    answers = [{ status: 200, data: { verified: false } }];
    await assert.rejects(() => auth.verifyOtp('9876543210', '482913'), (e: any) => e.getStatus() === 502);
    assert.equal(created.length, 0);
  });

  it('verify: MsGate down or bad key -> not verified (502), never a login, no retry', async () => {
    const { auth, created } = build();
    const down: any = new Error('boom');
    down.code = 'ECONNREFUSED';
    answers = [down];
    await assert.rejects(() => auth.verifyOtp('9876543210', '482913'), (e: any) => e.getStatus() === 502);
    answers = [msgGateError(401, 'unauthorized')];
    await assert.rejects(() => auth.verifyOtp('9876543210', '482913'), (e: any) => e.getStatus() === 502);
    assert.equal(calls.length, 2);
    assert.equal(created.length, 0);
  });
});

describe('e-mail code login', () => {
  const verified = { status: 200, data: { verified: true, to: 'rani@example.com', otp_id: 'o1' } };

  it('send: asks MsGate for an e-mail code and returns no code', async () => {
    const { auth } = build();
    const out = await auth.sendEmailOtp('  Rani@Example.com ');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://msgate.test/v1/otp/send');
    assert.deepEqual(calls[0].body, { to: 'rani@example.com', app_name: 'Vibloom', channel: 'email' });
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(out))), ['sent', 'message']);
  });

  it('send: mailbox not connected or daily cap -> 503, anything else -> 502, never retried', async () => {
    const { auth } = build();
    for (const [code, status] of [['channel_unavailable', 503], ['quota_exceeded', 429], ['boom', 424]] as const) {
      answers = [msgGateError(422, code)];
      await assert.rejects(() => auth.sendEmailOtp('rani@example.com'), (e: any) => e.getStatus() === status);
    }
    assert.equal(calls.length, 3);
  });

  it('send: the sixth code to one address within 10 minutes is refused with 429', async () => {
    const { auth } = build();
    for (let i = 0; i < 5; i++) await auth.sendEmailOtp('rani@example.com');
    await assert.rejects(() => auth.sendEmailOtp('rani@example.com'), (e: any) => e.getStatus() === 429);
    assert.equal(calls.length, 5);
  });

  it('send: one client address gets 20 requests an hour, across recipients', async () => {
    const { auth } = build();
    for (let i = 0; i < 20; i++) await auth.sendEmailOtp(`user${i}@example.com`, '203.0.113.7');
    await assert.rejects(() => auth.sendEmailOtp('other@example.com', '203.0.113.7'), (e: any) => e.getStatus() === 429);
    assert.equal(calls.length, 20);
  });

  it('verify ok: opens the existing account of that address and sends the "signed in" e-mail', async () => {
    const { auth, created } = build({ existing: existingUser });
    answers = [verified];
    const result = await auth.verifyEmailOtp('Rani@Example.com', '482913');
    await settle();
    assert.deepEqual(calls[0].body, { to: 'rani@example.com', code: '482913', channel: 'email' });
    assert.equal(result.token, 'app-jwt-token');
    assert.equal(result.isNewUser, false);
    assert.equal(created.length, 0);
    assert.equal(emails().length, 1);
    assert.match(emails()[0].body.body, /with an e-mail code/);
  });

  it('verify ok: a new address creates the account and sends the welcome; a failed e-mail changes nothing', async () => {
    const { auth, created } = build();
    answers = [verified, msgGateError(422, 'channel_unavailable')];
    const result = await auth.verifyEmailOtp('rani@example.com', '482913');
    await settle();
    assert.equal(result.isNewUser, true);
    assert.equal(created[0].email, 'rani@example.com');
    assert.match(emails()[0].body.subject, /Welcome/);
  });

  it('verify: wrong code -> 401, MsGate down -> 502; nobody is logged in, created or e-mailed', async () => {
    const { auth, created } = build();
    answers = [msgGateError(400, 'otp_incorrect', [{ attempts_left: 4 }])];
    await assert.rejects(() => auth.verifyEmailOtp('rani@example.com', '000000'), (e: any) => e.getStatus() === 401);
    answers = [msgGateError(500, 'internal')];
    await assert.rejects(() => auth.verifyEmailOtp('rani@example.com', '482913'), (e: any) => e.getStatus() === 502);
    await settle();
    assert.equal(created.length, 0);
    assert.equal(emails().length, 0);
  });
});
