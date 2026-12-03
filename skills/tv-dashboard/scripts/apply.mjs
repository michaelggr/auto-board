#!/usr/bin/env node
// 回写 AI 分析：POST analysis.json 到 auto-board，电视大屏下一轮刷新即生效
import { readFileSync } from 'node:fs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const base = (args.base || process.env.AUTO_BOARD_URL || 'http://127.0.0.1:3423').replace(/\/$/, '');
const token = args.token || process.env.TV_TOKEN || '';
const file = args.file || 'analysis.json';

let body;
try {
  body = readFileSync(file, 'utf8');
  JSON.parse(body);   // 先本地校验 JSON，避免把语法错误发给服务端
} catch (e) {
  console.error(`读取 ${file} 失败：${e instanceof Error ? e.message : e}`);
  process.exit(1);
}

const res = await fetch(`${base}/api/tv/analysis`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { 'x-tv-token': token } : {}) },
  body,
});
const text = await res.text();
console.log(text);
process.exit(res.ok ? 0 : 1);
