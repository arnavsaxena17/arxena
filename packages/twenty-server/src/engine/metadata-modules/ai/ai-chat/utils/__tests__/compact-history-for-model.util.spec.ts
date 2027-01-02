import { type ModelMessage } from 'ai';

import { compactHistoryForModel } from 'src/engine/metadata-modules/ai/ai-chat/utils/compact-history-for-model.util';

const SOURCING = [
  '# Sourcing',
  'Always-on overview of how sourcing works.',
  '<!-- skill-section:people -->',
  '## People',
  'People search rules.',
  '<!-- skill-section:people-by-company -->',
  '## People by company',
  'Role at named companies.',
].join('\n');

const skillCatalog = [{ name: 'sourcing', content: SOURCING }];

const loadSkillsCall = (id: string, sections: string[]): ModelMessage => ({
  role: 'assistant',
  content: [
    { type: 'reasoning', text: `thinking about ${id}` },
    {
      type: 'tool-call',
      toolCallId: id,
      toolName: 'load_skills',
      input: { skillNames: ['sourcing'], sections },
    },
  ],
});

const loadSkillsResult = (id: string, content: string): ModelMessage => ({
  role: 'tool',
  content: [
    {
      type: 'tool-result',
      toolCallId: id,
      toolName: 'load_skills',
      output: {
        type: 'json',
        value: { skills: [{ name: 'sourcing', content }], message: 'ok' },
      },
    },
  ],
});

const executeCall = (id: string, toolName: string): ModelMessage => ({
  role: 'assistant',
  content: [
    { type: 'reasoning', text: 'deciding' },
    {
      type: 'tool-call',
      toolCallId: id,
      toolName: 'execute_tool',
      input: { toolName, arguments: {} },
    },
  ],
});

const skillContent = (output: unknown): string =>
  (output as { value: { skills: Array<{ content: string }> } }).value.skills[0]
    .content;

describe('compactHistoryForModel', () => {
  it('should keep reasoning only on the last assistant message', () => {
    const { messages, stats } = compactHistoryForModel({
      messages: [
        { role: 'user', content: 'find nephrologists' },
        executeCall('a', 'read_project_people'),
        executeCall('b', 'find_people_by_company'),
      ],
      skillCatalog,
    });

    const reasoningCounts = messages.map((message) =>
      Array.isArray(message.content)
        ? message.content.filter((part) => part.type === 'reasoning').length
        : 0,
    );

    expect(reasoningCounts).toEqual([0, 0, 1]);
    expect(stats.reasoningPartsDropped).toBe(1);
  });

  it('should drop a routing-only section once a tool ran after it', () => {
    const loaded = [
      '# Sourcing\nAlways-on overview of how sourcing works.',
      '## People by company\nRole at named companies.',
    ].join('\n\n');
    const { messages } = compactHistoryForModel({
      messages: [
        loadSkillsCall('load', ['people-by-company']),
        loadSkillsResult('load', loaded),
        executeCall('run', 'find_people_by_company'),
      ],
      skillCatalog,
    });

    const content = skillContent(
      (messages[1].content as Array<{ output: unknown }>)[0].output,
    );

    expect(content).toContain('Role at named companies.');
    expect(content).not.toContain('Prospects you sell to.');
  });

  it('should keep a routing section while the plan is still being set', () => {
    const loaded = '# Sourcing\nAlways-on overview of how sourcing works.';
    const { messages } = compactHistoryForModel({
      messages: [loadSkillsCall('load', []), loadSkillsResult('load', loaded)],
      skillCatalog,
    });

    expect(
      skillContent(
        (messages[1].content as Array<{ output: unknown }>)[0].output,
      ),
    ).toBe(loaded);
  });

  it('should keep only the later copy of a section loaded twice', () => {
    const first =
      '# Sourcing\nAlways-on overview of how sourcing works.\n\n## People\nPeople search rules.';
    const second =
      '# Sourcing\nAlways-on overview of how sourcing works.\n\n## People\nPeople search rules.\n\n## People by company\nRole at named companies.';
    const { messages, stats } = compactHistoryForModel({
      messages: [
        loadSkillsCall('one', ['people']),
        loadSkillsResult('one', first),
        loadSkillsCall('two', ['people', 'people-by-company']),
        loadSkillsResult('two', second),
      ],
      skillCatalog,
    });

    const firstContent = skillContent(
      (messages[1].content as Array<{ output: unknown }>)[0].output,
    );

    expect(firstContent).not.toContain('People search rules.');
    expect(firstContent).not.toContain('Always-on overview');
    expect(
      skillContent(
        (messages[3].content as Array<{ output: unknown }>)[0].output,
      ),
    ).toBe(second);
    expect(stats.skillSectionsDropped).toBe(2);
  });

  it('should replace a copy loaded before the skill was edited', () => {
    const contentsAfter = (loadedContents: string[], current: string) => {
      const { messages, stats } = compactHistoryForModel({
        messages: loadedContents.map((content, index) =>
          loadSkillsResult(`load-${index}`, content),
        ),
        skillCatalog: [{ name: 'sourcing', content: current }],
      });

      return {
        refreshed: stats.skillsRefreshed,
        contents: messages.map((message) =>
          skillContent(
            (message.content as Array<{ output: unknown }>)[0].output,
          ),
        ),
      };
    };

    expect(contentsAfter(['Old rule.'], 'New rule.')).toEqual({
      refreshed: 1,
      contents: ['New rule.'],
    });

    // Up to date, with the note load_skills adds after the text
    expect(contentsAfter(['New rule.\n\nNote.'], 'New rule.')).toEqual({
      refreshed: 0,
      contents: ['New rule.\n\nNote.'],
    });

    // Loaded again since the edit: only the later copy carries the text
    const reloaded = contentsAfter(['Old rule.', 'New rule.'], 'New rule.');

    expect(reloaded.contents[0]).not.toContain('rule.');
    expect(reloaded.contents[1]).toBe('New rule.');

    // A copy of some sections only is not widened to the whole skill
    expect(contentsAfter(['Old section.'], SOURCING).refreshed).toBe(0);
  });

  it('should keep schemas of tools that were called and shrink the rest', () => {
    const { messages, stats } = compactHistoryForModel({
      messages: [
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'learn',
              toolName: 'learn_tools',
              output: {
                type: 'json',
                value: {
                  tools: [
                    {
                      name: 'find_people_by_company',
                      description: 'Find people. Long description.',
                      inputSchema: { type: 'object' },
                    },
                    {
                      name: 'google_serp_search',
                      description: 'Search Google. Returns organic results.',
                      inputShape: 'query: string',
                    },
                  ],
                },
              },
            },
          ],
        },
        executeCall('run', 'find_people_by_company'),
      ],
      skillCatalog,
    });

    const tools = (
      messages[0].content as unknown as Array<{
        output: { value: { tools: Array<Record<string, unknown>> } };
      }>
    )[0].output.value.tools;

    expect(tools[0]).toHaveProperty('inputSchema');
    expect(tools[1]).toEqual({
      name: 'google_serp_search',
      description: 'Search Google.',
      schemaOmitted:
        'Not called yet; call learn_tools for this tool before using it.',
    });
    expect(stats.toolSchemasDropped).toBe(1);
  });

  it('should keep only tool names in catalog results from earlier requests', () => {
    const catalogResult = (id: string): ModelMessage => ({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: id,
          toolName: 'get_tool_catalog',
          output: {
            type: 'json',
            value: {
              catalog: {
                RECRUITER: [
                  { name: 'message_client', description: 'Write to a client.' },
                ],
              },
              message: 'Showing 1 of 1 matching tool(s).',
            },
          },
        },
      ],
    });
    const { messages, stats } = compactHistoryForModel({
      messages: [
        { role: 'user', content: 'message the client' },
        catalogResult('old'),
        { role: 'user', content: 'and the other one' },
        catalogResult('current'),
      ],
      skillCatalog,
    });

    expect(messages[1].content).toEqual([
      expect.objectContaining({
        output: {
          type: 'json',
          value: {
            catalog: { RECRUITER: ['message_client'] },
            message: 'Showing 1 of 1 matching tool(s).',
          },
        },
      }),
    ]);
    expect(messages[3]).toEqual(catalogResult('current'));
    expect(stats.catalogResultsTrimmed).toBe(1);
  });

  it('should leave a history with nothing to drop unchanged', () => {
    const history: ModelMessage[] = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    ];

    expect(
      compactHistoryForModel({ messages: history, skillCatalog }).messages,
    ).toEqual(history);
  });
});
