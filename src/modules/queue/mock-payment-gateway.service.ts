import { Injectable, Logger } from '@nestjs/common';

export interface GatewayResult {
  success: boolean;
  gatewayReference: string;
  failureReason?: string;
}

/**
 * Stand-in for a real payout gateway (bank transfer / UPI / card network).
 * Simulates network latency and an occasional failure so the retry and
 * reversal paths are exercised, without any external API integration.
 */
@Injectable()
export class MockPaymentGatewayService {
  private readonly logger = new Logger(MockPaymentGatewayService.name);

  async payout(
    destination: { type: string; accountRef: string },
    amountMinorUnits: number,
  ): Promise<GatewayResult> {
    await this.delay(200 + Math.random() * 300);

    const failureRoll = Math.random();
    if (failureRoll < 0.1) {
      this.logger.warn(
        `Simulated gateway failure paying out ${amountMinorUnits} to ${destination.accountRef}`,
      );
      return {
        success: false,
        gatewayReference: '',
        failureReason: 'gateway_declined',
      };
    }

    this.logger.log(
      `Simulated gateway payout of ${amountMinorUnits} to ${destination.accountRef} succeeded`,
    );
    return {
      success: true,
      gatewayReference: `MOCKGW-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
    };
  }

  private delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
