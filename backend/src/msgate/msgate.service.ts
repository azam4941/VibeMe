import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import axios from 'axios';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { randomUUID } from 'crypto';
import { isIP } from 'net';

/**
 * The one MsGate module: our e-mail / SMS gateway (MSGATE_URL + MSGATE_KEY, server-side only).
 *
 *   POST /v1/messages     sendEmail / sendSms      202 = accepted and queued, NOT yet delivered
 *   POST /v1/otp/send     sendOtp                  MsGate makes the code and texts or e-mails it: this app never sees one
 *   POST /v1/otp/verify   verifyOtp                verified only on HTTP 200 with `verified === true`
 *
 * MSGATE_KEY is a password: it is only ever put in the Authorization header. Errors are rebuilt from MsGate's answer
 * (code, message, request id) and never carry the axios request object, so logging one cannot leak the key.
 */

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;
const MAX_RETRY_AFTER_SECONDS = 30;

/** Any answer from MsGate other than success, or no answer at all (`status` 0, code "network_error" / "timeout"). */
export class MsGateError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message = '',
    readonly requestId?: string,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(`${status} ${code}${message ? `: ${message}` : ''}`);
    this.name = 'MsGateError';
  }
}

interface Reply {
  status: number;
  data: any;
}

/** The number as MsGate wants it: E.164 ("+919876543210"). A number typed without a country code is taken as Indian. */
export function toE164(raw: string): string {
  const compact = String(raw ?? '').replace(/[\s\-().]/g, '');
  let e164: string;
  if (compact.startsWith('+')) e164 = compact;
  else if (compact.startsWith('00')) e164 = `+${compact.slice(2)}`;
  else if (/^91\d{10}$/.test(compact)) e164 = `+${compact}`;
  else if (/^0\d{10}$/.test(compact)) e164 = `+91${compact.slice(1)}`;
  else e164 = `+91${compact}`;
  if (!/^\+[1-9]\d{7,14}$/.test(e164) || !parsePhoneNumberFromString(e164)?.isValid()) {
    throw new BadRequestException('Enter your phone number with the country code, e.g. +919876543210.');
  }
  return e164;
}

export type OtpChannel = 'sms' | 'email';

/** MsGate's own timers for the code it just sent, in seconds. Missing if MsGate did not say. */
export interface OtpTimers {
  expiresIn?: number;
  resendAfter?: number;
}

/**
 * What the app is told (`code` in the error answer) when a code could not be sent:
 * SMS_FALLBACK   nothing was sent and it is not a limit, so the app may use Firebase phone sign-in instead.
 * SEND_UNCERTAIN the code may or may not be on its way, so nothing else may be sent: the app asks for the code.
 */
export const SMS_FALLBACK = 'SMS_FALLBACK';
export const SEND_UNCERTAIN = 'SEND_UNCERTAIN';

const errorBody = (status: number, message: string, code?: string) =>
  new HttpException({ statusCode: status, message, ...(code ? { code } : {}) }, status);
const seconds = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.ceil(v) : undefined);

/** How a phone number is stored on a user: Indian numbers without "+91" (as the Firebase sign-in has always done). */
export function toStoredPhone(e164: string): string {
  return e164.startsWith('+91') ? e164.slice(3) : e164;
}

const E164 = /^\+[1-9]\d{7,14}$/;
const appName = () => process.env.APP_NAME || 'Vibloom';
/** MsGate accepts 1-255 printable ASCII characters without spaces as an Idempotency-Key. */
const idempotencyHeader = (raw: string) => raw.replace(/[^\x21-\x7e]/g, '_').slice(0, 255);
const oneLine = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

@Injectable()
export class MsGateService {
  private readonly logger = new Logger(MsGateService.name);

  /** False until MSGATE_URL and MSGATE_KEY are set: phone login then answers 503 and Google sign-in keeps working. */
  get configured(): boolean {
    return !!process.env.MSGATE_URL && !!process.env.MSGATE_KEY;
  }

  // ───── e-mail and SMS ─────

  /** Queue one plain-text e-mail. `subject` is required. Resolves to MsGate's answer (the queued message). */
  sendEmail(msg: { to: string; subject: string; body: string; idempotencyKey?: string }): Promise<any> {
    const subject = String(msg.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!msg.to || !subject || !msg.body) throw new Error('sendEmail needs to, subject and body');
    return this.sendMessage({ channel: 'email', to: msg.to, subject, body: msg.body }, msg.idempotencyKey);
  }

  /** Queue one SMS. `to` must be E.164 (+91...). Fails with `channel_unavailable` while no phone is connected to MsGate. */
  sendSms(msg: { to: string; body: string; idempotencyKey?: string }): Promise<any> {
    if (!E164.test(String(msg.to ?? ''))) throw new Error('sendSms needs `to` in E.164 format, e.g. +919876543210');
    if (!msg.body) throw new Error('sendSms needs a body');
    return this.sendMessage({ channel: 'sms', to: msg.to, body: msg.body }, msg.idempotencyKey);
  }

  private async sendMessage(message: Record<string, string>, idempotencyKey?: string): Promise<any> {
    // One key for the whole send: every retry below reuses it, so MsGate can never queue the message twice.
    const key = idempotencyHeader(idempotencyKey || randomUUID());
    for (let attempt = 1; ; attempt++) {
      try {
        return (await this.post('/v1/messages', message, key)).data;
      } catch (err) {
        if (!(err instanceof MsGateError) || !this.retryable(err) || attempt >= MAX_ATTEMPTS) throw err;
        const waitSeconds =
          err.retryAfterSeconds && err.retryAfterSeconds > 0
            ? Math.min(err.retryAfterSeconds, MAX_RETRY_AFTER_SECONDS)
            : 0.5 * 2 ** (attempt - 1);
        await this.sleep(waitSeconds * 1000);
      }
    }
  }

  /** Network errors and timeouts, 5xx, and 429 "rate_limited". Every other 4xx is final (a 429 quota_exceeded too). */
  private retryable(err: MsGateError): boolean {
    return err.status === 0 || err.status >= 500 || (err.status === 429 && err.code === 'rate_limited');
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * The welcome e-mail, once, when an account is CREATED (never at login). Fire and forget: it must not slow down or
   * break sign-up, so a failure is only logged. Nothing is sent without an e-mail address or while MsGate is not set up.
   * The Idempotency-Key is per user, so two racing sign-ups of the same person still queue only one e-mail.
   */
  welcome(user: { id: string; email?: string; name?: string }): void {
    if (!this.configured || !user.email) return;
    const app = oneLine(appName(), 40);
    const name = oneLine(user.name, 60);
    this.sendEmail({
      to: user.email,
      subject: `Welcome to ${app}!`,
      body:
        `Hi${name ? ` ${name}` : ''},\n\n` +
        `Congratulations! You are signed up to ${app}. We are happy to have you.\n\n` +
        `If this was not you, please contact us.\n\n` +
        `- The ${app} team\n`,
      idempotencyKey: `welcome-${user.id}`,
    }).catch((err) => this.logFailure('welcome e-mail', err));
  }

  /**
   * "You have just signed in" e-mail, one per successful Google or e-mail-code login of an EXISTING account (a new account gets the
   * welcome above instead, so nobody gets two). Same rules as `welcome`: fire and forget, a failure is only logged
   * (MsGate's error code and request id), nothing is sent without an address or while MsGate is not set up.
   * Plain text, with the time of the login and no token or link. No Idempotency-Key of our own: each login is a new
   * e-mail, and MsGate's retry inside sendEmail reuses the key it makes up, so one login still queues one e-mail.
   */
  loginNotice(user: { id: string; email?: string; name?: string }, method: 'google' | 'email' = 'google'): void {
    if (!this.configured || !user.email) return;
    const app = oneLine(appName(), 40);
    const name = oneLine(user.name, 60);
    this.sendEmail({
      to: user.email,
      subject: `You signed in to ${app}`,
      body:
        `Hi${name ? ` ${name}` : ''},\n\n` +
        `You have just signed in to ${app} with ${method === 'google' ? 'Google' : 'an e-mail code'}, on ${new Date().toUTCString()}.\n\n` +
        `If this was not you, please secure your ${method === 'google' ? 'Google' : 'e-mail'} account and contact us.\n\n` +
        `- The ${app} team\n`,
    }).catch((err) => this.logFailure('login e-mail', err));
  }

  // ───── one-time codes (SMS or e-mail) ─────

  /**
   * Behind a proxy (Render) the app sees the proxy's address, not the person's, and MsGate would then count everyone
   * as one person. So the address is only passed on when TRUST_PROXY_HOPS is set (a number > 0, the same rule main.ts
   * uses to trust the proxy, which makes req.ip the real client address). Without it - the default, and local runs -
   * none is sent. NODE_ENV is deliberately not relied on: it is not set on the Render service.
   */
  private usableClientIp(ip?: string): string | undefined {
    const hops = Number(process.env.TRUST_PROXY_HOPS);
    if (!Number.isInteger(hops) || hops <= 0) return undefined;
    const clean = String(ip ?? '').replace(/^::ffff:/, '');
    return isIP(clean) ? clean : undefined;
  }

  /**
   * Send a login code to `to` (an E.164 number, or an e-mail address with `channel` "email"). One attempt only, no
   * retry: /v1/otp/send takes no Idempotency-Key, so a retried send could reach the person twice. Only MsGate's timers
   * are returned: the code never passes through this server.
   */
  async sendOtp(to: string, clientIp?: string, channel: OtpChannel = 'sms'): Promise<OtpTimers> {
    this.assertOtpAvailable(channel);
    const request: Record<string, string> = { to, app_name: appName() };
    if (channel === 'email') request.channel = channel; // "sms" is MsGate's default
    const ip = this.usableClientIp(clientIp);
    if (ip) request.client_ip = ip;
    try {
      const { data } = await this.post('/v1/otp/send', request);
      return { expiresIn: seconds(data.expires_in), resendAfter: seconds(data.resend_after) };
    } catch (err) {
      throw this.sendFailure(err, channel);
    }
  }

  /**
   * Ask MsGate whether `code` is right for `to`. Verified ONLY on HTTP 200 with `verified === true`; returns the
   * number or address MsGate verified: log the person in as THAT. A wrong, expired or used-up code throws 401; anything
   * else (MsGate or the network down, a bad key, an odd answer) throws 502 - never "verified". One attempt, no retry:
   * a successful check uses the code up, so repeating it would wrongly report the right code as spent.
   */
  async verifyOtp(to: string, code: string, channel: OtpChannel = 'sms'): Promise<string> {
    this.assertOtpAvailable(channel);
    const request: Record<string, string> = { to, code: String(code ?? '').trim() };
    if (channel === 'email') request.channel = channel;
    let reply: Reply;
    try {
      reply = await this.post('/v1/otp/verify', request);
    } catch (err) {
      if (err instanceof MsGateError && err.status === 400 && err.code.startsWith('otp_')) {
        const left = (err.details as any)?.[0]?.attempts_left;
        throw new UnauthorizedException(this.wrongCodeMessage(err.code.slice('otp_'.length), left, channel));
      }
      this.logFailure('otp verify', err);
      throw new BadGatewayException('Could not check the code. Please try again.');
    }
    if (reply.status !== 200 || reply.data?.verified !== true) {
      this.logger.error(`MsGate answered ${reply.status} to a code check without a clear "verified: true"`);
      throw new BadGatewayException('Could not check the code. Please try again.');
    }
    return typeof reply.data.to === 'string' && reply.data.to ? reply.data.to : to;
  }

  private assertOtpAvailable(channel: OtpChannel): void {
    if (this.configured) return;
    const what = channel === 'sms' ? 'Phone' : 'E-mail';
    const message = `${what} code login is not available right now. Please sign in with Google.`;
    if (channel === 'email') throw new ServiceUnavailableException(message);
    throw errorBody(HttpStatus.SERVICE_UNAVAILABLE, message, SMS_FALLBACK);
  }

  private wrongCodeMessage(reason: string, attemptsLeft: unknown, channel: OtpChannel): string {
    switch (reason) {
      case 'incorrect':
        return typeof attemptsLeft === 'number' ? `Invalid OTP. ${attemptsLeft} attempts remaining.` : 'Invalid OTP.';
      case 'too_many_attempts':
        return 'Too many wrong attempts. Request a new OTP.';
      case 'expired':
        return 'OTP expired. Request a new one.';
      case 'not_found':
        return `No OTP requested for this ${channel === 'sms' ? 'number' : 'e-mail address'}. Send OTP first.`;
      default:
        return 'That code did not work.';
    }
  }

  /**
   * Only answers that prove nothing was sent, and are not a limit, allow the fallback (503). Limits are 429. Everything
   * else is 424, not 5xx: app versions already installed fall back to Firebase on any 5xx.
   */
  private sendFailure(err: unknown, channel: OtpChannel): HttpException {
    this.logFailure(`otp send (${channel})`, err);
    const sms = channel === 'sms';
    const unavailable = () =>
      errorBody(
        HttpStatus.SERVICE_UNAVAILABLE,
        `${sms ? 'SMS' : 'E-mail'} is temporarily unavailable. Please try again later, or sign in with Google.`,
        sms ? SMS_FALLBACK : undefined,
      );
    const { status, code } = err instanceof MsGateError ? err : { status: -1, code: '' };
    switch (code) {
      case 'otp_cooldown':
      case 'otp_rate_limited':
      case 'rate_limited':
        return new HttpException('Please wait a moment, then try again.', HttpStatus.TOO_MANY_REQUESTS);
      case 'quota_exceeded':
        return new HttpException(
          'We cannot send more codes right now. Please try again later, or sign in with Google.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case 'validation_error':
        return new BadRequestException(
          sms ? 'Enter your phone number with the country code, e.g. +919876543210.' : 'Enter a valid e-mail address.',
        );
      case 'recipient_suppressed':
        return new BadRequestException(
          sms ? 'This number has opted out of text messages.' : 'This address has opted out of our e-mails.',
        );
      case 'channel_unavailable':
      case 'unreachable':
        return unavailable();
    }
    // A refused key, or a proxy saying MsGate is not there.
    if ([401, 403, 502, 503].includes(status)) return unavailable();
    // No answer in time, a broken connection, a server error: MsGate may already have queued the code.
    if (status === 0 || status >= 500 || (status >= 200 && status < 300)) {
      return errorBody(
        424,
        `We could not confirm that the code was sent. If it arrives, enter it here.`,
        SEND_UNCERTAIN,
      );
    }
    return errorBody(424, 'Could not send the code. Try again later.');
  }

  // ───── the HTTP call ─────

  /**
   * POST JSON to MsGate once. Resolves for 2xx with a JSON body; throws MsGateError for everything else. Redirects are
   * not followed (the Authorization header must only ever go to MSGATE_URL).
   */
  private async post(path: string, body: unknown, idempotencyKey?: string): Promise<Reply> {
    const base = (process.env.MSGATE_URL ?? '').replace(/\/+$/, '');
    const key = process.env.MSGATE_KEY;
    if (!base || !key) throw new Error('MsGate is not set up: set MSGATE_URL and MSGATE_KEY');

    let res: { status: number; data: any; headers: Record<string, any> };
    try {
      res = await axios.post(`${base}${path}`, body, {
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        timeout: REQUEST_TIMEOUT_MS,
        maxRedirects: 0,
        validateStatus: () => true, // every HTTP answer is handled below; only "no answer" throws here
      });
    } catch (e: any) {
      // Only the error's code is kept: the axios error object carries the request headers, i.e. the key.
      const timedOut = e?.code === 'ECONNABORTED' || e?.code === 'ETIMEDOUT';
      // These mean no connection was ever made, so MsGate cannot have received the request.
      const neverConnected = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(e?.code);
      const code = timedOut ? 'timeout' : neverConnected ? 'unreachable' : 'network_error';
      throw new MsGateError(0, code, `no answer (${e?.code ?? 'unknown'})`);
    }

    const data = res.data;
    if (res.status >= 200 && res.status < 300) {
      if (!data || typeof data !== 'object') {
        throw new MsGateError(res.status, 'unexpected_response', 'not a JSON answer: is MSGATE_URL pointing at MsGate?');
      }
      return { status: res.status, data };
    }
    const e = data && typeof data === 'object' ? (data as any).error : undefined; // a proxy error page is not JSON
    const retryAfter = Number(res.headers?.['retry-after']);
    throw new MsGateError(
      res.status,
      typeof e?.code === 'string' ? e.code : 'error',
      typeof e?.message === 'string' ? e.message : '',
      typeof e?.request_id === 'string' ? e.request_id : undefined,
      e?.details,
      Number.isFinite(retryAfter) ? retryAfter : undefined,
    );
  }

  /** Log what went wrong (MsGate's error code and request id, never the key, a phone number, an address or a code). */
  private logFailure(what: string, err: unknown): void {
    if (err instanceof MsGateError) {
      this.logger.warn(`MsGate ${what} failed: ${err.status} ${err.code}${err.requestId ? ` (request ${err.requestId})` : ''}`);
    } else {
      this.logger.warn(`MsGate ${what} failed: ${(err as Error)?.message ?? 'unknown error'}`);
    }
  }
}
