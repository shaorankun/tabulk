import { DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule, getQueueToken } from '@nestjs/bull';

export function isAiEnabled(config?: ConfigService): boolean {
  const raw = config ? config.get<string>('AI_ENABLED') : process.env.AI_ENABLED;
  return raw !== 'false';
}

export function isRedisConfigured(): boolean {
  return process.env.AI_ENABLED !== 'false' && Boolean(process.env.REDIS_URL?.trim());
}

const noopEmbedQueue = {
  add: async () => undefined,
  addBulk: async () => [],
};

@Global()
@Module({})
export class EmbedQueueModule {
  static forRoot(): DynamicModule {
    if (isRedisConfigured()) {
      const bullQueue = BullModule.registerQueue({ name: 'embed-jobs' });
      return {
        module: EmbedQueueModule,
        imports: [
          BullModule.forRootAsync({
            useFactory: (config: ConfigService) => ({
              url: config.get<string>('REDIS_URL'),
            }),
            inject: [ConfigService],
          }),
          bullQueue,
        ],
        exports: [bullQueue],
      };
    }

    const token = getQueueToken('embed-jobs');
    return {
      module: EmbedQueueModule,
      providers: [
        {
          provide: token,
          useValue: noopEmbedQueue,
        },
      ],
      exports: [token],
    };
  }
}
