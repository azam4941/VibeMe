import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { hasFullAccess } from './subscription.constants';

/** Machine-readable code the clients look for to send the user to the paywall. */
export const SUBSCRIPTION_REQUIRED = 'SUBSCRIPTION_REQUIRED';

/**
 * Blocks accounts that must subscribe (see `requiresSubscription`) until they hold an active
 * subscription. Always list it AFTER JwtAuthGuard: `@UseGuards(JwtAuthGuard, SubscriptionGuard)`.
 * It reads the user from the database on every call, so it reacts immediately to a purchase or an
 * expiry instead of trusting whatever was in the login token.
 */
@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(private usersService: UsersService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const userId = request.user?.userId;
    if (!userId) throw new UnauthorizedException('No token provided');

    const user = await this.usersService.findById(userId);
    if (hasFullAccess(user)) return true;

    throw new HttpException(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        code: SUBSCRIPTION_REQUIRED,
        message: 'An active subscription is required. Subscribe to continue.',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
