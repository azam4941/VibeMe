import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

/**
 * A cheap endpoint with no database access. The apps call it the moment they open, so a sleeping server (Render's
 * free plan stops a service after 15 idle minutes) starts waking up while the person is still choosing how to log in,
 * instead of only when they tap "Continue".
 */
@Controller('health')
@SkipThrottle()
export class HealthController {
  @Get()
  ping() {
    return { ok: true };
  }
}
