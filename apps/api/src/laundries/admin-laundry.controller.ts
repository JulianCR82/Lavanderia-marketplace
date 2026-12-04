import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { AuthorizationGuard } from '../auth/authorization.guard';
import { RequirePlatformRole } from '../auth/authorization.decorator';
import { CurrentSession } from '../sessions/session.guard';
import type { SessionContext } from '../sessions/session.types';
import { LaundryExceptionFilter } from './laundry-exception.filter';
import {
  AdminLaundryPageDto,
  ChangeLaundryStatusDto,
  LaundryHistoryPageDto,
} from './admin-laundry.dto';
import { AdminLaundryService } from './admin-laundry.service';

@Controller('admin/laundries')
@UseGuards(AuthorizationGuard)
@RequirePlatformRole()
@UseFilters(LaundryExceptionFilter)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class AdminLaundryController {
  constructor(private readonly laundries: AdminLaundryService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() input: AdminLaundryPageDto) {
    return this.laundries.list(input);
  }

  @Get(':laundryId')
  @Header('Cache-Control', 'no-store')
  details(@Param('laundryId', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.laundries.details(id);
  }

  @Get(':laundryId/status-history')
  @Header('Cache-Control', 'no-store')
  history(
    @Param('laundryId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() input: LaundryHistoryPageDto,
  ) {
    return this.laundries.history(id, input.cursor);
  }

  @Patch(':laundryId/operating-status')
  @Header('Cache-Control', 'no-store')
  changeStatus(
    @CurrentSession() context: SessionContext,
    @Param('laundryId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() input: ChangeLaundryStatusDto,
  ) {
    return this.laundries.changeStatus(context, id, input);
  }
}
