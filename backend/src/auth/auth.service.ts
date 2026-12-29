import { BadRequestException, Injectable, HttpException, HttpStatus, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { UserDoc } from '../users/user.model';
import { MsGateService, SEND_UNCERTAIN, toE164, toStoredPhone } from '../msgate/msgate.service';
import * as admin from 'firebase-admin';
import * as path from 'path';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';

// Initialize Firebase Admin
if (!admin.apps.length) {
  try {
    let serviceAccount: any;

    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } else {
      try {
        const serviceAccountPath = path.resolve(__dirname, '..', '..', 'src', 'config', 'firebase-service-account.json');
        serviceAccount = require(serviceAccountPath);
      } catch (e) {
        // Fallback: Embed JSON directly if file/env var missing (useful for first-time Render deploy)
        serviceAccount = {
          "type": "service_account",
          "project_id": "vibeme-bce95",
          "private_key_id": "c5a555c5135eda60c313fe87fe1b9c890e3f4271",
          "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQCky6OG2ZmutH6x\ns3IBJ1swP5RvCu6U0ubY9CPPOiuI5z/MJZQySYG7LVJQx2JuxKMW100TsPssyGfK\nCojwNNN6gr6DuuwVtDYl0C35dGSVPKIswq01B+V5/885Ip8k+bPJmUZUjR3jLR09\nTz43EGjcWDv3ME7ThjXbDEFhd6LeTX99vVH+K/bF6ryhcnzvBzLb0wEakeRckMHm\n8/WTc42lMDr2r/BheCj6gzTW55ldL+CNuoiiISmsr/gBxNVX0inFVs9ooKNJgMyd\nijC5Vennssj2sAZpt9Gkq/ea9KJPiGz0lBdvVvgIRu14cifErtkZGJUeR4j8/qN4\nnhn5hwQ5AgMBAAECggEAESNzi4n0W3C+j10N8XRGHcey+HRu2Q/w/aWwVrQiRG/m\nWOUcmzk9UnnVany97i6plm3IQJDCoobqEl9TnAWma8KOrTUCqgQusHKM4XlbH5Ep\nfZW2fUInua8ivjqtSeNlMQVthMwTTGXL+W0VF5VvjmDnxZ6iyAlYbwJAh3IxgERs\nwDu90hyj1BRmp7eEZWxJ7c2tX9Hf/vAFUIh63sMI+f+e0RwjYDVAvqTsDktVkvoN\nwptLvIkxfonUWxHZFiHZ+K+enfkWC99D0rZ9oCKDyXAuZVhOYT011oyVCNp6KJCg\nlSpb+OY1/DDCVUZGzGyJzzf4P3MxtAQsrO0upB8d7QKBgQDZVm+s7VpYyF2SM4BB\nYPGP/1CVewWLXAg8lBndN1x9FwCjzQZvdcOzf+g1n6JHh2cP+ZvN8fsHvvxJ7pUI\nJVSl3LHkgOuxaN7CD4qNTgRVbTMl7y+IqVDorjPOx6vz+x0LTetmf3LHBbLsQyUy\nhvmeGaa4JfKk3nd3q/QjohgN7QKBgQDCHG4RBNHh3ztZ4dc5AzfP36av9sDaqp0w\nKd9KnYrE1UPB/cjF282DY7ADf78+nIdZGnhkGYRXZ8TxW7K65ZahMd+fOjzHsveO\n45YQJqAclEQXchvLK6knVx1KBX3sAt2nA3Gh4AslRFFfTeX5lMJu9kA4Kzyv8L80\nGLDaHPYl/QKBgDo8oBYNT81Ee1ZGuJJMQM5eEqDLYzPxiD97S+bsA7t9I23A7X2G\nZ9c8aeOcj+Zs0OAF+YrY0XRE5+ODq6mQHzuGhKB/LyjNugr0ESNGCYE+jpsWmX0c\nKZL/wuAgvuHUova5fV9svTu5OjV21IvSgSatJvBnMrqc5hRKHlRCBgINAoGAH9G3\nPTT0DrmgKgi6Vg8v+/Rmh5vEW1Pydm22u619jOyEse0fF0gDtVEHDlvHhsTz7uhG\n6enA5u8Mup/UeYyfF4dsZ9aNFhNBP3wRIk6immy3iLxcz/41OUyvcW3bCXAi03je\nDLIEQbSkPiIv26zF/piBSHPV++VUAn81pltvAiUCgYB8R3Q4VclKMtGB3RMrepHG\nXB/InukXSyZuxM+tKzrdu0iyGFJoIUFu5MUdGu8liZcKInLvjaMKCwte/rnaJl0W\nYgRZq6F+7mjzTKSSarbm8wsXpEFW5+p58RUJJDUcGcbHd6NJeP9P7uXTkxf57W5f\n6vyTDIhnzpbP6DQVzfL7kA==\n-----END PRIVATE KEY-----\n",
          "client_email": "firebase-adminsdk-fbsvc@vibeme-bce95.iam.gserviceaccount.com"
        };
      }
    }

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    console.log('✅ Firebase Admin initialized successfully');
  } catch (error) {
    console.error('Failed to load Firebase service account key:', error.message);
  }
}

const BCRYPT_ROUNDS = 10;
/** Compared against when there is no account, so "no such account" takes as long as "wrong password". */
const NO_ACCOUNT_HASH = bcrypt.hashSync('no-account', BCRYPT_ROUNDS);
/** Its own secret: a password token must never work as a login token, or the other way round. */
const passwordTokenSecret = () => `${process.env.JWT_SECRET || 'rentme-secret-key-2026'}:set-password`;
/** Changes when the password changes, so a password token works only once. */
const fingerprint = (hash: string | null) => createHash('sha256').update(hash || '').digest('hex').slice(0, 16);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // Codes actually sent per phone number or e-mail address (timestamps only, never a code): max 5 per 10 minutes. MsGate
  // enforces its own cooldown and per-person limits on top of this.
  private otpSendLog = new Map<string, number[]>();
  // Requests for a code per client address (SMS and e-mail together): max 20 per hour.
  private otpIpLog = new Map<string, number[]>();
  // Wrong passwords per account (max 5) and per client address (max 30) in 15 minutes.
  private failedLogins = new Map<string, number[]>();

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private msgate: MsGateService,
  ) {}

  /**
   * Last step of every login method: bring back paused/deleted accounts, refuse suspended ones, record the
   * activity and issue the app's own JWT.
   */
  private async completeLogin(user: UserDoc, isNewUser: boolean): Promise<{ token: string; user: any; isNewUser: boolean }> {
    if (user.accountStatus === 'deleted' || user.accountStatus === 'paused') {
      const wasDeleted = user.accountStatus === 'deleted';
      user = await this.usersService.update(user._id.toString(), {
        accountStatus: 'active',
        deletedAt: null,
        pausedAt: null,
      } as any);
      if (wasDeleted) {
        isNewUser = true;
      }
    }

    if (user.isBlocked) {
      throw new UnauthorizedException('Your account has been suspended. Contact support.');
    }

    const userId = user._id.toString();
    const payload = {
      userId,
      phoneNumber: user.phoneNumber,
      isAdmin: user.isAdmin,
      isVerified: user.isVerified,
    };

    // Recording "last active" is bookkeeping: it must not make the person wait for a database round trip.
    this.usersService
      .updateLastActive(userId)
      .catch((e) => this.logger.warn(`Could not record last activity for ${userId}: ${e?.message || e}`));

    // The token and the photo gallery do not depend on each other, so they are prepared at the same time.
    const [token, fullUser] = await Promise.all([this.jwtService.signAsync(payload), this.usersService.withPhotos(user)]);

    return { token, user: fullUser, isNewUser };
  }

  // ───── Password sign-in ─────

  /** The answer is the same for an unknown account, an account without a password and a wrong password. */
  async passwordLogin(identifier: string, password: string, clientIp?: string) {
    const raw = identifier.trim();
    const isEmail = raw.includes('@');
    const id = isEmail ? raw.toLowerCase() : toStoredPhone(toE164(raw));
    const limits: Array<[string, number]> = [[`id:${id}`, 5]];
    if (clientIp) limits.push([`ip:${clientIp}`, 30]);

    const now = Date.now();
    const recent = (key: string) => (this.failedLogins.get(key) || []).filter((t) => t > now - 900_000);
    if (limits.some(([key, max]) => recent(key).length >= max)) {
      this.tooMany('Too many wrong attempts. Try again in 15 minutes, or tap "Forgot password?".');
    }
    // Counted before the slow check, so many guesses sent at once cannot all get through.
    for (const [key] of limits) this.failedLogins.set(key, [...recent(key), now]);

    const user = isEmail ? await this.usersService.findByEmail(id) : await this.usersService.findByPhone(id);
    const hash = user ? await this.usersService.getPasswordHash(user._id.toString()) : null;
    const matches = await bcrypt.compare(password, hash || NO_ACCOUNT_HASH);
    if (!user || !hash || !matches) {
      throw new UnauthorizedException(
        `Wrong ${isEmail ? 'e-mail' : 'phone number'} or password. No password yet? Tap "Forgot password?".`,
      );
    }

    this.failedLogins.delete(`id:${id}`);
    if (clientIp) this.failedLogins.set(`ip:${clientIp}`, recent(`ip:${clientIp}`).slice(0, -1));
    return this.completeLogin(user, false);
  }

  /** A login that a code has just proved: also says whether there is a password, and allows setting one. */
  private async withPasswordToken<T extends { user: any }>(result: T) {
    const userId = String(result.user._id);
    const hash = await this.usersService.getPasswordHash(userId);
    const passwordToken = await this.jwtService.signAsync(
      { userId, ph: fingerprint(hash) },
      { secret: passwordTokenSecret(), expiresIn: '15m' },
    );
    return { ...result, hasPassword: !!hash, passwordToken };
  }

  async setPassword(passwordToken: string, password: string, confirmPassword: string): Promise<{ saved: true }> {
    if (password !== confirmPassword) throw new BadRequestException('The two passwords do not match.');
    // bcrypt only reads the first 72 bytes.
    if (password.length < 8 || Buffer.byteLength(password) > 72) {
      throw new BadRequestException('Use a password of 8 to 72 characters.');
    }
    const expired = 'This step has expired. Please ask for a new code.';
    let payload: { userId: string; ph: string };
    try {
      payload = await this.jwtService.verifyAsync(passwordToken, { secret: passwordTokenSecret() });
    } catch {
      throw new UnauthorizedException(expired);
    }
    const current = await this.usersService.getPasswordHash(payload.userId);
    if (payload.ph !== fingerprint(current)) throw new UnauthorizedException(expired);
    await this.usersService.setPasswordHash(payload.userId, await bcrypt.hash(password, BCRYPT_ROUNDS));
    const user = await this.usersService.findById(payload.userId);
    this.failedLogins.delete(`id:${user.email}`);
    this.failedLogins.delete(`id:${user.phoneNumber}`);
    return { saved: true };
  }

  // ───── Google sign-in ─────

  /**
   * Sign in / sign up with Google. The app signs in with Google through Firebase Authentication and sends us the
   * Firebase ID token; we verify it with the Admin SDK. Only tokens that really came from Google sign-in with a
   * verified e-mail address are accepted (a phone-auth token, or an e-mail/password account that never proved it owns
   * the address, is refused), because the e-mail address is what identifies the account.
   */
  async verifyGoogleLogin(idToken: string): Promise<{ token: string; user: any; isNewUser: boolean }> {
    let decoded: admin.auth.DecodedIdToken;
    try {
      decoded = await admin.auth().verifyIdToken(idToken);
    } catch (error) {
      this.logger.warn(`Google sign-in rejected: ${error?.code || error?.message}`);
      throw new UnauthorizedException('Google sign-in failed. Please try again.');
    }

    if (decoded.firebase?.sign_in_provider !== 'google.com') {
      throw new UnauthorizedException('Please sign in with Google.');
    }
    const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    if (!email || decoded.email_verified !== true) {
      throw new UnauthorizedException('Your Google account does not have a verified e-mail address.');
    }

    let user = await this.usersService.findByEmail(email);
    let isNewUser = false;
    if (!user) {
      // Pre-fill the name from the Google profile; the user reviews it while setting up the profile.
      const googleName = typeof decoded.name === 'string' ? decoded.name.trim().slice(0, 50) : '';
      user = await this.usersService.create({ email, name: googleName.length >= 2 ? googleName : 'New User' });
      isNewUser = true;
    }
    const result = await this.completeLogin(user, isNewUser);

    // One e-mail per successful Google login, sent only after the login really succeeded (completeLogin did not throw,
    // so a suspended account gets none): the welcome when the account was just created, otherwise "you have signed in".
    // A deleted account that is brought back is a login, not a sign-up (`isNewUser` in the result is also true then, so
    // the local flag is used here). Phone logins have no e-mail address, so they get none.
    this.sendLoginMail(user, email, isNewUser, 'google');
    return result;
  }

  /** In the background: a MsGate problem must never break or slow down the login. */
  private sendLoginMail(user: UserDoc, email: string, isNewUser: boolean, method: 'google' | 'email'): void {
    const mailUser = { id: user._id.toString(), email, name: user.name !== 'New User' ? user.name : undefined };
    if (isNewUser) this.msgate.welcome(mailUser);
    else this.msgate.loginNotice(mailUser, method);
  }

  // ───── E-mail code sign-in ─────

  /** Step 1: MsGate makes a code and e-mails it. The answer is the same whether or not the address has an account. */
  async sendEmailOtp(rawEmail: string, clientIp?: string) {
    const email = rawEmail.trim().toLowerCase();
    const timers = await this.withOtpSlot(email, clientIp, () => this.msgate.sendOtp(email, clientIp, 'email'));
    return { sent: true, message: 'Code sent. Check your e-mail.', ...timers };
  }

  /** Step 2: MsGate checks the code. The same address as a Google sign-in opens the same account. */
  async verifyEmailOtp(rawEmail: string, otp: string) {
    const verified = await this.msgate.verifyOtp(rawEmail.trim().toLowerCase(), otp, 'email');
    const email = verified.trim().toLowerCase();

    let user = await this.usersService.findByEmail(email);
    let isNewUser = false;
    if (!user) {
      user = await this.usersService.create({ email, name: 'New User' });
      isNewUser = true;
    }
    const result = await this.completeLogin(user, isNewUser);
    this.sendLoginMail(user, email, isNewUser, 'email');
    return this.withPasswordToken(result);
  }

  // ───── Phone sign-in ─────

  async verifyFirebaseOtp(idToken: string) {
    try {
      const decodedToken = await admin.auth().verifyIdToken(idToken);
      let phoneNumber = decodedToken.phone_number;

      if (!phoneNumber) {
        throw new UnauthorizedException('Firebase token does not contain a phone number.');
      }

      // Strip +91 since local user database stores it without country code
      if (phoneNumber.startsWith('+91')) {
        phoneNumber = phoneNumber.slice(3);
      }

      // Find or create user
      let user = await this.usersService.findByPhone(phoneNumber);
      let isNewUser = false;

      if (!user) {
        user = await this.usersService.create({ phoneNumber, name: 'New User' });
        isNewUser = true;
      }
      return await this.withPasswordToken(await this.completeLogin(user, isNewUser));
    } catch (error) {
      console.error('Firebase Verify Error:', error.message);
      throw new UnauthorizedException('Invalid Firebase Token: ' + error.message);
    }
  }

  /**
   * Phone sign-in, step 1: MsGate makes a code and texts it. This server never sees or stores the code.
   * `clientIp` lets MsGate rate-limit per person as well as per phone number.
   */
  async sendOtp(phoneNumber: string, clientIp?: string) {
    const phone = toE164(phoneNumber);
    const timers = await this.withOtpSlot(phone, clientIp, () => this.msgate.sendOtp(phone, clientIp));
    return { sent: true, message: 'OTP sent successfully via SMS', ...timers };
  }

  /** Phone sign-in, step 2: MsGate checks the code. We log the person in as the number MsGate verified. */
  async verifyOtp(phoneNumber: string, otp: string) {
    const verifiedPhone = await this.msgate.verifyOtp(toE164(phoneNumber), otp);
    const storedPhone = toStoredPhone(verifiedPhone);

    // Find or create user
    let user = await this.usersService.findByPhone(storedPhone);
    let isNewUser = false;

    if (!user) {
      user = await this.usersService.create({ phoneNumber: storedPhone, name: 'New User' });
      isNewUser = true;
    }
    return this.withPasswordToken(await this.completeLogin(user, isNewUser));
  }

  /**
   * Check the limits and take a slot BEFORE calling MsGate, so requests sent at the same moment cannot all get through.
   * The slot is given back when the send failed, so a MsGate outage does not lock people out; it is kept when the code
   * may be on its way.
   */
  private async withOtpSlot<T>(recipient: string, clientIp: string | undefined, send: () => Promise<T>): Promise<T> {
    const now = Date.now();
    if (clientIp) {
      const asked = (this.otpIpLog.get(clientIp) || []).filter((t) => t > now - 3_600_000);
      if (asked.length >= 20) this.tooMany('Too many code requests. Try again in an hour.');
      this.otpIpLog.set(clientIp, [...asked, now]);
    }
    const sends = (this.otpSendLog.get(recipient) || []).filter((t) => t > now - 600_000);
    if (sends.length >= 5) this.tooMany('Too many OTP requests. Try again in 10 minutes.');
    this.otpSendLog.set(recipient, [...sends, now]);

    try {
      return await send();
    } catch (err) {
      if ((err as any)?.getResponse?.()?.code !== SEND_UNCERTAIN) {
        const held = this.otpSendLog.get(recipient) || [];
        const i = held.indexOf(now);
        if (i >= 0) held.splice(i, 1);
      }
      throw err;
    }
  }

  private tooMany(message: string): never {
    throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
