import { Module } from '@nestjs/common';
import { TraceEventsController } from './trace-events.controller';
import { TraceEventsService } from './trace-events.service';

@Module({
  controllers: [TraceEventsController],
  providers: [TraceEventsService],
  exports: [TraceEventsService],
})
export class TraceEventsModule {}
