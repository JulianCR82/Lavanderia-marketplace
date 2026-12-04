import { Transform } from 'class-transformer';
import {
  Equals,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

const normalizeText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.normalize('NFC').trim() : value;

export class RegisterLaundryDto {
  @Transform(normalizeText)
  @IsString()
  @Length(2, 120)
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u)
  name!: string;

  @Transform(normalizeText)
  @IsString()
  @Length(5, 200)
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u)
  address!: string;

  @Transform(normalizeText)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(/^[^\p{Cc}\p{Cf}]*$/u)
  addressComplement?: string;

  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const digits = value.replace(/[ ()-]/g, '');
    return /^\d{10}$/.test(digits) ? `+57${digits}` : digits;
  })
  @IsString()
  @Matches(/^\+57[1-9]\d{9}$/)
  contactPhone!: string;

  @Equals(true)
  confirmExclusiveWork!: boolean;
}
