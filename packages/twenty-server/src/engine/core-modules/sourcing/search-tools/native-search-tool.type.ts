import { type SearchToolDefinition } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';

export type NativeSearchTool = SearchToolDefinition & {
  description: string;
  // A tool whose provider has no key or sandbox is not listed
  isConfigured: () => boolean;
};
