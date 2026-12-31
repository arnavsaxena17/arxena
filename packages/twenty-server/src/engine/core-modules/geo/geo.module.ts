import { Module } from '@nestjs/common';

import { ClickHouseService } from 'src/database/clickHouse/clickHouse.service';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { OrgChartClientIpModule } from 'src/engine/core-modules/org-chart/org-chart-client-ip.module';
import { ClientGeoResolutionService } from 'src/engine/core-modules/geo/client-geo-resolution.service';
import { IpCompanyResolutionService } from 'src/engine/core-modules/geo/ip-company-resolution.service';
import { IpInfoGeoService } from 'src/engine/core-modules/geo/ip-info-geo.service';
import { RapidApiIpResolverService } from 'src/engine/core-modules/geo/rapid-api-ip-resolver.service';
import { VisitorCompanyResolutionController } from 'src/engine/core-modules/geo/visitor-company-resolution.controller';
import { VisitorCompanyResolutionService } from 'src/engine/core-modules/geo/visitor-company-resolution.service';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

@Module({
  imports: [OrgChartClientIpModule, TokenModule, WorkspaceCacheStorageModule],
  providers: [
    ClickHouseService,
    IpInfoGeoService,
    ClientGeoResolutionService,
    IpCompanyResolutionService,
    RapidApiIpResolverService,
    VisitorCompanyResolutionService,
  ],
  controllers: [VisitorCompanyResolutionController],
  exports: [
    ClickHouseService,
    IpInfoGeoService,
    ClientGeoResolutionService,
    IpCompanyResolutionService,
    RapidApiIpResolverService,
    VisitorCompanyResolutionService,
  ],
})
export class GeoModule {}
