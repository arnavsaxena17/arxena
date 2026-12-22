import { Sandbox } from '@e2b/desktop';
import { readFileSync } from 'fs';
const main = async () => {
  const sandbox = await Sandbox.connect('id2xfupyspoxz4u72r2o1', { apiKey: process.env.E2B_API_KEY });
  const zip = readFileSync('/Users/arnavsaxena/arx/arxena/tmp/agent-runs/arx-crx-local.zip');
  await sandbox.files.write('/home/user/arx-extension.zip', zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer);
  const r = await sandbox.commands.run('rm -rf /tmp/arx-extension && mkdir -p /tmp/arx-extension && cd /tmp/arx-extension && unzip -qo /home/user/arx-extension.zip && ls | head -3 && grep -l "waitForResdexPhoneReveal\\|phone revealed" -r . | head -2', { timeoutMs: 60000 }).catch((e: any) => e.result ?? { stdout: '', stderr: String(e) });
  console.log(r.stdout, r.stderr);
};
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
