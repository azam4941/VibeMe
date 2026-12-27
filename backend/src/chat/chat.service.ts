import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { FieldValue } from 'firebase-admin/firestore';
import { Message, ChatRoom, MESSAGES_SUBCOLLECTION } from './chat.model';
import { Match, makePairKey } from '../matching/match.model';
import { UsersService } from '../users/users.service';
import { UserDoc } from '../users/user.model';
import { ModerationService } from '../common/moderation.service';
import {
  COLLECTIONS,
  Doc,
  FirestoreService,
  FsAlreadyExistsError,
  FsCollection,
  hydrate,
  isValidId,
} from '../firestore/firestore.service';

/** The few user fields shown next to a chat room or message, like Mongoose's old `.populate(path, fields)`. */
function pick(user: UserDoc | undefined, fields: string[], fallbackId: string) {
  const out: Record<string, any> = { _id: user?._id || fallbackId };
  if (user) for (const f of fields) out[f] = (user as any)[f];
  return out;
}

const ROOM_USER_FIELDS = ['name', 'profilePhoto', 'isVerified', 'currentStatus'];

@Injectable()
export class ChatService {
  private rooms: FsCollection<ChatRoom>;
  private matches: FsCollection<Match>;

  constructor(
    private fs: FirestoreService,
    private usersService: UsersService,
    private moderationService: ModerationService,
  ) {
    this.rooms = fs.collection<ChatRoom>(COLLECTIONS.chatRooms);
    this.matches = fs.collection<Match>(COLLECTIONS.matches);
  }

  private messagesOf(roomId: string): FsCollection<Message> {
    return this.fs.collection<Message>(`${COLLECTIONS.chatRooms}/${roomId}/${MESSAGES_SUBCOLLECTION}`);
  }

  /** Replace participant ids with { _id, name, profilePhoto, ... } so the app can show who is in the room. */
  private async populateRooms<R extends { participants: string[] }>(rooms: Doc<R>[]) {
    const ids = [...new Set(rooms.flatMap((r) => r.participants))];
    const users = new Map((await this.usersService.findManyByIds(ids)).map((u) => [u._id, u]));
    return rooms.map((room) => ({
      ...room,
      participants: room.participants.map((id) => pick(users.get(id), ROOM_USER_FIELDS, id)),
    }));
  }

  // ───── Rooms ─────

  /** Chatting is only allowed between people who have matched (and have not unmatched). */
  async assertMatched(userId1: string, userId2: string): Promise<void> {
    const match = await this.matches.get(makePairKey(userId1, userId2));
    if (!match || !match.isActive) throw new ForbiddenException('You can only chat with people you have matched with');
  }

  async getOrCreateRoom(userId1: string, userId2: string): Promise<any> {
    if (userId1 === userId2) {
      throw new BadRequestException('Cannot create a chat room with yourself');
    }
    if (!isValidId(userId1) || !isValidId(userId2)) throw new BadRequestException('Invalid user ID');

    // Check if either user has blocked the other
    const blocked1 = await this.usersService.isBlockedByUser(userId1, userId2);
    const blocked2 = await this.usersService.isBlockedByUser(userId2, userId1);
    if (blocked1 || blocked2) {
      throw new ForbiddenException('Cannot initiate chat with this user');
    }

    // One room per pair: its id is the pair key, so it can be fetched (or created) directly.
    const roomId = makePairKey(userId1, userId2);
    let room = await this.rooms.get(roomId);

    if (room) {
      if (room.isBlocked) throw new ForbiddenException('This conversation has been blocked');
    } else {
      try {
        room = await this.rooms.create(
          {
            participants: [userId1, userId2],
            isAnonymous: false,
            identityRevealed: false,
            revealRequests: [],
            lastMessage: '',
            messageCount: 0,
            unread: {},
            isBlocked: false,
          },
          roomId,
        );
      } catch (e) {
        if (!(e instanceof FsAlreadyExistsError)) throw e;
        room = await this.rooms.get(roomId); // created by a concurrent request
      }
    }

    const [populated] = await this.populateRooms([room]);
    return populated;
  }

  /** True when `userId` is one of the two people in the room. */
  /** Calls are for people who already share a conversation and have not blocked each other (either way). */
  async canCall(callerId: string, calleeId: string): Promise<boolean> {
    if (callerId === calleeId) return false;
    const room = await this.rooms.get(makePairKey(callerId, calleeId));
    if (!room || room.isBlocked) return false;
    if (await this.usersService.isBlockedByUser(callerId, calleeId)) return false;
    return !(await this.usersService.isBlockedByUser(calleeId, callerId));
  }

  async isParticipant(roomId: string, userId: string): Promise<boolean> {
    const room = await this.rooms.get(roomId);
    return !!room && room.participants.includes(userId);
  }

  async getUserRooms(userId: string): Promise<any[]> {
    const mine = (await this.rooms.findWhere([['participants', 'array-contains', userId]]))
      .filter((r) => !r.isBlocked)
      .sort((a, b) => (b.lastMessageAt?.getTime() || 0) - (a.lastMessageAt?.getTime() || 0));

    const populated = await this.populateRooms(mine);
    // Add unread count to each room (kept on the room, so no messages need to be read).
    return populated.map(({ unread, ...room }) => ({ ...room, unreadCount: unread?.[userId] || 0 }));
  }

  async getRoomById(roomId: string, userId: string): Promise<any> {
    const room = await this.rooms.get(roomId);
    if (!room) throw new NotFoundException('Room not found');

    if (!room.participants.includes(userId)) throw new ForbiddenException('You are not in this chat room');

    const [populated] = await this.populateRooms([room]);
    return populated;
  }

  // ───── Messages ─────

  async sendMessage(roomId: string, senderId: string, receiverId: string, messageText: string): Promise<Doc<Message>> {
    if (!messageText || messageText.trim().length === 0) {
      throw new BadRequestException('Message cannot be empty');
    }
    if (messageText.length > 2000) {
      throw new BadRequestException('Message too long (max 2000 characters)');
    }

    const room = await this.rooms.get(roomId);
    if (!room) throw new NotFoundException('Chat room not found');
    if (room.isBlocked) throw new ForbiddenException('This conversation has been blocked');

    // Verify sender is a participant
    if (!room.participants.includes(senderId)) throw new ForbiddenException('You are not in this chat room');

    // The receiver is always the other person in the room, whatever the client claims.
    const actualReceiver = room.participants.find((p) => p !== senderId) || receiverId;

    // AI-based Message Moderation
    const moderationResult = await this.moderationService.moderateMessage(messageText);
    if (moderationResult.isFlagged) {
      throw new BadRequestException(
        `Message blocked for safety: ${moderationResult.reason}. Please maintain a safe environment.`,
      );
    }

    const text = messageText.trim();
    const now = new Date();
    const messages = this.messagesOf(roomId);
    const msgRef = messages.doc(messages.newId());
    const body: Message = {
      senderId,
      receiverId: actualReceiver,
      roomId,
      message: text,
      isAnonymous: room.isAnonymous,
      isRead: false,
      messageType: 'text',
      timestamp: now,
      createdAt: now,
      updatedAt: now,
    };

    // The message and the room's summary/unread counter change together or not at all.
    const batch = this.fs.db.batch();
    batch.create(msgRef, body as any);
    batch.update(this.rooms.doc(roomId), {
      lastMessage: text.slice(0, 100),
      lastMessageAt: now,
      messageCount: FieldValue.increment(1),
      [`unread.${actualReceiver}`]: FieldValue.increment(1),
      updatedAt: now,
    });
    await batch.commit();

    return { ...body, _id: msgRef.id };
  }

  /** A message the way clients receive it: with the sender's name and photo filled in. */
  async toClientMessage(message: Doc<Message>) {
    const sender = await this.usersService.findManyByIds([message.senderId]);
    return { ...message, senderId: pick(sender[0], ['name', 'profilePhoto'], message.senderId) };
  }

  async getMessages(roomId: string, userId: string, limit = 50, skip = 0): Promise<any[]> {
    if (!isValidId(roomId)) throw new BadRequestException('Invalid room ID');

    // Only people in the room may read it.
    const room = await this.rooms.get(roomId);
    if (!room) throw new NotFoundException('Room not found');
    if (!room.participants.includes(userId)) throw new ForbiddenException('You are not in this chat room');

    const safeLimit = Math.min(100, Math.max(1, Number.isFinite(limit) ? limit : 50));
    const safeSkip = Math.max(0, Number.isFinite(skip) ? skip : 0);

    const snap = await this.messagesOf(roomId)
      .ref.orderBy('timestamp', 'desc')
      .offset(safeSkip)
      .limit(safeLimit)
      .get();
    const messages = snap.docs.map((d) => hydrate<Message>(d));

    const senders = new Map(
      (await this.usersService.findManyByIds([...new Set(messages.map((m) => m.senderId))])).map((u) => [u._id, u]),
    );
    return messages.map((m) => ({ ...m, senderId: pick(senders.get(m.senderId), ['name', 'profilePhoto'], m.senderId) }));
  }

  // ───── Read Receipts ─────

  async markAsRead(roomId: string, userId: string): Promise<void> {
    if (!isValidId(roomId)) return;
    const room = await this.rooms.get(roomId);
    if (!room || !room.participants.includes(userId)) return;

    const unread = await this.messagesOf(roomId).findWhere([['isRead', '==', false]]);
    const mine = unread.filter((m) => m.receiverId === userId);
    const messages = this.messagesOf(roomId);
    await this.fs.batchPatch(mine.map((m) => messages.doc(m._id)), { isRead: true });

    await this.rooms.patch(roomId, { [`unread.${userId}`]: 0 });
  }

  async getUnreadCount(userId: string): Promise<number> {
    const rooms = await this.rooms.findWhere([['participants', 'array-contains', userId]]);
    return rooms.reduce((sum, r) => sum + (r.unread?.[userId] || 0), 0);
  }

  // ───── Room-level Blocking ─────

  async blockRoom(roomId: string, userId: string): Promise<any> {
    const room = await this.rooms.get(roomId);
    if (!room) throw new NotFoundException('Room not found');

    if (!room.participants.includes(userId)) throw new ForbiddenException('You are not in this chat room');

    return this.rooms.update(roomId, { isBlocked: true, blockedBy: userId });
  }
}
