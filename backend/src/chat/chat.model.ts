/** Stored in the `messages` subcollection of its room: chatRooms/{roomId}/messages/{messageId}. */
export interface Message {
  senderId: string;
  receiverId: string;
  roomId: string;
  message: string;
  isAnonymous: boolean;
  isRead: boolean;
  messageType: string; // text | image | system
  timestamp: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

/** The room id is the pair key of its two participants, so a pair can only ever have one room. */
export interface ChatRoom {
  participants: string[];
  isAnonymous: boolean;
  identityRevealed: boolean;
  revealRequests: string[];
  lastMessage: string;
  lastMessageAt?: Date;
  messageCount: number;
  /** Unread messages per participant: { [userId]: count }. Lets the app show badges without reading messages. */
  unread?: Record<string, number>;
  isBlocked: boolean; // either party blocked the other
  blockedBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const MESSAGES_SUBCOLLECTION = 'messages';
