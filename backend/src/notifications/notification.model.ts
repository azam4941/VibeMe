export const NOTIFICATION_TYPES = ['new_message', 'match', 'like', 'system', 'video_call', 'incoming_call', 'missed_call'] as const;

export interface Notification {
  userId: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, any>;
  isRead: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}
