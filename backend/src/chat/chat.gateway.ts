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

/** One call, from the person ringing to the person rung. */
const callKey = (callerId: string, calleeId: string) => `${callerId}>${calleeId}`;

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
  private calls = new Map<string, Promise<boolean>>(); // callKey -> was call-user allowed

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
    // Incoming calls and notifications are delivered to whoever is registered under an id, so only the signed-in user
    // behind this socket may register, and only as themselves.
    const userId = client.data?.userId;
    if (!userId || data?.userId !== userId) return;
    this.connectedUsers.set(userId, client.id);
    client.join(`user_${userId}`);
    this.server.emit('user-online', { userId });
    console.log(`✅ User registered: ${userId} -> socket ${client.id} (total online: ${this.connectedUsers.size})`);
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

    // Recorded before the first await: the caller's ICE candidates arrive while the checks are still running, and they
    // wait for this same answer (see handleIceCandidate).
    const key = callKey(data.from, data.to);
    const check = this.checkCall(client, data.from, data.to);
    const allowed = check.then((result) => !result.refusal);
    this.calls.set(key, allowed);

    const { refusal, callerName } = await check;
    if (refusal) {
      if (this.calls.get(key) === allowed) this.calls.delete(key);
      console.log(`📞 call-user refused: ${data.from} -> ${data.to}`);
      client.emit('call-unavailable', { to: data.to, ...refusal });
      return;
    }

    console.log(`📞 call-user: ${data.from} -> ${data.to} (type: ${data.type})`);

    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      console.log(`📞 Forwarding incoming-call to socket ${targetSocketId}`);
      this.server.to(targetSocketId).emit('incoming-call', {
        from: data.from,
        offer: data.offer,
        type: data.type,
        callerName,
      });

      // Create an incoming call notification in the DB
      try {
        this.notificationService.notifyIncomingCall(data.to, callerName, data.type || 'voice');
      } catch (e) {
        console.error('Failed to create call notification:', e.message);
      }
    } else {
      console.log(`📞 Target user ${data.to} is NOT connected — sending call-unavailable`);
      this.calls.delete(key);
      client.emit('call-unavailable', { to: data.to });

      // Create a missed call notification in the DB
      try {
        this.notificationService.notifyMissedCall(data.to, callerName, data.type || 'voice');
      } catch (e) {
        console.error('Failed to create missed call notification:', e.message);
      }
    }
  }

  /**
   * May this socket ring that person? The caller must be the signed-in user with paid access; the person called needs
   * access too (without it "Accept" lands on the paywall, with no End button while the microphone and camera are
   * already in use); and the two must share a conversation with no block either way. The name shown on the ringing
   * screen comes from the stored profile, never from the caller's message.
   */
  private async checkCall(
    client: Socket,
    from: string,
    to: string,
  ): Promise<{ refusal?: { code?: string; error?: string }; callerName?: string }> {
    const denied = await this.checkPaidAction(client, from);
    if (denied) return { refusal: denied };
    try {
      const callee = await this.usersService.findById(to);
      // No reason is given back, so nobody can find out from this that they were blocked.
      if (!hasFullAccess(callee) || !(await this.chatService.canCall(from, to))) return { refusal: {} };
      const caller = await this.usersService.findById(from);
      return { callerName: caller.name || 'Someone' };
    } catch {
      return { refusal: {} };
    }
  }

  // The events below carry on a call that call-user allowed. The sender is always the signed-in user behind the socket,
  // whatever the payload claims.

  @SubscribeMessage('call-accepted')
  handleCallAccepted(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; answer: any },
  ) {
    const me = client.data?.userId;
    // Only the person who was rung can answer.
    if (!me || !data?.to || !data?.answer || !this.calls.has(callKey(data.to, me))) return;

    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      console.log(`📞 call-accepted: ${me} answered ${data.to}`);
      this.server.to(targetSocketId).emit('call-answered', { from: me, answer: data.answer });
    } else {
      console.log(`📞 ❌ Caller ${data.to} is no longer connected!`);
      // Notify the callee that the caller disconnected
      client.emit('call-ended', { from: data.to });
    }
  }

  @SubscribeMessage('call-rejected')
  handleCallRejected(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string },
  ) {
    const me = client.data?.userId;
    if (!me || !data?.to || !this.calls.delete(callKey(data.to, me))) return;
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('call-rejected', { from: me });
    }
  }

  @SubscribeMessage('ice-candidate')
  async handleIceCandidate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string; candidate: any },
  ) {
    const me = client.data?.userId;
    if (!me || !data?.to || !data?.candidate) return;
    const call = this.calls.get(callKey(me, data.to)) || this.calls.get(callKey(data.to, me));
    if (!call || !(await call)) return;
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('ice-candidate', { from: me, candidate: data.candidate });
    } else {
      console.log(`🧊 ICE candidate target ${data.to} not connected, dropping`);
    }
  }

  @SubscribeMessage('end-call')
  handleEndCall(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { to: string },
  ) {
    const me = client.data?.userId;
    if (!me || !data?.to) return;
    const outgoing = this.calls.delete(callKey(me, data.to));
    const incoming = this.calls.delete(callKey(data.to, me));
    if (!outgoing && !incoming) return;
    console.log(`📞 end-call: ${me} ending call with ${data.to}`);
    const targetSocketId = this.connectedUsers.get(data.to);
    if (targetSocketId) {
      this.server.to(targetSocketId).emit('call-ended', { from: me });
    }
  }

  @OnEvent('notification.created')
  handleNotificationCreated(notif: any) {
    const userId = notif.userId.toString();
    console.log(`📡 Emitting new-notification to user_${userId}`);
    this.server.to(`user_${userId}`).emit('new-notification', notif);
  }
}
