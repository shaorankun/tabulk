import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { SessionsModule } from '../sessions/sessions.module.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [SessionsModule, HttpModule],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}