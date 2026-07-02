import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  TransactionLog,
  TransactionLogSchema,
} from '../../database/schemas/transaction-log.schema';
import { TransactionLogsRepository } from './transaction-logs.repository';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TransactionLog.name, schema: TransactionLogSchema },
    ]),
  ],
  providers: [TransactionLogsRepository],
  exports: [TransactionLogsRepository],
})
export class TransactionLogsModule {}
