import { describe, it, mock } from 'node:test';
import * as assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';
import { MatchingService } from '../matching/matching.service';

const person = (id: string, extra: any = {}) => ({
  _id: id, name: 'A', gender: 'woman', profilePhoto: '', interests: [], blockedUsers: [],
  accountStatus: 'active', isBlocked: false, dateOfBirth: new Date('1995-01-01'), ...extra,
});

describe('sample profiles', () => {
  const card = (user: any) => UsersService.prototype.toCard.call({}, user);

  it('marks only demo profiles as samples', async () => {
    assert.equal(card(person('a', { isDemoProfile: true })).isSample, true);
    assert.equal(card(person('b')).isSample, false);
    const locked = await UsersService.prototype.toLockedCard.call({}, person('c', { isDemoProfile: true }));
    assert.equal(locked.isSample, true);
  });

  it('refuses a like on a sample profile and records nothing, but allows a pass', async () => {
    const upsert = mock.fn(async () => undefined);
    const people: any = {
      me: person('me', { gender: 'man', bio: 'x', profilePhoto: 'p', location: 'x', lookingFor: 'x', interestedIn: ['woman'], interests: ['a'] }),
      demo: person('demo', { isDemoProfile: true }),
    };
    const service = new MatchingService(
      { collection: () => ({ upsert }) } as any,
      { findById: async (id: string) => people[id] } as any,
      {} as any,
      {} as any,
    );
    await assert.rejects(service.swipe('me', 'demo', 'like'), (e: any) => e instanceof ForbiddenException && /sample profile/.test(e.message));
    assert.equal(upsert.mock.callCount(), 0);
    assert.deepEqual(await service.swipe('me', 'demo', 'pass'), { matched: false });
    assert.equal(upsert.mock.callCount(), 1);
  });
});
