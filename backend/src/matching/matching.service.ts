import { Injectable, BadRequestException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { Swipe, Match, makePairKey, swipeId } from './match.model';
import { UsersService } from '../users/users.service';
import { ChatService } from '../chat/chat.service';
import { NotificationService } from '../notifications/notification.service';
import { isProfileComplete } from '../common/dating.constants';
import { hasFullAccess } from '../common/subscription.constants';
import { UserDoc } from '../users/user.model';
import {
  COLLECTIONS,
  FirestoreService,
  FsAlreadyExistsError,
  FsCollection,
  isValidId,
} from '../firestore/firestore.service';

/** How many waiting likes the Matches tab shows at most (newest first). */
const MAX_LIKES_LISTED = 100;

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);
  private swipes: FsCollection<Swipe>;
  private matches: FsCollection<Match>;

  constructor(
    private fs: FirestoreService,
    private usersService: UsersService,
    private chatService: ChatService,
    private notificationService: NotificationService,
  ) {
    this.swipes = fs.collection<Swipe>(COLLECTIONS.swipes);
    this.matches = fs.collection<Match>(COLLECTIONS.matches);
  }

  /**
   * Record a like/pass. If it completes a mutual like, create the match (and its chat room)
   * and notify both people. A like that is not (yet) mutual notifies the liked person once, and
   * shows up in their "liked you" list (see getLikes).
   */
  async swipe(fromId: string, toId: string, action: 'like' | 'pass') {
    if (fromId === toId) throw new BadRequestException('You cannot swipe on yourself');

    const [me, target] = await Promise.all([
      this.usersService.findById(fromId),
      this.usersService.findById(toId),
    ]);

    if (!isProfileComplete(me)) {
      throw new ForbiddenException('Complete your profile before swiping');
    }

    const blockedEitherWay =
      me.blockedUsers.some((b) => b.userId === target._id) ||
      target.blockedUsers.some((b) => b.userId === me._id);
    if (target.accountStatus !== 'active' || target.isBlocked || blockedEitherWay) {
      throw new NotFoundException('User not available');
    }
    // Nobody is behind a sample profile to like back. Passing is fine: it just leaves the deck.
    if (action === 'like' && target.isDemoProfile === true) {
      throw new ForbiddenException('This is a sample profile, not a real person, so it cannot be liked');
    }

    // Write our own decision FIRST and only then read theirs: if both people like each other at the same moment,
    // at least one of the two requests is guaranteed to see the other's like and create the match.
    const previous = await this.swipes.upsert(swipeId(me._id, target._id), { from: me._id, to: target._id, action });

    if (action === 'pass') return { matched: false };

    const theirSwipe = await this.swipes.get(swipeId(target._id, me._id));
    if (theirSwipe?.action !== 'like') {
      // Tell them, but only for a new like on someone who has not answered us (they never liked or passed us), and
      // never twice for the same like. Not awaited: a slow push must not slow the swipe down.
      if (!theirSwipe && previous?.action !== 'like') {
        // A person without a subscription is only told that SOMEONE likes them, not who.
        this.notificationService
          .notifyLike(target._id, me.name, me._id, hasFullAccess(target))
          .catch((e) => this.logger.warn(`Could not notify ${target._id} about a like: ${e?.message || e}`));
      }
      return { matched: false };
    }

    return this.createMatch(me._id, target._id, target);
  }

  /**
   * People who liked `userId` and are still waiting for an answer, newest first. Once the user likes or passes
   * someone back the person leaves this list (a like back becomes a match). Blocked, paused or deleted accounts
   * are hidden. Shown on the Matches tab.
   */
  async getLikes(userId: string) {
    const me = await this.usersService.findById(userId);
    const hasAccess = hasFullAccess(me); // without a subscription the people come back blurred and nameless
    const blockedIds = new Set(me.blockedUsers.map((b) => b.userId));

    const received = (await this.swipes.findWhere([['to', '==', userId]]))
      .filter((s) => s.action === 'like' && !blockedIds.has(s.from))
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0))
      .slice(0, MAX_LIKES_LISTED);
    if (!received.length) return [];

    // Anyone we already answered (liked back = matched, or passed) is no longer waiting.
    const answered = new Set(
      (await this.swipes.getMany(received.map((s) => swipeId(userId, s.from)))).map((s) => s.to),
    );
    const waiting = received.filter((s) => !answered.has(s.from));
    if (!waiting.length) return [];

    const people = new Map((await this.usersService.findManyByIds(waiting.map((s) => s.from))).map((u) => [u._id, u]));

    const visible: { like: (typeof waiting)[number]; other: UserDoc }[] = [];
    for (const s of waiting) {
      const other = people.get(s.from);
      if (!other || other.accountStatus !== 'active' || other.isBlocked) continue;
      if (other.blockedUsers?.some((b) => b.userId === userId)) continue;
      visible.push({ like: s, other });
    }
    return Promise.all(
      visible.map(async ({ like, other }) => ({
        likeId: like._id,
        likedAt: like.createdAt,
        user: await this.usersService.cardFor(hasAccess, other),
      })),
    );
  }

  private async createMatch(meId: string, otherId: string, other: any) {
    const pairKey = makePairKey(meId, otherId);
    let match = await this.matches.get(pairKey);
    let isNew = false;

    // A previously unmatched pair stays unmatched.
    if (match && !match.isActive) return { matched: false };

    if (!match) {
      // The room id is the pair key too, so the match can point at its room before the room exists.
      const room = await this.chatService.getOrCreateRoom(meId, otherId);
      try {
        match = await this.matches.create({ users: [meId, otherId], pairKey, roomId: room._id, isActive: true }, pairKey);
        isNew = true;
      } catch (err) {
        // The other person's like completed the match at the same moment: reuse theirs.
        if (!(err instanceof FsAlreadyExistsError)) throw err;
        match = await this.matches.get(pairKey);
        if (!match || !match.isActive) return { matched: false };
      }
    }

    if (isNew) {
      const me = await this.usersService.findById(meId);
      await Promise.allSettled([
        this.notificationService.notifyMatch(meId, other.name, match.roomId),
        // The other person may have let their subscription lapse since they liked: then they are not told who it is.
        this.notificationService.notifyMatch(otherId, me.name, match.roomId, hasFullAccess(other)),
      ]);
    }

    return {
      matched: true,
      match: {
        matchId: match._id,
        roomId: match.roomId,
        user: this.usersService.toCard(other),
      },
    };
  }

  /** Active matches for a user, newest first, hiding people who are blocked/paused/deleted. */
  async getMatches(userId: string) {
    const me = await this.usersService.findById(userId);
    const hasAccess = hasFullAccess(me); // without a subscription the matches are blurred, nameless and cannot be opened
    const blockedIds = new Set(me.blockedUsers.map((b) => b.userId));

    const mine = (await this.matches.findWhere([['users', 'array-contains', userId]]))
      .filter((m) => m.isActive)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
    if (!mine.length) return [];

    const others = new Map(
      (await this.usersService.findManyByIds(mine.map((m) => m.users.find((u) => u !== userId)))).map((u) => [u._id, u]),
    );

    const result: any[] = [];
    for (const m of mine) {
      const otherId = m.users.find((u) => u !== userId);
      const other = others.get(otherId);
      if (!other || other.accountStatus !== 'active' || other.isBlocked || blockedIds.has(other._id)) continue;
      if (other.blockedUsers?.some((b) => b.userId === userId)) continue;

      if (!hasAccess) {
        // Locked: no name, blurred photo, and no room id (chat needs a subscription anyway).
        result.push({
          matchId: m._id,
          matchedAt: m.createdAt,
          roomId: null,
          user: await this.usersService.toLockedCard(other),
        });
        continue;
      }

      // Rooms are normally created with the match; backfill if one is somehow missing.
      let roomId = m.roomId;
      if (!roomId) {
        const room = await this.chatService.getOrCreateRoom(userId, other._id);
        roomId = room._id;
        await this.matches.patch(m._id, { roomId });
      }

      result.push({
        matchId: m._id,
        matchedAt: m.createdAt,
        roomId,
        user: this.usersService.toCard(other),
      });
    }
    return result;
  }

  async unmatch(userId: string, matchId: string) {
    if (!isValidId(matchId)) throw new BadRequestException('Invalid match ID');
    const match = await this.matches.get(matchId);
    if (!match || !match.isActive || !match.users.includes(userId)) throw new NotFoundException('Match not found');

    await this.matches.patch(match._id, { isActive: false, unmatchedBy: userId, unmatchedAt: new Date() });

    // Close the conversation so neither side can keep messaging.
    if (match.roomId) await this.chatService.blockRoom(match.roomId, userId);

    return { success: true };
  }
}
