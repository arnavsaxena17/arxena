// Scratch: re-judge the benchmark people with a cheaper Jev prompt / less Gemini reasoning.
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { AiFilterEngineService } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-engine.service';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import { SourcingJudgeService, toSourcingJudgeSubject } from 'src/engine/core-modules/judge/sourcing-judge.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

const S = '/private/tmp/claude-501/s/029195400533/scratchpad/';
const KEY = '91a39322-7e06-4547-89a0-dfd00c2dec21:ea8b84a7-b0a3-44fb-bead-fe5e99d19f34';
const [mode, effort] = process.argv.slice(2);
const get = (k: string) => { const v = JSON.parse(execSync(`redis-cli get ${k}`, { maxBuffer: 1 << 29 }).toString()); return v.data ?? v; };
const main = async () => {
  const bench = [1, 2, 3].map((i) => JSON.parse(readFileSync(`${S}bench-${i}.json`, 'utf8')));
  const known = new Map<string, any>(bench.flatMap((b) => b.rows).map((r: any) => [r.id, r]));
  const events = get(`engine:outreach-command:sourcing-ledger:${KEY}`);
  const brief = events.filter((e: any) => e.kind === 'brief').pop();
  const spec = bench[0].criteria;
  const failP = (r: any) => Math.max(...Object.entries(r.p8).filter(([k]) => /^(hard|exclude)/.test(k)).map(([, a]: any) => a.probabilities.fail ?? 0));
  let rows = get(`engine:outreach-command:gtm-people:${KEY}`).people.filter((r: any) => known.has(r.id));
  if (mode === 'gemini') rows = rows.filter((r: any) => failP(known.get(r.id)) < 0.85);
  const subjects = rows.map((r: any) => ({
    ...toSourcingJudgeSubject({ key: r.id, name: r.name, title: r.title || r.headline || '', companyName: r.companyName ?? '', location: r.otherFields?.locationName ?? '', country: '', about: r.summary ?? '', otherFields: r.otherFields } as never),
    evidence: `Total experience: ${r.otherFields?.inferredYearsExperience ?? '?'} years. ${r.summary ?? ''}`,
  }));
  const raw: Record<string, any> = {};
  let inTok = 0, stats: any;
  const decisions: any = new DecisionsService({ get: (k: string) => process.env[k] } as never);
  const evaluate = decisions.evaluate.bind(decisions);
  decisions.evaluate = async (req: any) => {
    // The brief sits once in the state; every question only points at it
    const questions = Object.fromEntries(Object.entries(req.questions).map(([k, q]: any) => [k, { ...q, instructions: q.instructions.replace(req.state.instructions, 'follow `instructions`.') }]));
    const res = await evaluate({ ...req, questions });
    inTok += res.usage?.inputTokens ?? 0;
    for (const [q, a] of Object.entries(res.answers)) { const m = /^r(\d+)__(.*)$/.exec(q)!; const id = decodeURIComponent(/ID:([^;]+);/.exec(req.state[`r${m[1]}`])![1]); (raw[id] ??= {})[m[2]] = a; }
    return res;
  };
  const engine: any = new AiFilterEngineService(decisions);
  if (effort) {
    const client = engine.getOpenRouterClient(); const create = client.chat.completions.create.bind(client.chat.completions);
    client.chat.completions.create = (body: any, o: any) => create({ ...body, reasoning: { effort } }, o);
  }
  const ask = engine.askDecisionsBatch.bind(engine);
  engine.askDecisionsBatch = (b: any[], s: any) => ask(b.map((r) => ({ ...r, evidence: `ID:${encodeURIComponent(r.id)}; ${r.evidence}` })), s);
  const judge: any = new JudgeService(engine); const stage = judge.judgeStage.bind(judge);
  judge.judgeStage = async (rs: any, s: any) => { const r = await stage(rs, { ...s, model: mode === 'jev' ? undefined : 'google/gemini-3.8-flash', ...(mode === 'jev' && { withGrades: false }) }); stats = r.stats; return r; };
  const t = Date.now();
  const out = await new SourcingJudgeService(judge).judge({ entity: 'people', subjects, spec, request: brief.briefText ?? brief.who, stage: 'snapshot' });
  console.log(mode, effort ?? '', 'people', subjects.length, 'answered', out.size, 'secs', (Date.now() - t) / 1000, 'in', inTok || stats.inputTokens, 'out', stats.outputTokens, 'retried', stats.retriedRecords);
  writeFileSync(`${S}variant-${mode}-${effort ?? 'none'}.json`, JSON.stringify(Object.fromEntries(rows.map((r: any) => [r.id, { outcome: out.get(r.id)?.outcome, score: out.get(r.id)?.score, grades: out.get(r.id)?.grades, p: raw[r.id] }]))));
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
