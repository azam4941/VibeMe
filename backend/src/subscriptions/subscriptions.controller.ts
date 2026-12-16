import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { CreateSubscriptionOrderDto, VerifySubscriptionPaymentDto } from '../common/dto';

/** These routes must stay reachable without a subscription: they are how a user gets one. */
@Controller('subscriptions')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  /** GET /api/subscriptions/status -> { required, hasAccess, active, plan, expiresAt, daysLeft, plans } */
  @Get('status')
  async getStatus(@Req() req) {
    return this.subscriptionsService.getStatus(req.user.userId);
  }

  /** POST /api/subscriptions/order  { planId } -> Razorpay checkout details */
  @Post('order')
  async createOrder(@Req() req, @Body() dto: CreateSubscriptionOrderDto) {
    return this.subscriptionsService.createOrder(req.user.userId, dto.planId);
  }

  /** POST /api/subscriptions/verify  { razorpayOrderId, razorpayPaymentId, razorpaySignature } */
  @Post('verify')
  async verify(@Req() req, @Body() dto: VerifySubscriptionPaymentDto) {
    return this.subscriptionsService.verifyPayment(
      req.user.userId,
      dto.razorpayOrderId,
      dto.razorpayPaymentId,
      dto.razorpaySignature,
    );
  }
}
