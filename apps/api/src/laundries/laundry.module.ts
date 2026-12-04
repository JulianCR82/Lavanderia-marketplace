import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { SessionModule } from '../sessions/session.module';
import { AuthorizationGuard } from '../auth/authorization.guard';
import { LaundryController } from './laundry.controller';
import { LaundryService } from './laundry.service';
import { AdminLaundryController } from './admin-laundry.controller';
import { AdminLaundryService } from './admin-laundry.service';
import { LaundryOperationsService } from './laundry-operations.service';

@Module({
  imports: [DatabaseModule, SessionModule],
  controllers: [LaundryController, AdminLaundryController],
  providers: [
    LaundryService,
    AdminLaundryService,
    LaundryOperationsService,
    AuthorizationGuard,
  ],
  exports: [LaundryOperationsService],
})
export class LaundryModule {}
