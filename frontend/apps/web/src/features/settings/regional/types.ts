import type { NumberFormatStyle, RegionalSettingsDto } from '@/types/auth';

/** The values the language & region screen may offer (the server's RegionalCatalog). */
export interface RegionalChoicesDto {
  locales: string[];
  /** ISO 3166-1 alpha-2. */
  countries: string[];
  /** ISO 4217. */
  currencies: string[];
  dateFormats: string[];
  timeFormats: RegionalSettingsDto['timeFormat'][];
  numberFormats: NumberFormatStyle[];
  currencyDisplays: RegionalSettingsDto['currencyDisplay'][];
  maxCurrencyDecimals: number;
  maxWeekendDays: number;
}

/** `GET /settings/regional`. */
export interface RegionalDto {
  settings: RegionalSettingsDto;
  choices: RegionalChoicesDto;
}
