import { Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { UsersModule } from '../users/users.module';
import { NotificationsModule } from '../notifications/notification.module';
import { ModerationService } from '../common/moderation.service';

@Module({
  imports: [UsersModule, NotificationsModule],
  controllers: [ChatController],
  providers: [ChatGateway, ChatService, ModerationService],
  exports: [ChatService],
})
export class ChatModule {}
