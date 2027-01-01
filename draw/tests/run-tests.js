/*!
 * run-tests.js —— 无依赖 Node 测试（导入已有小组赛 + 淘汰赛抽签顺序/半区规避）
 *
 * 运行： node draw/tests/run-tests.js
 * 依赖： Node 18+（Blob 用于 xlsx 读写测试）
 */
'use strict';

var fs = require('fs');
var path = require('path');

var JS_DIR = path.join(__dirname, '..', 'js');
['core', 'draw-groups', 'draw-knockout', 'zip-writer', 'xlsx-writer', 'import', 'import-groups'].forEach(function (f) {
  require(path.join(JS_DIR, f + '.js'));
});
var TT = globalThis.TT;
var IG = TT.ImportGroups;

var FIXTURES = path.join(__dirname, 'fixtures');
var REPO_MATCHDATA = path.join(__dirname, '..', '..', 'events', 'qttc', 'qttc2025', 'matchdata.json');

/* ==================== 测试框架 ==================== */

var tests = [];

function test(name, fn) { tests.push({ name: name, fn: fn }); }

function assert(cond, msg) {
  if (!cond) throw new Error(msg || '断言失败');
}

function eq(actual, expected, msg) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  if (a !== e) throw new Error((msg || '值不相等') + '\n  实际: ' + a + '\n  期望: ' + e);
}

function includes(arr, sub, msg) {
  var ok = (arr || []).some(function (x) { return String(x).indexOf(sub) >= 0; });
  if (!ok) throw new Error((msg || '未找到') + ' “' + sub + '”\n  实际: ' + JSON.stringify(arr));
}

function fakeTextFile(name, text) {
  return {
    name: name,
    text: function () { return Promise.resolve(text); },
    arrayBuffer: function () { return Promise.reject(new Error('不是 xlsx')); }
  };
}

function fakeXlsxFile(name, data) {
  return {
    name: name,
    arrayBuffer: function () {
      if (data && typeof data.arrayBuffer === 'function') return data.arrayBuffer();
      var buf = data;
      return Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    },
    text: function () { return Promise.reject(new Error('xlsx 请用 arrayBuffer')); }
  };
}

/* ==================== 构造辅助 ==================== */

function mkGroups(defs) {
  return defs.map(function (members, gi) {
    var ents = members.map(function (m, i) {
      return TT.normalizeEntry({
        id: 'g' + gi + 'm' + i,
        players: [m.name],
        groupPoints: m.points === undefined ? null : m.points,
        seedRank: m.seed === undefined ? null : m.seed,
        rank: m.rankField === undefined ? null : m.rankField
      }, i);
    });
    return {
      index: gi,
      label: String.fromCharCode(65 + gi),
      size: ents.length,
      members: ents,
      slots: ents.map(function (e, si) {
        return { level: si + 1, slot: si + 1, entry: e, kind: 'test' };
      })
    };
  });
}

function groupHalves(res) {
  var map = {};
  res.qualifiers.forEach(function (q) {
    if (q.slot == null) return;
    var half = q.slot <= res.size / 2 ? 'upper' : 'lower';
    map[q.groupIndex] = map[q.groupIndex] || [];
    map[q.groupIndex].push({ name: q.name, slot: q.slot, half: half });
  });
  return map;
}

function assertHalfAvoidance(res, label) {
  var map = groupHalves(res);
  Object.keys(map).forEach(function (gi) {
    var list = map[gi];
    var seen = {};
    list.forEach(function (x) {
      if (seen[x.half]) {
        throw new Error((label || '') + '：小组 ' + gi + ' 的两人同在 ' + x.half +
          ' 半区（' + list.map(function (y) { return y.name + '@' + y.slot; }).join('、') + '）');
      }
      seen[x.half] = true;
    });
  });
}

/* ==================== 测试：R2 抽签顺序 ==================== */

test('R2 排序：出线名次优先 → 同名次积分降序 → 稳定顺序（忽略 seedRank/rank/小组序）', function () {
  var groups = mkGroups([
    [{ name: 'A1', points: 100, seed: 5, rankField: 9 }, { name: 'A2', points: 10 }],
    [{ name: 'B1', points: 300, seed: 1, rankField: 1 }, { name: 'B2', points: 9999 }],
    [{ name: 'C1', points: 100, seed: 1, rankField: 1 }, { name: 'C2', points: 50 }],
    [{ name: 'D1', points: null }, { name: 'D2', points: null }]
  ]);
  var res = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 2, seed: 'order-test' });
  assert(res.ok, '应生成成功: ' + JSON.stringify(res.errors));
  eq(res.order.map(function (x) { return x.name; }),
    ['B1', 'A1', 'C1', 'D1', 'B2', 'C2', 'A2', 'D2'],
    '排序应为：第1名按积分降序（同分保持 A 在 C 前），第2名同理');
  assertHalfAvoidance(res, 'R2');
});

test('R2 排序：小组第 2 出线即使积分很高也排在第 1 出线之后', function () {
  var groups = mkGroups([
    [{ name: 'A1', points: 1 }, { name: 'A2', points: 100000 }],
    [{ name: 'B1', points: 2 }, { name: 'B2', points: 0 }]
  ]);
  var res = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 2, seed: 'rank-first' });
  assert(res.ok, JSON.stringify(res.errors));
  var ranks = res.order.map(function (x) { return x.rank; });
  assert(ranks[0] === 1 && ranks[1] === 1, '前两位应是小组第 1 出线');
  assert(ranks[2] === 2 && ranks[3] === 2, '后两位应是小组第 2 出线');
  eq(res.order.map(function (x) { return x.name; }), ['B1', 'A1', 'A2', 'B2']);
});

test('R2 排序：积分 0 排在无积分之前', function () {
  var groups = mkGroups([
    [{ name: 'Zero', points: 0 }],
    [{ name: 'Null', points: null }]
  ]);
  var res = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 1, seed: 'zero-vs-null' });
  assert(res.ok, JSON.stringify(res.errors));
  eq(res.order.map(function (x) { return x.name; }), ['Zero', 'Null']);
});

/* ==================== 测试：R3 半区规避 ==================== */

test('R3 半区规避：6 组×出线2，同组两人必在不同半区，固定签名可复现', function () {
  var defs = [];
  for (var g = 0; g < 6; g++) {
    defs.push([
      { name: 'G' + g + '-1', points: 100 - g },
      { name: 'G' + g + '-2', points: 50 - g },
      { name: 'G' + g + '-3', points: 10 - g }
    ]);
  }
  var groups = mkGroups(defs);
  ['half-seed-1', 'half-seed-2', 'half-seed-3', 'half-seed-4', 'half-seed-5'].forEach(function (seed) {
    var res = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 2, seed: seed });
    assert(res.ok, seed + ': ' + JSON.stringify(res.errors));
    assert(res.qualifiers.length === 12, '应有 12 名出线者');
    assert(res.size === 16, '12 人应进入 16 签');
    assertHalfAvoidance(res, seed);
  });
  var a = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 2, seed: 'half-same' });
  var b = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 2, seed: 'half-same' });
  assert(a.ok && b.ok, '固定签名应成功');
  eq(a.order.map(function (x) { return x.entryId; }), b.order.map(function (x) { return x.entryId; }), '顺序可复现');
  eq(a.slots.map(function (x) { return x && (x.qual ? x.qual.entryId : x.kind); }),
    b.slots.map(function (x) { return x && (x.qual ? x.qual.entryId : x.kind); }), '签位可复现');
});

test('R3 半区规避：每组出线 >2 时明确报错', function () {
  var groups = mkGroups([
    [{ name: 'A1' }, { name: 'A2' }, { name: 'A3' }],
    [{ name: 'B1' }, { name: 'B2' }, { name: 'B3' }]
  ]);
  var res = TT.drawKnockout({ groups: groups, qualifiersPerGroup: 3, seed: 'q3' });
  assert(!res.ok, '每组出线 3 人应失败');
  includes(res.errors, '每组最多 2 人出线', '应给出明确原因');
});

/* ==================== 测试：导入分组表 ==================== */

test('导入抽签表 JSON：groups@1.1.0 可读，保留分组/位置/积分/出线名次', function () {
  var data = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'groups-1.1.0.json'), 'utf8'));
  var res = IG.parseGroupJson(data, { eventType: 'singles' });
  assert(res.ok, JSON.stringify(res.errors));
  eq(res.eventType, 'singles');
  eq(res.qualifiersPerGroup, 2);
  eq(res.groups.length, 2);
  eq(res.groups[0].label, 'A');
  eq(res.groups[1].label, 'B');
  var a = res.groups[0].members;
  eq(a.length, 4);
  eq(a.map(function (m) { return m.slot; }), [1, 2, 3, 4]);
  eq(a.map(function (m) { return m.qualRank; }), [1, 2, null, null]);
  assert(a.every(function (m) { return m.players && m.players[0]; }), '应保留 players');
  assert(a.some(function (m) { return m.groupPoints != null; }), '应保留积分');
});

test('导入抽签表 JSON：members 无 qualRank 时用 picks 推导；全量导出用 knockout.qualifiers', function () {
  var data = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'groups-1.1.0.json'), 'utf8'));
  var noQual = JSON.parse(JSON.stringify(data));
  noQual.groups.forEach(function (g) {
    g.members.forEach(function (m) { delete m.qualRank; });
  });
  var res = IG.parseGroupJson(noQual, { eventType: 'singles' });
  assert(res.ok, JSON.stringify(res.errors));
  eq(res.groups[0].members.map(function (m) { return m.qualRank; }), [1, 2, null, null], 'picks 顺序应转成出线名次');

  var full = {
    schema: 'table-tennis-draw',
    schemaVersion: '1.0.0',
    event: { type: 'singles', qualifiersPerGroup: 2, seedCount: 2, tierCount: 4, randomSeed: 'full-seed' },
    entries: data.entries,
    groups: data.groups.map(function (g) {
      return {
        index: g.index, label: g.label, size: g.size,
        members: g.members.map(function (m) {
          return { slot: m.slot, entryId: m.entryId, name: m.name, seedRank: m.seedRank, tier: m.tier };
        })
      };
    }),
    knockout: {
      qualifiers: data.groups.reduce(function (acc, g) {
        g.picks.forEach(function (id, i) {
          acc.push({ entryId: id, groupIndex: g.index, groupLabel: g.label, rank: i + 1 });
        });
        return acc;
      }, [])
    }
  };
  var res2 = IG.parseGroupJson(full, { eventType: 'singles' });
  assert(res2.ok, JSON.stringify(res2.errors));
  eq(res2.qualifiersPerGroup, 2);
  eq(res2.seed, 'full-seed');
  eq(res2.groups[0].members.map(function (m) { return m.qualRank; }), [1, 2, null, null], '应使用 knockout.qualifiers');
});

test('导入抽签表：CSV 中文/英文表头、A组/Group B 归一化、重复名与单双打不一致报错', function () {
  var rows = [
    [' 小组 ', '位置', '参赛名', '球员1', '球员2', '积分', '种子序', '排名', '档位', '出线名次', '备注'],
    ['A组', 1, '张三', '', '', 1800, 1, '', 1, 1, ''],
    ['A组', 2, '李四', '', '', 1200, 2, '', 2, 2, ''],
    ['Group B', 1, '王五', '', '', 1500, 3, '', 1, '', ''],
    ['Group B', 2, '赵六', '', '', 1100, 4, '', 2, '', '']
  ];
  var res = IG.parseGroupRows(rows, { eventType: 'singles' });
  assert(res.ok, JSON.stringify(res.errors));
  eq(res.groups.map(function (g) { return g.label; }), ['A', 'B']);
  eq(res.groups[0].members.map(function (m) { return m.players[0]; }), ['张三', '李四']);
  eq(res.groups[0].members.map(function (m) { return m.qualRank; }), [1, 2]);

  var dup = [
    ['小组', '位置', '参赛名'],
    ['A', 1, '张三'],
    ['B', 1, '张三']
  ];
  var rDup = IG.parseGroupRows(dup, { eventType: 'singles' });
  assert(!rDup.ok, '跨组重名应报错');
  includes(rDup.errors, '重复出现');

  var mismatch = [
    ['小组', '位置', '参赛名', '球员1', '球员2'],
    ['A', 1, '', '甲', '乙']
  ];
  var rMis = IG.parseGroupRows(mismatch, { eventType: 'singles' });
  assert(!rMis.ok, '单打出现两名球员应报错');
  includes(rMis.errors, '与当前比赛类型（单打）不一致');
});

test('导入抽签表：双打（球员1/球员2 或 参赛名“甲 / 乙”）', function () {
  var rows = [
    ['小组', '位置', '参赛名', '球员1', '球员2', '积分', '种子序', '排名', '档位', '出线名次', '备注'],
    ['A', 1, '甲 / 乙', '甲', '乙', 1800, 1, '', 1, 1, ''],
    ['A', 2, '', '丙', '丁', 1200, 2, '', 2, 2, ''],
    ['B', 1, '戊 / 己', '', '', 1500, 3, '', 1, '', ''],
    ['B', 2, '', '庚', '辛', 1100, 4, '', 2, '', '']
  ];
  var res = IG.parseGroupRows(rows, { eventType: 'doubles' });
  assert(res.ok, JSON.stringify(res.errors));
  eq(res.eventType, 'doubles');
  eq(res.groups[0].members.map(function (m) { return m.players; }), [['甲', '乙'], ['丙', '丁']]);
  eq(res.groups[1].members[0].players, ['戊', '己']);

  var bad = [
    ['小组', '位置', '参赛名', '球员1', '球员2'],
    ['A', 1, '', '甲', '']
  ];
  var rBad = IG.parseGroupRows(bad, { eventType: 'doubles' });
  assert(!rBad.ok, '双打只给 1 人应报错');
  includes(rBad.errors, '不是双打组合');
});

test('导入抽签表：JSON 单双打与当前选择不一致时明确报错', function () {
  var data = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'groups-1.1.0.json'), 'utf8'));
  data.eventType = 'doubles';
  var res = IG.parseGroupJson(data, { eventType: 'singles' });
  assert(!res.ok, '应报单双打不一致');
  includes(res.errors, '而当前选择的是单打');
});

/* ==================== 测试：比赛记录解析与排名 ==================== */

function buildQttcGroupJson() {
  var match = JSON.parse(fs.readFileSync(REPO_MATCHDATA, 'utf8'));
  var pd = match.playerData;
  var entries = [];
  var groups = {};
  var gi = 0;
  Object.keys(pd).forEach(function (name) {
    var p = pd[name];
    var label = p.group.replace(/组$/, '');
    var idx = label.charCodeAt(0) - 65;
    if (!groups[idx]) { groups[idx] = { label: label, members: [] }; }
    var e = { id: 'e' + (entries.length + 1), name: name, players: [name], seedRank: p.seed, rank: p.rank, groupPoints: p.points };
    entries.push(e);
    groups[idx].members.push({ slot: groups[idx].members.length + 1, entryId: e.id, name: name });
  });
  return {
    schema: 'table-tennis-draw',
    eventType: 'singles',
    entries: entries,
    groups: Object.keys(groups).sort(function (a, b) { return a - b; }).map(function (k, i) {
      var g = groups[k];
      return { label: g.label, index: i, members: g.members.map(function (m) { return { slot: m.slot, entryId: m.entryId, name: m.name }; }) };
    })
  };
}

test('比赛记录 JSON：QTTF qttc2025 的 6 组排名/出线正确，D 组弃赛给出警告', function () {
  var match = JSON.parse(fs.readFileSync(REPO_MATCHDATA, 'utf8'));
  var groupJson = buildQttcGroupJson();
  var gres = IG.parseGroupJson(groupJson, { eventType: 'singles' });
  assert(gres.ok, JSON.stringify(gres.errors));
  var mres = IG.parseMatchJson(match);
  assert(mres.ok, JSON.stringify(mres.errors));
  var cp = IG.computePackage(gres, mres, { qualifiersPerGroup: 2, sourceMode: 'auto' });
  assert(cp.ok, JSON.stringify(cp.errors));
  var order = {};
  cp.package.standings.forEach(function (s) { order[s.label] = s.rows.map(function (r) { return r.name; }); });
  eq(order.A, ['朱恩骏', '刘函宇', '唐近尧']);
  eq(order.B, ['谢承宇', '殳晟欢', '柴靖伟']);
  eq(order.C, ['陈金森', '赵久龄', '李嘉睿']);
  eq(order.D, ['周乾渊', '王文彬', '杨蕊宁'], '弃赛不计入：王文彬 0 负排在 1 负的杨蕊宁前');
  eq(order.E, ['肖逸轩', '陈子扬', '王续成']);
  eq(order.F, ['郭东珉', '邹雨岑', '郭圣易']);
  includes(cp.notices, 'D 组：2 场弃赛', '应提示 D 组弃赛');
  var zhu = cp.package.groups[0].members.filter(function (m) { return m.name === '朱恩骏'; })[0];
  eq(zhu.groupPoints, 2225, '应从 playerData.points 补积分');
  eq(zhu.seedRank, 1, '应从 playerData.seed 补种子序');
});

test('导入 → 淘汰赛：QTTF 样本按积分顺序落位且同组不同半区', function () {
  var match = JSON.parse(fs.readFileSync(REPO_MATCHDATA, 'utf8'));
  var gres = IG.parseGroupJson(buildQttcGroupJson(), { eventType: 'singles' });
  var mres = IG.parseMatchJson(match);
  var cp = IG.computePackage(gres, mres, { qualifiersPerGroup: 2, sourceMode: 'auto' });
  assert(cp.ok, JSON.stringify(cp.errors));
  var built = IG.buildGroupResult(cp.package);
  var ko = TT.drawKnockout({ groups: built.groupResult.groups, qualifiersPerGroup: 2, seed: built.groupResult.seed, picks: built.picks });
  assert(ko.ok, JSON.stringify(ko.errors));
  var names = ko.order.map(function (q) { return q.name; });
  eq(names.slice(0, 6), ['朱恩骏', '郭东珉', '陈金森', '肖逸轩', '谢承宇', '周乾渊'], '6 个小组第一按积分降序');
  eq(names.slice(6, 12), ['刘函宇', '王文彬', '殳晟欢', '赵久龄', '陈子扬', '邹雨岑'], '6 个小组第二按积分降序/稳定顺序');
  assertHalfAvoidance(ko, 'QTTF-import');
  assert(ko.size === 16, '12 人应进入 16 签');
});

test('比赛记录 CSV 与 JSON 等价（QTTF 样本）', function () {
  var match = JSON.parse(fs.readFileSync(REPO_MATCHDATA, 'utf8'));
  var rows = [['组别', '场次', '选手A', '选手B', '比分', '胜者', '局分', '状态']];
  match.matchData.groupStage.forEach(function (m) {
    var parts = m.players.split(/\s+vs\s+/);
    rows.push([
      m.stage.replace(/组$/, ''), m.matchNum, parts[0], parts[1], m.score, m.winner,
      (m.details && m.details.sets ? m.details.sets : []).join(';'), m.status
    ]);
  });
  var mCsv = IG.parseMatchRows(rows);
  var mJson = IG.parseMatchJson(match);
  assert(mCsv.ok, JSON.stringify(mCsv.errors));
  assert(mJson.ok, JSON.stringify(mJson.errors));

  var gres = IG.parseGroupJson(buildQttcGroupJson(), { eventType: 'singles' });
  var cpJson = IG.computePackage(gres, mJson, { qualifiersPerGroup: 2, sourceMode: 'auto' });
  var cpCsv = IG.computePackage(gres, mCsv, { qualifiersPerGroup: 2, sourceMode: 'auto' });
  assert(cpJson.ok && cpCsv.ok, JSON.stringify(cpJson.errors.concat(cpCsv.errors)));
  var strip = function (pkg) {
    return pkg.standings.map(function (s) {
      return {
        label: s.label,
        rows: s.rows.map(function (r) {
          return [r.name, r.played, r.win, r.loss, r.setDiff, r.pointDiff, r.qualRank];
        })
      };
    });
  };
  eq(strip(cpCsv.package), strip(cpJson.package), 'CSV 与 JSON 的小组排名应完全一致');
});

test('比赛记录：轮空、弃赛、取消、未完成、缺比分、胜者与比分矛盾', function () {
  var groupRows = [
    ['小组', '位置', '参赛名'],
    ['A', 1, '甲'], ['A', 2, '乙'], ['A', 3, '丙'],
    ['B', 1, '丁'], ['B', 2, '戊'], ['B', 3, '己']
  ];
  var gres = IG.parseGroupRows(groupRows, { eventType: 'singles' });
  assert(gres.ok, JSON.stringify(gres.errors));

  var rows = [
    ['组别', '场次', '选手A', '选手B', '比分', '胜者', '局分', '状态'],
    ['A', 1, '甲', '乙', '3-0', '甲', '', '已完成'],
    ['A', 2, '甲', '轮空', '', '', '', '轮空'],
    ['A', 3, '乙', '丙', '', '', '', '弃赛'],
    ['B', 1, '丁', '戊', '', '', '', '未完成'],
    ['B', 2, '丁', '己', '', '', '', '取消'],
    ['B', 3, '戊', '己', '', '', '', '']
  ];
  var mres = IG.parseMatchRows(rows);
  assert(mres.ok, JSON.stringify(mres.errors));
  var cp = IG.computePackage(gres, mres, { qualifiersPerGroup: 2, sourceMode: 'auto' });
  assert(cp.ok, JSON.stringify(cp.errors));
  includes(cp.notices, '轮空');
  includes(cp.notices, '弃赛');
  includes(cp.notices, '未完成');
  includes(cp.notices, '取消');
  var a = cp.package.standings[0].rows;
  var jia = a.filter(function (r) { return r.name === '甲'; })[0];
  eq([jia.played, jia.win, jia.loss], [2, 2, 0], '甲应计 1 场 3-0 + 1 场轮空');
  var b = cp.package.standings[1].rows;
  assert(b.every(function (r) { return r.played === 0; }), 'B 组未完成/取消不应计入');

  var bad = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '', '', '已完成']
  ]);
  assert(!bad.ok, '已完成但无比分/胜者应报错');
  includes(bad.errors, '缺少比分或胜者');

  var conflict = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '1-3', '甲', '已完成']
  ]);
  assert(!conflict.ok, '比分与胜者矛盾应报错');
  includes(conflict.errors, '矛盾');

  var unknownStatus = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '3-0', '甲', '奇怪状态']
  ]);
  assert(!unknownStatus.ok, '未知状态应报错');
  includes(unknownStatus.errors, '无法识别');
});

test('比赛记录：缺比分仅按胜者记胜负并警告；比分缺失时不产生假局分', function () {
  var groupRows = [
    ['小组', '位置', '参赛名'],
    ['A', 1, '甲'], ['A', 2, '乙']
  ];
  var gres = IG.parseGroupRows(groupRows, { eventType: 'singles' });
  var mres = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '', '甲', '已完成']
  ]);
  assert(mres.ok, JSON.stringify(mres.errors));
  includes(mres.notices, '没有比分');
  var cp = IG.computePackage(gres, mres, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(cp.ok, JSON.stringify(cp.errors));
  var jia = cp.package.standings[0].rows.filter(function (r) { return r.name === '甲'; })[0];
  eq([jia.win, jia.loss, jia.setDiff, jia.pointDiff], [1, 0, 0, 0], '局分/净胜分按 0 计');
});

test('比赛记录：未知选手、跨组对阵、重复对阵、异常比分', function () {
  var groupRows = [
    ['小组', '位置', '参赛名'],
    ['A', 1, '甲'], ['A', 2, '乙'], ['A', 3, '丙'],
    ['B', 1, '丁'], ['B', 2, '戊']
  ];
  var gres = IG.parseGroupRows(groupRows, { eventType: 'singles' });
  assert(gres.ok, JSON.stringify(gres.errors));

  var unknown = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '庚', '3-0', '甲', '已完成']
  ]);
  assert(unknown.ok, '语法层面可解析');
  var cpU = IG.computePackage(gres, unknown, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(!cpU.ok, '未知选手应阻止应用');
  includes(cpU.errors, '选手“庚”不在小组签表中');

  var cross = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '丁', '3-0', '甲', '已完成']
  ]);
  var cpC = IG.computePackage(gres, cross, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(!cpC.ok, '跨组对阵应阻止应用');
  includes(cpC.errors, '不在同一小组');

  var dup = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '3-0', '甲', '已完成'],
    ['A', '乙', '甲', '0-3', '甲', '已完成']
  ]);
  var cpD = IG.computePackage(gres, dup, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(cpD.ok, JSON.stringify(cpD.errors));
  includes(cpD.notices, '重复出现');

  var tie = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '2-2', '甲', '已完成']
  ]);
  assert(!tie.ok, '平局比分应报错');
  includes(tie.errors, '不可能决出胜者');

  var noPlayers = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '', '3-0', '甲', '已完成']
  ]);
  // 选手B 为空时，normalize 会把 p2 当空，若获胜者甲仍在 p1 则可解析，但计算阶段会报错
  var cpN = IG.computePackage(gres, noPlayers, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(!cpN.ok, '缺少对手应阻止应用');
});

/* ==================== 测试：出线名次来源 ==================== */

test('出线名次来源：比赛记录 vs 抽签表标记，可切换并给出差异', function () {
  var groupRows = [
    ['小组', '位置', '参赛名', '出线名次'],
    ['A', 1, '甲', ''], ['A', 2, '乙', 1], ['A', 3, '丙', ''],
    ['B', 1, '丁', 1], ['B', 2, '戊', ''], ['B', 3, '己', '']
  ];
  var gres = IG.parseGroupRows(groupRows, { eventType: 'singles' });
  assert(gres.ok, JSON.stringify(gres.errors));
  var mres = IG.parseMatchRows([
    ['组别', '选手A', '选手B', '比分', '胜者', '状态'],
    ['A', '甲', '乙', '3-0', '甲', '已完成'],
    ['B', '丁', '戊', '3-0', '丁', '已完成']
  ]);
  var cpTable = IG.computePackage(gres, mres, { qualifiersPerGroup: 1, sourceMode: 'table' });
  assert(cpTable.ok, JSON.stringify(cpTable.errors));
  eq(cpTable.package.standings[0].rows.filter(function (r) { return r.qualRank === 1; })[0].name, '乙', '表格模式应采用表格标记');
  includes(cpTable.notices, '不一致');

  var cpMatches = IG.computePackage(gres, mres, { qualifiersPerGroup: 1, sourceMode: 'matches' });
  assert(cpMatches.ok, JSON.stringify(cpMatches.errors));
  eq(cpMatches.package.standings[0].rows.filter(function (r) { return r.qualRank === 1; })[0].name, '甲', '比赛记录模式应采用计算结果');

  var cpAuto = IG.computePackage(gres, null, { qualifiersPerGroup: 1, sourceMode: 'auto' });
  assert(cpAuto.ok, JSON.stringify(cpAuto.errors));
  eq(cpAuto.package.standings[0].rows.filter(function (r) { return r.qualRank === 1; })[0].name, '乙', '无比赛记录时 auto 应回退表格标记');
});

/* ==================== 测试：文件读取 / XLSX ==================== */

test('readGroupFile/readMatchFile：JSON 与 CSV 文件分发', function () {
  var gj = fs.readFileSync(path.join(FIXTURES, 'groups-1.1.0.json'), 'utf8');
  var mj = fs.readFileSync(REPO_MATCHDATA, 'utf8');
  var csv = fs.readFileSync(path.join(FIXTURES, 'qttc2025-groups.csv'), 'utf8');
  return IG.readGroupFile(fakeTextFile('groups.json', gj), { eventType: 'singles' })
    .then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.eventType, 'singles');
      return IG.readGroupFile(fakeTextFile('groups.csv', csv), { eventType: 'singles' });
    }).then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.groups.length, 6);
      eq(r.groups[0].label, 'A');
      return IG.readMatchFile(fakeTextFile('matchdata.json', mj));
    }).then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.matches.length, 18);
    });
});

test('XLSX：分组表模板与比赛记录模板可读（真实 xlsx 文件）且模板彼此自洽', function () {
  var groupFile = fakeXlsxFile('分组表.xlsx', fs.readFileSync(path.join(FIXTURES, 'groups-template.xlsx')));
  var matchFile = fakeXlsxFile('比赛记录.xlsx', fs.readFileSync(path.join(FIXTURES, 'matches-template.xlsx')));
  var gres = null;
  return IG.readGroupFile(groupFile, { eventType: 'singles' })
    .then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.sourceFormat, 'xlsx');
      eq(r.groups.length, 2);
      eq(r.groups[0].members.map(function (m) { return m.name; }), ['示例选手A', '示例选手B']);
      gres = r;
      return IG.readMatchFile(matchFile);
    }).then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.matches.length, 2);
      eq(r.matches[0].p1, '示例选手A');
      eq(r.matches[0].score.p1, 3);
      eq(r.matches[0].sets.length, 5);
      var cp = IG.computePackage(gres, r, { qualifiersPerGroup: 2, sourceMode: 'auto' });
      assert(cp.ok, '两份模板应能直接合成：' + JSON.stringify(cp.errors));
      eq(cp.package.standings[0].rows[0].name, '示例选手A');
      eq(cp.package.standings[1].rows[0].name, '示例选手C');
    });
});

test('XLSX 导出闭环：TT.Xlsx 导出的文件可被导入器读回', function () {
  var blob = TT.Xlsx.buildXlsx([{ name: '分组表', rows: IG.groupTemplateRows() }], { title: 'groups' });
  return IG.readGroupFile(fakeXlsxFile('导出分组表.xlsx', blob), { eventType: 'singles' })
    .then(function (r) {
      assert(r.ok, JSON.stringify(r.errors));
      eq(r.groups.length, 2);
      eq(r.groups[0].members.map(function (m) { return m.name; }), ['示例选手A', '示例选手B']);
      eq(r.groups[0].members[0].groupPoints, 1800);
    });
});

test('package 可 JSON 往返，buildGroupResult 重建后 picks/出线名次不变', function () {
  var match = JSON.parse(fs.readFileSync(REPO_MATCHDATA, 'utf8'));
  var gres = IG.parseGroupJson(buildQttcGroupJson(), { eventType: 'singles' });
  var mres = IG.parseMatchJson(match);
  var cp = IG.computePackage(gres, mres, {
    qualifiersPerGroup: 2, sourceMode: 'auto',
    source: { groupFile: 'g.json', matchFile: 'matchdata.json', mode: 'auto' }
  });
  assert(cp.ok, JSON.stringify(cp.errors));
  var round = JSON.parse(JSON.stringify(cp.package));
  var built = IG.buildGroupResult(round);
  eq(built.entries.length, 18);
  eq(built.picks[0].length, 2);
  eq(built.picks[3][0], built.groupResult.groups[3].members.filter(function (m) { return m.qualRank === 1; })[0].id);
  assert(built.groupResult.groups.every(function (g) { return g.slots.length === g.members.length; }), 'slots 应完整');
  assert(built.groupResult.groups.every(function (g) {
    return g.members.every(function (m) { return m.qualRank == null || (m.qualRank >= 1 && m.qualRank <= 2); });
  }), 'qualRank 应在 1..2');
});

/* ==================== 运行 ==================== */

(async function main() {
  var pass = 0, fail = 0;
  for (var i = 0; i < tests.length; i++) {
    var t = tests[i];
    try {
      await t.fn();
      pass++;
      console.log('PASS  ' + t.name);
    } catch (e) {
      fail++;
      console.log('FAIL  ' + t.name);
      console.log('      ' + String(e && e.stack ? e.stack : e).split('\n').join('\n      '));
    }
  }
  console.log('\n' + pass + ' / ' + (pass + fail) + ' 通过' + (fail ? '，' + fail + ' 失败' : ''));
  process.exitCode = fail ? 1 : 0;
})();
