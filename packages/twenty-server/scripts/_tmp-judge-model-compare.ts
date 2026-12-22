// Scratch: re-judge one project's People-tab rows with two models and diff.
// Usage: npx tsx scripts/_tmp-judge-model-compare.ts <projectId> <briefThreadId> <outFile>
import { execSync } from 'child_process';
import { writeFileSync } from 'fs';

import { AiFilterEngineService } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-engine.service';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import { SourcingJudgeService } from 'src/engine/core-modules/judge/sourcing-judge.service';
import { resolveSourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

const WORKSPACE = '91a39322-7e06-4547-89a0-dfd00c2dec21';
const [projectId, briefThreadId, outFile] = process.argv.slice(2);
const GEMINI = process.env.COMPARE_MODEL ?? 'google/gemini-3.8-flash';

const redisGet = (key: string) =>
  JSON.parse(execSync(`redis-cli get ${key}`, { maxBuffer: 1 << 28 }).toString());

const build = (model?: string) => {
  const decisions = new DecisionsService({
    get: (key: string) => process.env[key],
  } as never);
  const engine = new AiFilterEngineService(decisions);

  // The engine only routes deepseek/* to OpenRouter; send any slug there
  const anyEngine = engine as unknown as Record<string, unknown>;
  const original = anyEngine.getChatClient as (m: string) => unknown;

  anyEngine.getChatClient = function (this: Record<string, unknown>, m: string) {
    return m.includes('/')
      ? (this.getOpenRouterClient as () => unknown).call(this)
      : original.call(this, m);
  };

  const judge = new JudgeService(engine);

  if (model !== undefined) {
    const stage = judge.judgeStage.bind(judge);

    judge.judgeStage = (rows, spec) => stage(rows, { ...spec, model });
  }

  return new SourcingJudgeService(judge);
};

const main = async () => {
  const ledger = redisGet(
    `engine:outreach-command:sourcing-ledger:${WORKSPACE}:${projectId}`,
  );
  const brief = ledger
    .filter((e: { kind: string; threadId?: string }) => e.kind === 'brief' && e.threadId === briefThreadId)
    .pop();
  const spec = resolveSourcingSpec(brief);
  const tab = redisGet(`engine:outreach-command:gtm-people:${WORKSPACE}:${projectId}`).people;

  const toRow = (r: Record<string, any>) => ({
    key: r.id,
    id: r.id,
    name: r.name,
    title: r.title ?? '',
    companyName: r.companyName ?? '',
    location: r.otherFields?.locationName ?? '',
    country: '',
    industry: r.otherFields?.industry ?? '',
    size: '',
    about: r.summary ?? '',
    linkedinUrl: '',
    email: r.email ?? '',
    domain: '',
    website: '',
    source: 'naukri',
    addedAt: '',
    otherFields: {},
  });

  const bySource = (source: string, outcome: string) =>
    tab.filter((r: any) => r.otherFields?.dataSource === source && r.otherFields?.fitmentOutcome === outcome);
  // Every Resdex unknown, a spread of Resdex fails, a spread of Hiring rows
  const pick = <T,>(rows: T[], n: number) => rows.filter((_, i) => i % Math.max(1, Math.floor(rows.length / n)) === 0).slice(0, n);
  const resdex = [...bySource('resdex_naukri', 'unknown'), ...pick(bySource('resdex_naukri', 'fail'), 60)];
  const hiring = pick(tab.filter((r: any) => r.otherFields?.dataSource === 'hiring_naukri'), 40);

  const runModel = async (label: string, model?: string) => {
    const service = build(model);
    const started = Date.now();
    const snapshot = await service.judgeRows({ entity: 'people', rows: resdex.map(toRow) as never, spec, request: brief.briefText ?? brief.who, stage: 'snapshot' });
    const profile = await service.judgeRows({ entity: 'people', rows: hiring.map(toRow) as never, spec, request: brief.briefText ?? brief.who, stage: 'profile' });

    console.log(`${label} done in ${Math.round((Date.now() - started) / 1000)}s`);

    return new Map([...snapshot, ...profile]);
  };

  const [jev, gemini] = await Promise.all([runModel('decisions'), runModel(GEMINI, GEMINI)]);
  const rows = [...resdex, ...hiring].map((r: any) => {
    const a: any = jev.get(r.id);
    const b: any = gemini.get(r.id);

    return {
      name: r.name,
      title: r.title,
      company: r.companyName,
      source: r.otherFields?.dataSource,
      years: r.otherFields?.inferredYearsExperience,
      jev: a?.outcome ?? 'none',
      jevScore: a?.score,
      jevReason: a?.reason,
      gemini: b?.outcome ?? 'none',
      geminiScore: b?.score,
      geminiReason: b?.reason,
    };
  });

  writeFileSync(outFile, JSON.stringify({ criteria: spec, rows }, null, 1));
  const tally = (key: 'jev' | 'gemini') =>
    rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [`${r.source}:${r[key]}`]: (acc[`${r.source}:${r[key]}`] ?? 0) + 1 }), {});

  console.log('jev', tally('jev'));
  console.log('gemini', tally('gemini'));
};

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
