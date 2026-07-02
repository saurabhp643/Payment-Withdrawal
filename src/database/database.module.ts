import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { User, UserSchema } from './schemas/user.schema';
import { Wallet, WalletSchema } from './schemas/wallet.schema';
import { Withdrawal, WithdrawalSchema } from './schemas/withdrawal.schema';
import {
  TransactionLog,
  TransactionLogSchema,
} from './schemas/transaction-log.schema';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        uri: config.get('mongoUri', { infer: true }),
      }),
    }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: Withdrawal.name, schema: WithdrawalSchema },
      { name: TransactionLog.name, schema: TransactionLogSchema },
    ]),
  ],
  exports: [MongooseModule],
})
export class DatabaseModule {}
