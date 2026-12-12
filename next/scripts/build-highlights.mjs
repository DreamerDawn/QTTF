#!/usr/bin/env node
/**
 * 生成首页「历史上的今天 / 精彩比赛回顾」用的轻量索引。
 *
 * 为什么需要它：比赛详情文件含逐球日志，体积大且改为按需加载；
 * 首页只需要日期、轮次、比分这类摘要字段。构建前把摘要摊平成
 * src/data/events/highlights.json，首页即可继续零成本使用这两个功能。
 *
 * 用法：node scripts/build-highlights.mjs（已挂在 build 之前）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepRoundWeight } from '../src/lib/history-highlights.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVENTS = resolve(root, 'src/data/events');
const OUT = resolve(EVENTS, 'highlights.json');

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const index = readJson(resolve(EVENTS, 'index.json'));
const entries = [];

for (const item of index.events || []) {
  const dir = resolve(EVENTS, dirname(item.file));
  const event = readJson(resolve(EVENTS, item.file));
  const matchDir = resolve(dir, 'matches');

  const stages = [
    ...(event.stages || []).map((stage) => ({ stage, category: null })),
    ...(event.categories || []).flatMap((category) =>
      (category.stages || []).map((stage) => ({ stage, category }))),
  ];

  for (const { stage, category } of stages) {
    const blocks = stage.type === 'group' ? (stage.groups || []) : (stage.rounds || []);
    for (const block of blocks) {
      for (const matchId of block.matches || []) {
        const file = resolve(matchDir, `${matchId}.json`);
        if (!existsSync(file)) {
          console.warn(`跳过缺失的比赛文件：${file}`);
          continue;
        }
        const match = readJson(file);
        entries.push({
          id: match.id,
          eventName: event.meta?.name || event.id,
          route: event.route,
          categoryName: category?.name || '',
          stageName: stage.name || '',
          roundName: block.name || '',
          roundWeight: stage.type === 'group' ? 0 : deepRoundWeight(block.name),
          formatType: stage.format?.type || null,
          formatGames: stage.format?.games ?? null,
          playedAt: match.detail?.playedAt || '',
          players: match.players || [],
          score: match.score || null,
          status: match.status || '',
        });
      }
    }
  }
}

entries.sort((a, b) => (a.route || '').localeCompare(b.route || '')
  || (a.playedAt || '').localeCompare(b.playedAt || '')
  || (a.id || '').localeCompare(b.id || ''));

writeFileSync(OUT, `${JSON.stringify(entries, null, 0)}\n`, 'utf8');
console.log(`highlights.json: ${entries.length} 条摘要 → ${(JSON.stringify(entries).length / 1024).toFixed(1)} kB`);
