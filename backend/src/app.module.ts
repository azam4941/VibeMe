import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { ChatModule } from './chat/chat.module';
import { MatchingModule } from './matching/matching.module';
import { AdminModule } from './admin/admin.module';
import { NotificationsModule } from './notifications/notification.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { FirestoreModule } from './firestore/firestore.module';
import { HealthController } from './common/health.controller';

@Module({
  imports: [
    // Database: Cloud Firestore (global, so every service can inject FirestoreService)
    FirestoreModule,

    // JWT — global so every module can inject JwtService
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET || 'rentme-secret-key-2026',
      signOptions: { expiresIn: '7d' },
    }),

    // Rate Limiting — 60 requests per 60 seconds per IP
    // Rate Limiting — 200 req/min global (OTP endpoints have stricter per-endpoint limits)
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60000, limit: 200 }],
    }),
    EventEmitterModule.forRoot(),

    // Feature modules
    AuthModule,
    UsersModule,
    DiscoveryModule,
    ChatModule,
    MatchingModule,
    AdminModule,
    NotificationsModule,
    SubscriptionsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Apply rate limiting globally
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
