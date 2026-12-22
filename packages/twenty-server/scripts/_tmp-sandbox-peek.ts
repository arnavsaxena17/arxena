import { Sandbox } from '@e2b/desktop';
const main = async () => {
  const sandbox = await Sandbox.connect('id2xfupyspoxz4u72r2o1', { apiKey: process.env.E2B_API_KEY });
  const r = await sandbox.commands.run(process.argv[2], { timeoutMs: 30000 }).catch((e: any) => e.result ?? { stdout: '', stderr: String(e) });
  console.log(r.stdout, r.stderr);
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
