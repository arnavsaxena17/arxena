import { Injectable } from '@nestjs/common';

import { ArxWebSearchService } from 'src/engine/core-modules/arx-web-search/arx-web-search.service';
import { BrightDataBusinessSearchService } from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import { BrightDataSerpService } from 'src/engine/core-modules/bright-data/services/bright-data-serp.service';
import { buildBrightDataSearchTools } from 'src/engine/core-modules/sourcing/search-tools/bright-data-search.tools';
import { buildGoogleSearchTools } from 'src/engine/core-modules/sourcing/search-tools/google-search.tools';
import { type NativeSearchTool } from 'src/engine/core-modules/sourcing/search-tools/native-search-tool.type';
import { buildNaukriSearchTools } from 'src/engine/core-modules/sourcing/search-tools/naukri-search.tools';
import { runSearchTool } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import { buildWebSearchTools } from 'src/engine/core-modules/sourcing/search-tools/web-search.tools';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

// The search tools defined here rather than in arxena-tools/library: Bright
// Data, Naukri, Google and the LLM web search. LinkedIn and Harvest live in
// the library and run through the same runSearchTool.
@Injectable()
export class SourcingSearchToolsService {
  private readonly definitions: NativeSearchTool[];

  constructor(
    private readonly sourcingService: SourcingService,
    brightDataBusinessSearchService: BrightDataBusinessSearchService,
    brightDataSerpService: BrightDataSerpService,
    arxWebSearchService: ArxWebSearchService,
    naukriSource: NaukriSource,
  ) {
    this.definitions = [
      ...buildNaukriSearchTools(naukriSource),
      ...buildBrightDataSearchTools(brightDataBusinessSearchService),
      ...buildGoogleSearchTools(brightDataSerpService),
      ...buildWebSearchTools(arxWebSearchService),
    ];
  }

  // By name; only tools whose provider is set up
  listConfigured(): Map<string, Tool> {
    return new Map(
      this.definitions
        .filter((definition) => definition.isConfigured())
        .map((definition) => [definition.name, this.toTool(definition)]),
    );
  }

  private toTool(definition: NativeSearchTool): Tool {
    return {
      description: definition.description,
      inputSchema: definition.inputSchema,
      execute: (parameters, context) =>
        runSearchTool({
          definition,
          parameters,
          context,
          sourcingService: this.sourcingService,
        }),
    };
  }
}
