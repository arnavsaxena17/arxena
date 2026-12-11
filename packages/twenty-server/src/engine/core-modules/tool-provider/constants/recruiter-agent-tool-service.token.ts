// Injection token for the recruiter agent's tool service. The service needs
// the WhatsApp and candidate-chat modules, which reach back into
// ToolProviderModule through AiChatModule, so it is provided by a @Global()
// module and consumed here through @Optional() @Inject.
export const RECRUITER_AGENT_TOOL_SERVICE_TOKEN = Symbol(
  'RECRUITER_AGENT_TOOL_SERVICE_TOKEN',
);
