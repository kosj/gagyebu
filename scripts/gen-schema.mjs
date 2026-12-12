// migrations/*.sql → src/worker/schema.ts 의 MIGRATIONS 배열을 다시 만듭니다.
//   node scripts/gen-schema.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const dir = new URL('../migrations/', import.meta.url);
const target = new URL('../src/worker/schema.ts', import.meta.url);
const clean = (sql) =>
  sql
    .split('\n')
    .map((l) => l.replace(/\s*--.*$/, ''))
    .filter((l) => l.trim())
    .join('\n');
const list = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => `  {\n    name: '${f}',\n    sql: \`\n${clean(readFileSync(new URL(f, dir), 'utf8'))}\n\`,\n  },`)
  .join('\n');
const src = readFileSync(target, 'utf8');
const out = src.replace(/export const MIGRATIONS[\s\S]*?\n\];\n/, `export const MIGRATIONS: Array<{ name: string; sql: string }> = [\n${list}\n];\n`);
writeFileSync(target, out);
console.log('schema.ts updated');
