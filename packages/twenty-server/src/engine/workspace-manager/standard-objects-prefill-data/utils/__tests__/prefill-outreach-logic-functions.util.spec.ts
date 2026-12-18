import { getOutreachLogicFunctionDefinitions } from 'src/engine/workspace-manager/standard-objects-prefill-data/utils/prefill-outreach-logic-functions.util';

describe('getOutreachLogicFunctionDefinitions', () => {
  it('exposes the local-business city-coverage functions as AI tools', () => {
    const definitions = getOutreachLogicFunctionDefinitions('workspace-id');

    const plan = definitions.find(
      (definition) =>
        definition.name === 'plan-local-business-city-coverage',
    );
    const fetch = definitions.find(
      (definition) =>
        definition.name === 'fetch-and-upsert-local-businesses',
    );

    expect(plan?.toolTriggerSettings?.inputSchema).toBeDefined();
    expect(fetch?.toolTriggerSettings?.inputSchema).toBeDefined();
  });
});
