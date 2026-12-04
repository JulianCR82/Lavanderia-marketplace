import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthorizationGuard } from '../auth/authorization.guard';
import {
  RequireCustomerAccount,
  RequireLaundryRole,
} from '../auth/authorization.decorator';
import { CurrentSession } from '../sessions/session.guard';
import { clientPlatform } from '../sessions/session.types';
import type { SessionContext } from '../sessions/session.types';
import { RegisterLaundryDto } from './laundry.dto';
import { LaundryService } from './laundry.service';
import { LaundryExceptionFilter } from './laundry-exception.filter';

/** US-002.01: identity, owner role and account conversion are always server-controlled. */
@Controller('laundries')
@UseFilters(LaundryExceptionFilter)
@UseGuards(AuthorizationGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class LaundryController {
  constructor(private readonly laundries: LaundryService) {}

  @Post()
  @RequireCustomerAccount()
  @Header('Cache-Control', 'no-store')
  register(
    @CurrentSession() context: SessionContext,
    @Body() input: RegisterLaundryDto,
    @Req() req: Request,
  ) {
    return this.laundries.register(
      context,
      input,
      clientPlatform(req.headers['x-client-platform']),
    );
  }

  @Get(':laundryId')
  @RequireLaundryRole('OWNER')
  @Header('Cache-Control', 'no-store')
  details(
    @CurrentSession() context: SessionContext,
    @Param('laundryId', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.laundries.details(context, id);
  }
}
