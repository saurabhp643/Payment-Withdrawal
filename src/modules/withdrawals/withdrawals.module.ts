import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Withdrawal,
  WithdrawalSchema,
} from '../../database/schemas/withdrawal.schema';
import { WalletsModule } from '../wallets/wallets.module';
import { TransactionLogsModule } from '../transaction-logs/transaction-logs.module';
import { QueueModule } from '../queue/queue.module';
import { WithdrawalsRepository } from './withdrawals.repository';
import { WithdrawalsService } from './withdrawals.service';
import { WithdrawalsController } from './withdrawals.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Withdrawal.name, schema: WithdrawalSchema },
    ]),
    WalletsModule,
    TransactionLogsModule,
    QueueModule,
  ],
  controllers: [WithdrawalsController],
  providers: [WithdrawalsRepository, WithdrawalsService],
  exports: [WithdrawalsRepository],
})
export class WithdrawalsModule {}
