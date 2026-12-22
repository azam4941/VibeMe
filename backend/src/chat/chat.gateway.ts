import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { OnEvent } from '@nestjs/event-emitter';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { NotificationService } from '../notifications/notification.service';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { hasFullAccess } from '../common/subscription.constants';
import { SUBSCRIPTION_REQUIRED } from '../common/subscription.guard';
import { callsEnabled } from '../common/feature-flags';

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: false,
  },
  transports: ['websocket', 'polling'],
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private connectedUsers = new Map<string, string>(); // userId -> socketId
  private typingTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private chatService: ChatService,
    private notificationService: NotificationService,
    private jwtService: JwtService,
    private usersService: UsersService,
  ) {}

  handleConnection(client: Socket) {
    console.log(`🔌 Client connected: ${client.id}`);

    // Remember who this socket really belongs to (from the login token), so paid actions never have to
    // trust the user id the client claims in an event payload.
    const token = client.handshake?.auth?.token;
    if (typeof token === 'string' && token) {
      try {
        const payload = this.jwtService.verify(token);
        client.data.userId = payload.userId;
      } catch {
        // Invalid/expired token: the socket stays anonymous and paid actions are refused below.
      }
    }
  }

  /**
   * Gate for paid actions (sending messages, placing calls). Returns null when `claimedUserId` is the
   * signed-in user behind this socket and they may use paid features, otherwise the error to send back.
   */
  private async checkPaidAction(client: Socket, claimedUserId: string): Promise<{ code: string; error: string } | null> {
    const authedId = client.data?.userId;
    if (!authedId || authedId !== claimedUserId) {
      return { code: 'UNAUTHENTICATED', error: 'Please sign in again to continue.' };
    }
    try {
      const user = await this.usersService.findById(authedId);
      if (!hasFullAccess(user)) {
        return { code: SUBSCRIPTION_REQUIRED, error: 'Subscribe to send messages.' };
      }
    } catch {
      return { code: 'UNAUTHENTICATED', error: 'Please sign in again to continue.' };
    }
    return null;
  }

  handleDisconnect(client: Socket) {
    for (const [userId, socketId] of this.connectedUsers.entries()) {
      if (socketId === client.id) {
        this.connectedUsers.delete(userId);
        this.server.emit('user-offline', { userId });
        console.log(`👤 User ${userId} went offline (socket ${client.id} disconnected)`);
        break;
      }
    }
    console.log(`🔌 Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('register')
  handleRegister(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { userId: string },
  ) {
    if (!data?.userId) return;
    this.connectedUsers.set(data.userId, client.id);
    client.join(`user_${data.userId}`);
    this.server.emit('user-online', { userId: data.userId });
    console.log(`✅ User registered: ${data.userId} -> socket ${client.id} (total online: ${this.connectedUsers.size})`);
  }

  @SubscribeMessage('join-room')
  async handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string },
  ) {
    if (!data?.roomId) return;
    // Only the people in a conversation may listen to it. Room ids are derived from the two user ids, so they
    // are not secret: membership has to be checked against the signed-in user behind this socket.
    const userId = client.data?.userId;
    if (!userId || !(await this.chatService.isParticipant(data.roomId, userId))) {
      client.emit('room-join-error', { roomId: data.roomId, error: 'You are not in this chat room' });
      return;
    }
    await client.join(data.roomId);
    console.log(`📌 Socket ${client.id} joined room: ${data.roomId}`);
    // Confirm join back to client
    client.emit('room-joined', { roomId: data.roomId });
  }

  @SubscribeMessage('leave-room')
  async handleLeaveRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string },
  ) {
    if (!data?.roomId) return;
    client.leave(data.roomId);
  }

  @SubscribeMessage('send-message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: {
      roomId: string;
      senderId: string;
      receiverId: string;
      content: string;
    },
  ) {
    console.log(`📨 send-message from ${client.id}:`, JSON.stringify(data).slice(0, 300));
    try {
      if (!data?.roomId || !data?.senderId || !data?.receiverId || !data?.content) {
        console.error('❌ Missing required fields:', data);
        client.emit('message-error', { error: 'Missing required fields' });
        return;
      }

      const denied = await this.checkPaidAction(client, data.senderId);
      if (denied) {
        client.emit('message-error', denied);
        return;
      }

      console.log(`💾 Saving message to DB: room=${data.roomId}`);
      const message = await this.chatService.sendMessage(
        data.roomId,
        data.senderId,
        data.receiverId,
        data.content,
      );
      console.log(`✅ Message saved: ${message._id}`);

      // Populate sender info before broadcasting
      const populated = await this.chatService.toClientMessage(message);

      const msgToSend = populated;
      // Whoever the client claimed as receiver, the message goes to the other person in the room.
      const receiverId = message.receiverId;

      // Broadcast to everyone in the room (including sender)
      this.server.to(data.roomId).emit('new-message', msgToSend);
      console.log(`📡 Broadcast new-message to room: ${data.roomId}`);

      // Notify receiver personally (for room list updates)
      const receiverSocketId = this.connectedUsers.get(receiverId);
      if (receiverSocketId) {
        this.server.to(receiverSocketId).emit('message-notification', {
          roomId: data.roomId,
          senderId: data.senderId,
          preview: data.content.slice(0, 100),
        });
      }

      // Delivery confirmation to sender
      client.emit('message-sent', { messageId: message._id, roomId: data.roomId });

      // Create notification in DB
      try {
        const senderName = (populated as any)?.senderId?.name || 'Someone';
        await this.notificationService.notifyNewMessage(receiverId, senderName);
      } catch (e) {
        console.error('Failed to create notification:', e.message);
      }
    } catch (error) {
      console.error(`❌ send-message FAILED:`, error.message, error.stack?.slice(0, 200));
      client.emit('message-error', { error: error.message || 'Failed to send message' });
    }
  }

  @SubscribeMessage('typing')
  handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string; userId: string },
  ) {
    if (!data?.roomId || !data?.userId) return;
    client.to(data.roomId).emit('user-typing', { userId: data.userId });

    const timerKey = `${data.roomId}_${data.userId}`;
    const existingTimer = this.typingTimers.get(timerKey);
    if (existingTimer) clearTimeout(existingTimer);

    this.typingTimers.set(timerKey, setTimeout(() => {
      client.to(data.roomId).emit('user-stop-typing', { userId: data.userId });
      this.typingTimers.delete(timerKey);
    }, 3000));
  }

  @SubscribeMessage('stop-typing')
  handleStopTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string; userId: string },
  ) {
    if (!data?.roomId || !data?.userId) return;
    client.to(data.roomId).emit('user-stop-typing', { userId: data.userId });

    const timerKey = `${data.roomId}_${data.userId}`;
    const existingTimer = this.typingTimers.get(timerKey);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.typingTimers.delete(timerKey);
    }
  }

  @SubscribeMessage('mark-read')
  async handleMarkRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string; userId: string },
  ) {
    if (!data?.roomId || !data?.userId) return;
    // Trust the signed-in user behind the socket over whatever id the client claims.
    const userId = client.data?.userId || data.userId;
    await this.chatService.markAsRead(data.roomId, userId);
    this.server.to(data.roomId).emit('messages-read', { roomId: data.roomId, userId });
  }

  // ─── WebRTC Signaling ───

  @SubscribeMessage('call-user')
  async handleCallUser(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: {
      to: string;
      from: string;
      offer: any;
      type: 'video' | 'voice';
      callerName: string;
    },
  ) {
    if (!data?.to || !data?.from || !data?.offer) {
      console.log('📞 call-user: missing data fields', { to: !!data?.to, from: !!data?.from, offer: !!data?.offer });
      return;
    }

    // Calls are switched off (see common/feature-flags.ts): refuse before anything is forwarded or notified, so older
    // app versions that still show the call buttons cannot ring anyone.
    if (!callsEnabled()) {
      client.emit('call-unavailable', { to: data.to, code: 'CALLS_DISABLED', error: 'Voice and video calls are not available right now.' });
      return;
    }

    const denied = await this.checkPaidAction(client, data.from);
    if (denied) {
      console.log(`📞 call-user refused for ${data.from}: ${denied.code}`);
      client.emit('call-unavailable', { to: data.to, ...denied });
      return;
    }

    console.log(`📞 call-user: ${data.from} -> ${data.to} (type: ${data.type}, caller: ${data.callerName})`);
    console.log(`📞 Connected users:`, Array.from(this.connectedUsers.keys()).join(', '));

    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      console.log(`📞 Forwarding incoming-call to socket ${targetSocketId}`);
      this.server.to(targetSocketId).emit('incoming-call', {
        from: data.from,
        offer: data.offer,
        type: data.type,
        callerName: data.callerName,
      });

      // Create an incoming call notification in the DB
      try {
        this.notificationService.notifyIncomingCall(
          data.to,
          data.callerName || 'Someone',
          data.type || 'voice',
        );
      } catch (e) {
        console.error('Failed to create call notification:', e.message);
      }
    } else {
      console.log(`📞 Target user ${data.to} is NOT connected — sending call-unavailable`);
      client.emit('call-unavailable', { to: data.to });

      // Create a missed call notification in the DB
      try {
        this.notificationService.notifyMissedCall(
          data.to,
          data.callerName || 'Someone',
          data.type || 'voice',
        );
      } catch (e) {
        console.error('Failed to create missed call notification:', e.message);
      }
    }
  }

  @SubscribeMessage('call-accepted')
  handleCallAccepted(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; from: string; answer: any },
  ) {
    if (!data?.to || !data?.answer) {
      console.log('📞 call-accepted: missing data fields', { to: !!data?.to, answer: !!data?.answer });
      return;
    }

    console.log(`📞 call-accepted: ${data.from} accepted call from ${data.to}`);

    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      console.log(`📞 Forwarding call-answered to socket ${targetSocketId}`);
      this.server.to(targetSocketId).emit('call-answered', {
        from: data.from,
        answer: data.answer,
      });
    } else {
      console.log(`📞 ❌ Caller ${data.to} is no longer connected!`);
      // Notify the callee that the caller disconnected
      client.emit('call-ended', { from: data.to });
    }
  }

  @SubscribeMessage('call-rejected')
  handleCallRejected(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; from: string },
  ) {
    if (!data?.to) return;
    console.log(`📞 call-rejected: ${data.from} rejected call from ${data.to}`);
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('call-rejected', { from: data.from });
    }
  }

  @SubscribeMessage('ice-candidate')
  handleIceCandidate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; from: string; candidate: any },
  ) {
    if (!data?.to || !data?.candidate) return;
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('ice-candidate', {
        from: data.from,
        candidate: data.candidate,
      });
    } else {
      console.log(`🧊 ICE candidate target ${data.to} not connected, dropping`);
    }
  }

  @SubscribeMessage('end-call')
  handleEndCall(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; from: string },
  ) {
    if (!data?.to) return;
    console.log(`📞 end-call: ${data.from} ending call with ${data.to}`);
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('call-ended', { from: data.from });
    }
  }

  @OnEvent('notification.created')
  handleNotificationCreated(notif: any) {
    const userId = notif.userId.toString();
    console.log(`📡 Emitting new-notification to user_${userId}`);
    this.server.to(`user_${userId}`).emit('new-notification', notif);
  }
}
