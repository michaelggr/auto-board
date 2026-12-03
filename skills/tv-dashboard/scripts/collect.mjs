#!/usr/bin/env node
// 采集电视看板上下文：调用 auto-board /api/tv/context，落盘给 AI 阅读
import { writeFileSync } from 'node:fs';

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
const out = args.out || 'context.json';

const res = await fetch(`${base}/api/tv/context`, {
  headers: token ? { 'x-tv-token': token } : {},
});
if (!res.ok) {
  console.error(`采集失败：HTTP ${res.status} ${await res.text().catch(() => '')}`);
  process.exit(1);
}
const context = await res.json();
writeFileSync(out, JSON.stringify(context, null, 2), 'utf8');
console.log(`已写入 ${out}`);
console.log(`日期：${context.date}，未完成任务 ${context.tasks.openCount} 项，设备告警 ${context.devices.alerts.length} 条`);
