import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';

import { type MeteringContext } from 'src/engine/core-modules/metered-llm/types/metered-llm.types';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import {
  createOpenRouterClient,
  OPENROUTER_CHAT_MODEL,
  OPENROUTER_WEB_SEARCH,
} from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { BrightDataBillingService } from 'src/engine/core-modules/bright-data/services/ludicrous/bright-data-billing.service';
import { BrightDataSerpService } from 'src/engine/core-modules/bright-data/services/bright-data-serp.service';
import { toOpenAiJsonSchemaResponseFormat } from 'src/engine/core-modules/llm-chat-model/utils/to-openai-json-schema-format.util';
import {
  COMPANY_NEWS_DEVELOPER_PROMPT,
  buildCompanyNewsUserPrompt,
} from '../prompts/company-news.prompt';
import {
  companyNewsFetchRecordSchema,
  companyNewsLlmResultSchema,
  companyNewsSourceSchema,
  companyNewsStorageSchema,
  type CompanyNewsItem,
  type CompanyNewsLlmResult,
  type CompanyNewsSource,
  type CompanyNewsStorage,
} from '../schemas/company-news.schema';
import {
  buildCompanyNewsSearchQuery,
  mapBrightDataNewsToCompanyNewsResult,
} from '../utils/map-bright-data-news-to-company-news.util';
import { OrgChartS3Service } from './orgchart-s3.service';

const DEFAULT_COMPANY_NEWS_SOURCE: CompanyNewsSource = 'bright_data';

@Injectable()
export class OrgChartCompanyNewsService {
  private readonly logger = new Logger(OrgChartCompanyNewsService.name);

  constructor(
    private readonly orgChartS3Service: OrgChartS3Service,
    private readonly brightDataSerpService: BrightDataSerpService,
    private readonly brightDataBillingService: BrightDataBillingService,
    private readonly meteredLlmService: MeteredLlmService,
  ) {}

  private createLlmClient(): OpenAI {
    if (!process.env.OPENROUTER_API_KEY?.trim()) {
      throw new HttpException(
        'OpenRouter API key is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return createOpenRouterClient();
  }

  async getStoredCompanyNews(
    companyId: string,
  ): Promise<CompanyNewsStorage | null> {
    const raw = await this.orgChartS3Service.getCompanyNews(companyId);
    if (!raw) {
      return null;
    }
    return companyNewsStorageSchema.parse(raw);
  }

  async fetchAndStoreCompanyNews(input: {
    companyId: string;
    companyName: string;
    location?: string;
    source?: CompanyNewsSource;
    workspaceId: string;
    userWorkspaceId?: string | null;
  }): Promise<CompanyNewsStorage> {
    const companyId = input.companyId.trim();
    const companyName = input.companyName.trim() || companyId;
    const location = input.location?.trim();
    const source = this.resolveSource(input.source);
    const { workspaceId } = input;

    this.logger.log(
      `Fetching company news for companyId=${companyId} companyName="${companyName}" location="${location ?? ''}" source=${source}`,
    );

    if (source === 'bright_data') {
      await this.brightDataBillingService.validateCreditsOrThrow(workspaceId);
    }

    const { result: llmResult, source: usedSource } =
      await this.fetchCompanyNews({
        companyName,
        location,
        source,
        metering: {
          workspaceId,
          feature: 'AI_BACKGROUND',
          userWorkspaceId: input.userWorkspaceId,
          resourceId: companyId,
        },
      });
    const fetchedAt = new Date().toISOString();
    const fetchRecord = companyNewsFetchRecordSchema.parse({
      fetchedAt,
      source: usedSource,
      result: llmResult,
    });

    const existing = await this.getStoredCompanyNews(companyId);
    const nextStorage = companyNewsStorageSchema.parse({
      companyId,
      companyName,
      location: location || llmResult.location || existing?.location,
      updatedAt: fetchedAt,
      fetches: [...(existing?.fetches ?? []), fetchRecord],
    });

    await this.orgChartS3Service.saveCompanyNews(companyId, nextStorage);

    // The model call is charged as it is made; only the news search is left
    if (usedSource === 'bright_data') {
      await this.brightDataBillingService.billSerpRequest({
        workspaceId,
        resourceContext: 'company_news',
        resourceId: companyId,
        userWorkspaceId: input.userWorkspaceId,
      });
    }

    this.logger.log(
      `Saved company news to S3 for companyId=${companyId} fetchCount=${nextStorage.fetches.length} source=${usedSource}`,
    );

    return nextStorage;
  }

  mergeNewsItemsFromStorage(
    storage: CompanyNewsStorage | null | undefined,
  ): Array<CompanyNewsItem & { fetchedAt: string }> {
    if (!storage?.fetches?.length) {
      return [];
    }

    const byUrl = new Map<string, CompanyNewsItem & { fetchedAt: string }>();
    const orderedFetches = [...storage.fetches].sort((a, b) =>
      b.fetchedAt.localeCompare(a.fetchedAt),
    );

    for (const fetchRecord of orderedFetches) {
      for (const item of fetchRecord.result.news_items) {
        const url = item.url.trim();
        if (!url || byUrl.has(url)) {
          continue;
        }
        byUrl.set(url, {
          ...item,
          fetchedAt: fetchRecord.fetchedAt,
        });
      }
    }

    return Array.from(byUrl.values());
  }

  private resolveSource(source?: CompanyNewsSource): CompanyNewsSource {
    if (source !== undefined) {
      return companyNewsSourceSchema.parse(source);
    }

    return DEFAULT_COMPANY_NEWS_SOURCE;
  }

  private async fetchCompanyNews(input: {
    companyName: string;
    location?: string;
    source: CompanyNewsSource;
    metering: MeteringContext;
  }): Promise<{ result: CompanyNewsLlmResult; source: CompanyNewsSource }> {
    if (input.source === 'bright_data') {
      if (!this.brightDataSerpService.isGoogleNewsConfigured()) {
        this.logger.warn(
          'Bright Data SERP is not configured; falling back to OpenAI web search for company news',
        );

        return {
          result: await this.fetchCompanyNewsFromLlm(input),
          source: 'openai',
        };
      }

      try {
        return {
          result: await this.fetchCompanyNewsFromBrightData(input),
          source: 'bright_data',
        };
      } catch (error) {
        this.logger.warn(
          `Bright Data company news failed, falling back to OpenAI: ${error instanceof Error ? error.message : String(error)}`,
        );

        return {
          result: await this.fetchCompanyNewsFromLlm(input),
          source: 'openai',
        };
      }
    }

    return {
      result: await this.fetchCompanyNewsFromLlm(input),
      source: 'openai',
    };
  }

  private async fetchCompanyNewsFromBrightData(input: {
    companyName: string;
    location?: string;
  }): Promise<CompanyNewsLlmResult> {
    const query = buildCompanyNewsSearchQuery(input);
    const serp = await this.brightDataSerpService.requestGoogleNewsJson(query);
    const mapped = mapBrightDataNewsToCompanyNewsResult({
      companyName: input.companyName,
      location: input.location,
      serp,
    });

    this.logger.log(
      `Company news Bright Data returned ${mapped.news_items.length} items for "${mapped.company_name}"`,
    );

    return mapped;
  }

  private async fetchCompanyNewsFromLlm(input: {
    companyName: string;
    location?: string;
    metering: MeteringContext;
  }): Promise<CompanyNewsLlmResult> {
    const openai = this.createLlmClient();
    const userPrompt = buildCompanyNewsUserPrompt(input);

    const completion = await this.meteredLlmService.openAiChatCompletion(
      input.metering,
      openai,
      {
        model: OPENROUTER_CHAT_MODEL,
        ...OPENROUTER_WEB_SEARCH,
        messages: [
          { role: 'system', content: COMPANY_NEWS_DEVELOPER_PROMPT },
          { role: 'user', content: userPrompt },
        ],
        response_format: toOpenAiJsonSchemaResponseFormat(
          companyNewsLlmResultSchema,
          'company_news',
        ),
      },
    );

    const outputText = completion.choices[0]?.message?.content;
    if (!outputText?.trim()) {
      throw new HttpException(
        'Empty response received from company news search',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const parsed = companyNewsLlmResultSchema.parse(
      this.parseJson(outputText),
    ) as CompanyNewsLlmResult;

    // The strict schema lets the model pad the list with blank entries
    parsed.news_items = parsed.news_items.filter(
      (item) => item.summary.trim() !== '' && item.url.trim() !== '',
    );

    this.logger.log(
      `Company news LLM returned ${parsed.news_items.length} items for "${parsed.company_name}"`,
    );

    return parsed;
  }

  private parseJson(content: string): unknown {
    const cleaned = content
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(cleaned) as unknown;
  }
}
