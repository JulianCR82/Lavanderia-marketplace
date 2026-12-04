import { Transform } from 'class-transformer';
import {
  Equals,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { LAUNDRY_STATUSES, type LaundryStatus } from './laundry-status.types';

const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.normalize('NFC').trim() : value;

export class AdminLaundryPageDto {
  @IsOptional()
  @IsIn(LAUNDRY_STATUSES)
  status?: LaundryStatus;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(100)
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u)
  q?: string;

  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}

export class LaundryHistoryPageDto {
  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}

export class ChangeLaundryStatusDto {
  @IsIn(LAUNDRY_STATUSES)
  status!: LaundryStatus;

  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @Transform(text)
  @IsString()
  @Length(10, 500)
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u)
  reason!: string;

  @IsUUID('4')
  requestId!: string;

  @Equals(true)
  confirm!: boolean;
}
