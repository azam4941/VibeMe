import { Controller, Headers, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';

/**
 * Called by Razorpay's servers, so there is no JWT here. The request is authenticated by the
 * X-Razorpay-Signature header instead, which is checked against the raw body.
 */
@Controller('webhooks')
export class RazorpayWebhookController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  /** POST /api/webhooks/razorpay */
  @Post('razorpay')
  @HttpCode(200)
  async razorpay(@Req() req: RawBodyRequest<any>, @Headers('x-razorpay-signature') signature?: string) {
    return this.subscriptionsService.handleWebhook(req.rawBody, signature);
  }
}
