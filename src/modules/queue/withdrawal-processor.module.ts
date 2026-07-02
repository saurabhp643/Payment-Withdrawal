import { Module } from '@nestjs/common';
import { WithdrawalsModule } from '../withdrawals/withdrawals.module';
import { WalletsModule } from '../wallets/wallets.module';
import { TransactionLogsModule } from '../transaction-logs/transaction-logs.module';
import { QueueModule } from './queue.module';
import { WithdrawalProcessor } from './withdrawal.processor';
import { MockPaymentGatewayService } from './mock-payment-gateway.service';

@Module({
  imports: [
    QueueModule,
    WithdrawalsModule,
    WalletsModule,
    TransactionLogsModule,
  ],
  providers: [WithdrawalProcessor, MockPaymentGatewayService],
})
export class WithdrawalProcessorModule {}
