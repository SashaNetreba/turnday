import { Module } from '@nestjs/common';

import { ScheduleController } from './schedule/schedule.controller.js';

@Module({
  controllers: [ScheduleController],
})
// A Nest module is an empty class by design: the decorator carries its content.
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AppModule {}
