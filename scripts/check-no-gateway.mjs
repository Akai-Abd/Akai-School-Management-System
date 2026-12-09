import { readdir, readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';

const roots = ['apps', 'packages', 'prisma'];
const ignored = new Set(['node_modules', 'dist', '.git']);
const forbidden = [
  /razorpay/i, /stripe/i, /cashfree/i, /payu/i, /paytm/i,
  /payment[_-]?gateway/i, /\/checkout(?:[/'"`]|$)/i, /\/payment-webhook/i,
  /\/verify-payment/i, /online-order/i,
];
const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.prisma', '.sql', '.html', '.yml', '.yaml']);
const hits = [];
async function walk(path) {
  let entries; try { entries = await readdir(path, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (ignored.has(entry.name)) continue;
    const full = join(path, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (extensions.has(extname(entry.name))) {
      const source = await readFile(full, 'utf8');
      source.split('\n').forEach((line, index) => { if (forbidden.some((pattern) => pattern.test(line))) hits.push(`${full}:${index + 1}`); });
    }
  }
}
for (const root of roots) await walk(root);
if (hits.length) { console.error(`Forbidden payment gateway references found:\n${hits.join('\n')}`); process.exitCode = 1; }
else console.log('No payment gateway packages or paths found in application sources.');
