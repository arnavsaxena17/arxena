import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { BrightDataSerpService } from 'src/engine/core-modules/bright-data/services/bright-data-serp.service';
import {
  findGstNumbers,
  isValidGstNumber,
} from 'src/engine/core-modules/service-agreement/utils/gst-number.util';

const ATTESTR_GSTIN_SEARCH_URL =
  'https://api.attestr.com/api/v1/public/corpx/gstin/search';
const LOOKUP_TIMEOUT_MS = 15_000;
const MAX_MATCHES = 8;
const MAX_LEGAL_NAME_LENGTH = 200;

type AttestrRecord = {
  gstin?: string;
  active?: boolean;
  legalName?: string;
  tradeName?: string;
  primaryAddress?: Record<string, string | null | undefined>;
};

export type CompanyDetailsMatch = {
  legalName: string | null;
  tradeName: string | null;
  gstNumber: string;
  address: string | null;
};

export type CompanyDetailsLookup =
  | { source: 'gst_register'; matches: CompanyDetailsMatch[]; total: number }
  | {
      source: 'web_search';
      results: Array<{ title: string; text: string; gstNumbers: string[] }>;
    };

const formatAddress = (
  address: AttestrRecord['primaryAddress'],
): string | null =>
  [
    'floor',
    'building',
    'buildingName',
    'street',
    'locality',
    'city',
    'district',
    'state',
    'zip',
  ]
    .map((part) => address?.[part]?.trim())
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(', ') || null;

// Finds a company's GST number and registered address from its legal name. The
// GST register when a token is set, otherwise Google results, which the client
// has to confirm either way.
@Injectable()
export class CompanyDetailsLookupService {
  private readonly logger = new Logger(CompanyDetailsLookupService.name);

  constructor(private readonly brightDataSerpService: BrightDataSerpService) {}

  async find(
    legalName: string,
    location: string | null,
  ): Promise<CompanyDetailsLookup> {
    const token = process.env.ATTESTR_AUTH_TOKEN?.trim();

    if (token) {
      try {
        return await this.searchRegister(legalName, location, token);
      } catch (error) {
        this.logger.warn(
          `GST register search failed, using web search: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return this.searchWeb(legalName, location);
  }

  private async searchRegister(
    legalName: string,
    location: string | null,
    token: string,
  ): Promise<CompanyDetailsLookup> {
    const { data } = await axios.post<{ records?: AttestrRecord[] }>(
      process.env.ATTESTR_GSTIN_SEARCH_URL?.trim() || ATTESTR_GSTIN_SEARCH_URL,
      { legalName: legalName.slice(0, MAX_LEGAL_NAME_LENGTH) },
      {
        headers: { Authorization: `Basic ${token}` },
        timeout: LOOKUP_TIMEOUT_MS,
      },
    );
    const matches = (data.records ?? []).flatMap(
      ({ gstin, active, primaryAddress, ...record }) =>
        active && gstin && isValidGstNumber(gstin)
          ? [
              {
                legalName: record.legalName ?? null,
                tradeName: record.tradeName ?? null,
                gstNumber: gstin,
                address: formatAddress(primaryAddress),
              },
            ]
          : [],
    );
    const place = location?.trim().toLowerCase();
    const isNearby = ({ address }: CompanyDetailsMatch) =>
      place && address?.toLowerCase().includes(place) ? 1 : 0;

    return {
      source: 'gst_register',
      total: matches.length,
      matches: matches
        .sort((first, second) => isNearby(second) - isNearby(first))
        .slice(0, MAX_MATCHES),
    };
  }

  private async searchWeb(
    legalName: string,
    location: string | null,
  ): Promise<CompanyDetailsLookup> {
    const { items } = await this.brightDataSerpService.searchGoogle(
      [
        `"${legalName.replace(/"/g, '')}"`,
        'GST number registered address',
        location,
      ]
        .filter(Boolean)
        .join(' '),
      { limit: MAX_MATCHES, country: 'in' },
    );

    return {
      source: 'web_search',
      results: items.map(({ title, snippet = '' }) => ({
        title,
        text: snippet,
        gstNumbers: findGstNumbers(`${title} ${snippet}`),
      })),
    };
  }
}
