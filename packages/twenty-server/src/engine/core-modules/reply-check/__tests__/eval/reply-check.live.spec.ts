// Measures the reply check on labelled drafts with the real decision model.
// Skipped unless REPLY_CHECK_LIVE_EVAL=1, because it spends money:
//
//   REPLY_CHECK_LIVE_EVAL=1 npx jest reply-check.live --silent=false
//
// Every conversation is invented. `problem` is null for a draft that is fine.
import { buildPassthroughMeteredLlm } from 'src/engine/core-modules/metered-llm/__tests__/passthrough-metered-llm';
import { ReplyCheckService } from 'src/engine/core-modules/reply-check/reply-check.service';
import { type ReplyCheckTurn } from 'src/engine/core-modules/reply-check/types/reply-check.type';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

import golden from './replies.golden.json';

const describeLive =
  process.env.REPLY_CHECK_LIVE_EVAL === '1' ? describe : describe.skip;
const MIN_CAUGHT = 0.9;
const MAX_FALSE_ALARMS = 0.05;
const BATCH_SIZE = 8;

describeLive('reply check on labelled drafts', () => {
  it('should catch bad drafts and leave good ones alone', async () => {
    const service = new ReplyCheckService(
      new DecisionsService({
        get: (key: string) => process.env[key],
      } as never),
      buildPassthroughMeteredLlm(),
      { get: () => 'rewrite' } as never,
    );
    const results: { id: string; problem: string | null; flagged: boolean }[] =
      [];

    const measure = async ({
      id,
      problem,
      conversation,
      draft,
    }: (typeof golden)[number]) => {
      let flagged = false;

      await service.improve({
        workspaceId: 'eval',
        lane: id.startsWith('client') ? 'client' : 'candidate',
        draft,
        getConversation: () => conversation as ReplyCheckTurn[],
        // A second attempt is only asked for when the draft was flagged
        write: async () => {
          flagged = true;

          return '';
        },
      });
      results.push({ id, problem, flagged });
    };

    for (let start = 0; start < golden.length; start += BATCH_SIZE) {
      await Promise.all(golden.slice(start, start + BATCH_SIZE).map(measure));
    }

    const bad = results.filter(({ problem }) => problem !== null);
    const good = results.filter(({ problem }) => problem === null);
    const missed = bad.filter(({ flagged }) => !flagged);
    const falseAlarms = good.filter(({ flagged }) => flagged);

    console.log(
      JSON.stringify(
        {
          caught: `${bad.length - missed.length}/${bad.length}`,
          falseAlarms: `${falseAlarms.length}/${good.length}`,
          missed: missed.map(({ id, problem }) => `${id} (${problem})`),
          wronglyFlagged: falseAlarms.map(({ id }) => id),
        },
        null,
        2,
      ),
    );

    expect(1 - missed.length / bad.length).toBeGreaterThanOrEqual(MIN_CAUGHT);
    expect(falseAlarms.length / good.length).toBeLessThanOrEqual(
      MAX_FALSE_ALARMS,
    );
  }, 600_000);
});
