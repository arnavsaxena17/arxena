import { Sandbox } from '@e2b/desktop';
import { readFileSync } from 'fs';
const main = async () => {
  const sandbox = await Sandbox.connect('id2xfupyspoxz4u72r2o1', { apiKey: process.env.E2B_API_KEY });
  await sandbox.files.write(`/home/user/arx-inspect-${process.pid}.py`, readFileSync(process.argv[2], 'utf8'));
  const r = await sandbox.commands.run(`python3 /home/user/arx-inspect-${process.pid}.py '${process.argv[3]}' ${process.argv[4] ?? ''}`, { timeoutMs: 90000 }).catch((e: any) => e.result ?? { stdout: '', stderr: String(e) });
  console.log(r.stdout, r.stderr);
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
