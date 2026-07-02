import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { WITHDRAWAL_QUEUE } from './queue.constants';

/**
 * Registers the BullMQ connection and the withdrawal queue only. Kept free
 * of any domain module imports so both WithdrawalsModule (producer) and
 * WithdrawalProcessorModule (consumer) can depend on it without forming a
 * cycle between producer and consumer.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        connection: {
          host: config.get('redisHost', { infer: true }),
          port: config.get('redisPort', { infer: true }),
        },
      }),
    }),
    BullModule.registerQueue({ name: WITHDRAWAL_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
