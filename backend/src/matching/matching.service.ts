import { Injectable, BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Swipe, SwipeDocument, Match, MatchDocument, makePairKey } from './match.schema';
import { UsersService } from '../users/users.service';
import { ChatService } from '../chat/chat.service';
import { NotificationService } from '../notifications/notification.service';
import { isProfileComplete } from '../common/dating.constants';

@Injectable()
export class MatchingService {
  constructor(
    @InjectModel(Swipe.name) private swipeModel: Model<SwipeDocument>,
    @InjectModel(Match.name) private matchModel: Model<MatchDocument>,
    private usersService: UsersService,
    private chatService: ChatService,
    private notificationService: NotificationService,
  ) {}

  /**
   * Record a like/pass. If it completes a mutual like, create the match (and its chat room)
   * and notify both people.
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
      me.blockedUsers.some(b => b.userId.equals(target._id)) ||
      target.blockedUsers.some(b => b.userId.equals(me._id));
    if (target.accountStatus !== 'active' || target.isBlocked || blockedEitherWay) {
      throw new NotFoundException('User not available');
    }

    await this.swipeModel.updateOne(
      { from: me._id, to: target._id },
      { $set: { action } },
      { upsert: true },
    );

    if (action === 'pass') return { matched: false };

    const theyLikedMe = await this.swipeModel.exists({ from: target._id, to: me._id, action: 'like' });
    if (!theyLikedMe) return { matched: false };

    return this.createMatch(me._id.toString(), target._id.toString(), target);
  }

  private async createMatch(meId: string, otherId: string, other: any) {
    const pairKey = makePairKey(meId, otherId);
    let match = await this.matchModel.findOne({ pairKey });
    let isNew = false;

    if (!match) {
      try {
        match = await this.matchModel.create({
          users: [new Types.ObjectId(meId), new Types.ObjectId(otherId)],
          pairKey,
        });
        isNew = true;
      } catch (err: any) {
        // The other person's like completed the match at the same moment: reuse theirs.
        if (err?.code !== 11000) throw err;
        match = await this.matchModel.findOne({ pairKey });
      }
    }

    // A previously unmatched pair stays unmatched.
    if (!match || !match.isActive) return { matched: false };

    if (isNew) {
      const room = await this.chatService.getOrCreateRoom(meId, otherId);
      match.roomId = room._id as Types.ObjectId;
      await match.save();

      const me = await this.usersService.findById(meId);
      await Promise.allSettled([
        this.notificationService.notifyMatch(meId, other.name, room._id.toString()),
        this.notificationService.notifyMatch(otherId, me.name, room._id.toString()),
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
    const blockedIds = new Set(me.blockedUsers.map(b => b.userId.toString()));

    const matches = await this.matchModel
      .find({ users: me._id, isActive: true })
      .sort({ createdAt: -1 })
      .populate('users')
      .exec();

    const result: any[] = [];
    for (const m of matches) {
      const other: any = (m.users as any[]).find(u => u._id.toString() !== userId);
      if (!other || other.accountStatus !== 'active' || other.isBlocked || blockedIds.has(other._id.toString())) continue;
      if (other.blockedUsers?.some((b: any) => b.userId.toString() === userId)) continue;

      // Rooms are normally created with the match; backfill if a concurrent request raced us.
      if (!m.roomId) {
        const room = await this.chatService.getOrCreateRoom(userId, other._id.toString());
        m.roomId = room._id as Types.ObjectId;
        await m.save();
      }

      result.push({
        matchId: m._id,
        matchedAt: (m as any).createdAt,
        roomId: m.roomId,
        user: this.usersService.toCard(other),
      });
    }
    return result;
  }

  async unmatch(userId: string, matchId: string) {
    if (!Types.ObjectId.isValid(matchId)) throw new BadRequestException('Invalid match ID');
    const match = await this.matchModel.findOne({
      _id: matchId,
      users: new Types.ObjectId(userId),
      isActive: true,
    });
    if (!match) throw new NotFoundException('Match not found');

    match.isActive = false;
    match.unmatchedBy = new Types.ObjectId(userId);
    match.unmatchedAt = new Date();
    await match.save();

    // Close the conversation so neither side can keep messaging.
    if (match.roomId) await this.chatService.blockRoom(match.roomId.toString(), userId);

    return { success: true };
  }
}
