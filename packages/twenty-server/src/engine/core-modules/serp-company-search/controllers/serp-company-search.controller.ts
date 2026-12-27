import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { Request } from 'express';
import { getCountryCodeFromCdnHeaders } from 'twenty-shared';

import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { SerpCompanySearchService } from 'src/engine/core-modules/serp-company-search/services/serp-company-search.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';

@Controller('serp-company-search')
@UseGuards(JwtAuthGuard)
export class SerpCompanySearchController {
  constructor(
    private readonly serpCompanySearchService: SerpCompanySearchService,
  ) {}

  @Get('resolve-company-url')
  async resolveCompanyUrl(
    @Req() req: Request,
    @Query('companyName') companyName: string,
  ) {
    const normalizedCompanyName = companyName?.trim();
    if (!normalizedCompanyName) {
      throw new HttpException(
        'Query parameter "companyName" is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const country = this.extractCountryFromRequest(req);

      return await this.serpCompanySearchService.resolveLinkedinCompanyUrl({
        companyName: normalizedCompanyName,
        country,
      });
    } catch (error) {
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'LinkedIn company URL resolution failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get('resolve-company-website-domain')
  async resolveCompanyWebsiteDomain(
    @Req() req: Request,
    @Query('companyName') companyName: string,
    @AuthWorkspace() workspace: WorkspaceEntity,
  ) {
    const normalizedCompanyName = companyName?.trim();
    if (!normalizedCompanyName) {
      throw new HttpException(
        'Query parameter "companyName" is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const country = this.extractCountryFromRequest(req);

      return await this.serpCompanySearchService.resolveCompanyWebsiteDomain({
        companyName: normalizedCompanyName,
        country,
        workspaceId: workspace.id,
      });
    } catch (error) {
      throw new HttpException(
        error instanceof Error
          ? error.message
          : 'Company website domain resolution failed',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private extractCountryFromRequest(req: Request): string {
    return (
      getCountryCodeFromCdnHeaders((headerName) => req.headers[headerName])
        ?.countryCode ?? 'IN'
    );
  }
}
