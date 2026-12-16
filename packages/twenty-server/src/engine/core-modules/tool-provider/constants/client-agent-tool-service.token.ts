// Injection token for the client agent's tool service. The service needs the
// client-agent module, which reaches back into ToolProviderModule through
// AiChatModule, so it is provided by a @Global() module and consumed here
// through @Optional() @Inject.
export const CLIENT_AGENT_TOOL_SERVICE_TOKEN = Symbol(
  'CLIENT_AGENT_TOOL_SERVICE_TOKEN',
);
