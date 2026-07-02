import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import configuration, { AppConfig } from './config/configuration';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { WalletsModule } from './modules/wallets/wallets.module';
import { WithdrawalsModule } from './modules/withdrawals/withdrawals.module';
import { TransactionLogsModule } from './modules/transaction-logs/transaction-logs.module';
import { WithdrawalProcessorModule } from './modules/queue/withdrawal-processor.module';
import { SanitizeMongoMiddleware } from './common/middleware/sanitize-mongo.middleware';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        throttlers: [
          {
            ttl: config.get('throttle.ttlMs', { infer: true }),
            limit: config.get('throttle.limit', { infer: true }),
          },
        ],
      }),
    }),
    DatabaseModule,
    AuthModule,
    UsersModule,
    WalletsModule,
    WithdrawalsModule,
    TransactionLogsModule,
    WithdrawalProcessorModule,
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SanitizeMongoMiddleware).forRoutes('*');
  }
}
