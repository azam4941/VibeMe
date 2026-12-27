/** Password sign-in, with in-memory users and a real JwtService. No network. Run from backend/:  npm test */
import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

function build() {
  const user: any = { _id: 'user-1', email: 'rani@example.com', phoneNumber: '9876543210', name: 'Rani' };
  const hashes = new Map<string, string>();
  const users: any = {
    findByEmail: async (e: string) => (e === user.email ? user : null),
    findByPhone: async (p: string) => (p === user.phoneNumber ? user : null),
    findById: async () => user,
    updateLastActive: async () => undefined,
    withPhotos: async (u: any) => u,
    getPasswordHash: async (id: string) => hashes.get(id) || null,
    setPasswordHash: async (id: string, h: string) => void hashes.set(id, h),
  };
  const jwt = new JwtService({ secret: 'test-secret' });
  const auth = new AuthService(users, jwt, {} as any);
  const token = async () => (await (auth as any).withPasswordToken({ user })).passwordToken as string;
  return { auth, jwt, hashes, token };
}
const status = (code: number) => (e: any) => e.getStatus() === code;

describe('password sign-in', () => {
  it('set, then sign in with the phone number (any format) or the e-mail address', async () => {
    const { auth, hashes, token } = build();
    await auth.setPassword(await token(), 'secret-123', 'secret-123');
    assert.ok(!hashes.get('user-1')!.includes('secret-123'), 'only a hash is stored');
    for (const id of ['9876543210', '+91 98765 43210', ' Rani@Example.com ']) {
      const result = await auth.passwordLogin(id, 'secret-123');
      assert.ok(result.token);
      assert.equal(result.isNewUser, false);
    }
  });

  it('refuses passwords that differ or are too short', async () => {
    const { auth, hashes, token } = build();
    await assert.rejects(async () => auth.setPassword(await token(), 'secret-123', 'secret-124'), status(400));
    await assert.rejects(async () => auth.setPassword(await token(), 'short', 'short'), status(400));
    assert.equal(hashes.size, 0);
  });

  it('a password token works once, and is not a login token (nor the other way round)', async () => {
    const { auth, jwt, token } = build();
    const t = await token();
    await assert.rejects(() => jwt.verifyAsync(t));
    await auth.setPassword(t, 'secret-123', 'secret-123');
    await assert.rejects(() => auth.setPassword(t, 'other-pass-1', 'other-pass-1'), status(401));
    const { token: session } = await auth.passwordLogin('9876543210', 'secret-123');
    await assert.rejects(() => auth.setPassword(session, 'other-pass-1', 'other-pass-1'), status(401));
  });

  it('wrong password, no password and unknown account get the same 401', async () => {
    const { auth } = build();
    const messages: string[] = [];
    for (const id of ['rani@example.com', 'nobody@example.com']) {
      await assert.rejects(() => auth.passwordLogin(id, 'whatever-1'), (e: any) => (messages.push(e.message), e.getStatus() === 401));
    }
    assert.equal(messages[0], messages[1]);
  });

  it('locks after 5 wrong passwords, and a password reset unlocks', async () => {
    const { auth, token } = build();
    await auth.setPassword(await token(), 'secret-123', 'secret-123');
    for (let i = 0; i < 5; i++) await assert.rejects(() => auth.passwordLogin('9876543210', 'wrong-pass'), status(401));
    await assert.rejects(() => auth.passwordLogin('9876543210', 'secret-123'), status(429));
    await auth.setPassword(await token(), 'new-secret-1', 'new-secret-1');
    assert.ok((await auth.passwordLogin('9876543210', 'new-secret-1')).token);
  });
});
