// Scratch: Jev alone vs Gemini (twice) on tab rows, with Jev's raw probabilities.
import { AsyncLocalStorage } from 'async_hooks';
import { execSync } from 'child_process';
import { writeFileSync } from 'fs';

import { AiFilterEngineService } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-engine.service';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import { SourcingJudgeService, toSourcingJudgeSubject } from 'src/engine/core-modules/judge/sourcing-judge.service';
import { resolveSourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

const KEY = '91a39322-7e06-4547-89a0-dfd00c2dec21:ea8b84a7-b0a3-44fb-bead-fe5e99d19f34';
const [outFile, nFail, nPass, nUnknown] = process.argv.slice(2);
const redisGet = (key: string) => { const v = JSON.parse(execSync(`redis-cli get ${key}`, { maxBuffer: 1 << 29 }).toString()); return v.data ?? v; };

let seed = Number(process.env.SEED ?? 7);
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const sample = <T,>(rows: T[], n: number) => rows.map((r) => [rand(), r] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);

const run = async (model: string | undefined, batchSize: number, subjects: any[], spec: any, request: string) => {
  const store = new AsyncLocalStorage<{ ids: string[] }>();
  const raw: Record<string, any> = {};
  let costUsd = 0, inTok = 0, outTok = 0, stats: any;
  const decisions: any = new DecisionsService({ get: (k: string) => process.env[k] } as never);
  const evaluate = decisions.evaluate.bind(decisions);
  decisions.evaluate = async (req: any) => {
    const res = await evaluate(req);
    costUsd += res.usage?.costUsd ?? 0; inTok += res.usage?.inputTokens ?? 0; outTok += res.usage?.outputTokens ?? 0;
    const ids = store.getStore()!.ids;
    for (const [q, a] of Object.entries(res.answers)) {
      const m = /^r(\d+)__(.*)$/.exec(q);
      const id = m ? ids[+m[1]] : ids[0];
      (raw[id] ??= {})[m ? m[2] : q] = a;
    }
    return res;
  };
  const engine: any = new AiFilterEngineService(decisions);
  const ask = engine.askDecisionsBatch.bind(engine);
  engine.askDecisionsBatch = (b: any[], s: any) => store.run({ ids: b.map((r) => r.id) }, () => ask(b, s));
  const judge: any = new JudgeService(engine);
  const stage = judge.judgeStage.bind(judge);
  judge.judgeStage = async (rows: any, s: any) => { const r = await stage(rows, { ...s, model, batchSize, ...(model === undefined && { withGrades: false }) }); stats = r.stats; return r; };
  const started = Date.now();
  const out = await new SourcingJudgeService(judge).judge({ entity: 'people', subjects, spec, request, stage: 'snapshot' });
  const seconds = (Date.now() - started) / 1000;
  const summary = { model: model ?? 'jev', engine: stats?.engine, batchSize, seconds, calls: stats?.calls, retried: stats?.retriedRecords, inTok: inTok || stats?.inputTokens, outTok: outTok || stats?.outputTokens, costUsd, answered: out.size };
  console.log(JSON.stringify(summary));
  return { out, raw, summary };
};

const main = async () => {
  const events = redisGet(`engine:outreach-command:sourcing-ledger:${KEY}`);
  const list = Array.isArray(events) ? events : events.events;
  const brief = list.filter((e: any) => e.kind === 'brief').pop();
  const spec = resolveSourcingSpec(brief);
  const people = redisGet(`engine:outreach-command:gtm-people:${KEY}`).people.filter((r: any) => r.otherFields?.dataSource === 'resdex_naukri');
  const of = (o: string) => people.filter((r: any) => r.otherFields?.fitmentOutcome === o);
  const pop = { fail: of('fail').length, pass: of('pass').length, unknown: of('unknown').length };
  const rows = [...sample(of('fail'), +nFail), ...sample(of('pass'), +nPass), ...sample(of('unknown'), +nUnknown)] as any[];
  const subjects = rows.map((r) => ({
    ...toSourcingJudgeSubject({ key: r.id, name: r.name, title: r.title || r.headline || '', companyName: r.companyName ?? '', location: r.otherFields?.locationName ?? '', country: '', about: r.summary ?? '', otherFields: r.otherFields } as never),
    evidence: `Total experience: ${r.otherFields?.inferredYearsExperience ?? '?'} years. ${r.summary ?? ''}`,
  }));
  const request = brief.briefText ?? brief.who;
  const jev8 = await run(undefined, 8, subjects, spec, request);
  const jev1 = jev8;
  const [g1, g2] = await Promise.all([run('google/gemini-3.8-flash', 8, subjects, spec, request), run('google/gemini-3.8-flash', 8, subjects, spec, request)]);
  writeFileSync(outFile, JSON.stringify({ pop, criteria: spec, summaries: [jev8, jev1, g1, g2].map((x) => x.summary), rows: rows.map((r) => ({
    id: r.id, title: r.title, company: r.companyName, years: r.otherFields?.inferredYearsExperience, stored: r.otherFields?.fitmentOutcome,
    jev8: jev8.out.get(r.id)?.outcome, jev1: jev1.out.get(r.id)?.outcome, p8: jev8.raw[r.id], p1: jev1.raw[r.id],
    g1: g1.out.get(r.id)?.outcome, g2: g2.out.get(r.id)?.outcome, gWhy: g1.out.get(r.id)?.reason, gFailed: g1.out.get(r.id)?.failedMustHaves, gScore: g1.out.get(r.id)?.score,
  })) }));
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
