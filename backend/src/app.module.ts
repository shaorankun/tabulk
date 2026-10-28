import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bull';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { GroupsModule } from './groups/groups.module.js';
import { TabsModule } from './tabs/tabs.module.js';
import { AiClientModule } from './ai-client/ai-client.module.js';
import { SyncModule } from './sync/sync.module.js';
import { SearchModule } from './search/search.module.js';
import { BackfillModule } from './backfill/backfill.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { SavingsModule } from './savings/savings.module.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BullModule.forRootAsync({
      useFactory: (config: ConfigService) => ({ url: config.get<string>('REDIS_URL') }),
      inject: [ConfigService],
    }),
    PrismaModule,
    AuthModule,
    SessionsModule,
    GroupsModule,
    TabsModule,
    AiClientModule,
    SyncModule,
    SearchModule,
    BackfillModule,
    OperationsModule,
    SavingsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
      // NestJS injects Reflector into JwtAuthGuard automatically
      // PassportModule context = AuthModule (already imported in AppModule)
    },
  ],
})
export class AppModule {}
