import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as admin from 'firebase-admin';
import { Notification } from './notification.model';
import { User } from '../users/user.model';
import { COLLECTIONS, Doc, FirestoreService, FsCollection } from '../firestore/firestore.service';

/** Notifications older than the newest KEEP are removed once a user has more than PRUNE_ABOVE of them. */
const PRUNE_ABOVE = 200;
const KEEP = 100;

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private notifications: FsCollection<Notification>;
  private users: FsCollection<User>;

  constructor(
    private fs: FirestoreService,
    private eventEmitter: EventEmitter2,
  ) {
    this.notifications = fs.collection<Notification>(COLLECTIONS.notifications);
    this.users = fs.collection<User>(COLLECTIONS.users);
  }

  async create(
    userId: string,
    type: string,
    title: string,
    body: string,
    data: Record<string, any> = {},
  ): Promise<Doc<Notification>> {
    const notif = await this.notifications.create({ userId, type, title, body, data, isRead: false });
    this.eventEmitter.emit('notification.created', notif);

    // Send FCM Push Notification if token exists
    try {
      const user = await this.users.get(userId);
      if (user && user.fcmToken) {
        const message = {
          notification: { title, body },
          data: {
            ...data,
            type,
            click_action: 'FLUTTER_NOTIFICATION_CLICK', // Standard for background handling
          },
          token: user.fcmToken,
          android: {
            priority: 'high' as const,
            notification: {
              sound: 'default',
              channelId: 'default',
            },
          },
        };

        await admin.messaging().send(message);
        this.logger.log(`FCM push sent to user ${userId}`);
      }
    } catch (error) {
      this.logger.error(`Failed to send FCM push: ${error.message}`);
    }

    return notif;
  }

  async getUserNotifications(userId: string, limit = 50) {
    const all = await this.notifications.findWhere([['userId', '==', userId]]);
    all.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    if (all.length > PRUNE_ABOVE) {
      // Housekeeping, off the request path: keep the newest KEEP.
      this.fs
        .batchDelete(all.slice(KEEP).map((n) => this.notifications.doc(n._id)))
        .catch((e) => this.logger.warn(`Notification cleanup failed: ${e.message}`));
    }
    return all.slice(0, limit);
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.notifications.count([
      ['userId', '==', userId],
      ['isRead', '==', false],
    ]);
  }

  async markAllRead(userId: string): Promise<void> {
    await this.notifications.patchWhere(
      [
        ['userId', '==', userId],
        ['isRead', '==', false],
      ],
      { isRead: true },
    );
  }

  /** Only the owner may change or remove a notification. */
  async markOneRead(userId: string, notifId: string): Promise<void> {
    const notif = await this.notifications.get(notifId);
    if (notif && notif.userId === userId) await this.notifications.patch(notifId, { isRead: true });
  }

  async deleteOne(userId: string, notifId: string): Promise<void> {
    const notif = await this.notifications.get(notifId);
    if (notif && notif.userId === userId) await this.notifications.delete(notifId);
  }

  // ─── Convenience methods for triggering notifications ───

  async notifyNewMessage(receiverId: string, senderName: string) {
    return this.create(
      receiverId,
      'new_message',
      'New Message',
      `${senderName} sent you a message`,
      { screen: 'Chat' },
    );
  }

  /** `reveal` is false for someone without a subscription: they are told it is a match, but not with whom. */
  async notifyMatch(userId: string, otherName: string, roomId: string, reveal = true) {
    if (!reveal) {
      return this.create(
        userId,
        'match',
        "It's a match!",
        'Subscribe to see who it is and start chatting.',
        { screen: 'Matches' },
      );
    }
    return this.create(
      userId,
      'match',
      "It's a match!",
      `You and ${otherName} liked each other. Say hi!`,
      { screen: 'Matches', roomId },
    );
  }

  /**
   * Someone liked this user and this user has not answered yet; the like shows up in their Matches tab.
   * `reveal` is false for someone without a subscription: they are told that someone likes them, not who
   * (and the notification carries no user id).
   */
  async notifyLike(userId: string, likerName: string, likerId: string, reveal = true) {
    if (!reveal) {
      return this.create(
        userId,
        'like',
        'Someone likes you',
        'Subscribe to see who it is and like them back.',
        { screen: 'Matches' },
      );
    }
    return this.create(
      userId,
      'like',
      `${likerName} likes you`,
      'Open Matches to see their profile and like them back.',
      { screen: 'Matches', fromUserId: likerId },
    );
  }

  async notifyIncomingCall(receiverId: string, callerName: string, callType: string) {
    return this.create(
      receiverId,
      'incoming_call',
      `Incoming ${callType === 'video' ? 'Video' : 'Voice'} Call`,
      `${callerName} is calling you`,
      { screen: 'Chat', callType },
    );
  }

  async notifyMissedCall(receiverId: string, callerName: string, callType: string) {
    return this.create(
      receiverId,
      'missed_call',
      'Missed Call',
      `You missed a ${callType === 'video' ? 'video' : 'voice'} call from ${callerName}`,
      { screen: 'Chat', callType },
    );
  }
}
