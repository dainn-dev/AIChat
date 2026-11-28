import { Controller, Get, Header, Query } from '@nestjs/common';
import { renderDeleteAccountPage, renderPrivacyPolicy } from './privacy-policy';

/** Public legal pages linked from the Google Play listing. `?lang=en` for English. */
@Controller('legal')
export class LegalController {
  @Get('privacy')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  privacy(@Query('lang') lang?: string): string {
    return renderPrivacyPolicy(lang === 'en' ? 'en' : 'vi');
  }

  @Get('delete-account')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  deleteAccount(@Query('lang') lang?: string): string {
    return renderDeleteAccountPage(lang === 'en' ? 'en' : 'vi');
  }
}
