/*!
 * import-groups.js —— 导入已有小组赛：小组抽签表 + 比赛记录
 *
 * 支持：
 *   抽签表   JSON（table-tennis-draw/groups@1.1.0、table-tennis-draw@1.0.0、通用 entries/groups）
 *            CSV / TXT / XLSX（模板列：小组,位置,参赛名,球员1,球员2,积分,种子序,排名,档位,出线名次,备注）
 *   比赛记录 QTTF matchdata.json（matchData.groupStage + playerData）
 *            或 CSV / TXT / XLSX（模板列：组别,场次,选手A,选手B,比分,胜者,局分,状态）
 *
 * 小组排名规则与 QTTF 站点 calcGroupRanking 一致：
 *   胜场降序 → 负场升序 → 净胜局降序 → 净胜分降序 → 相互战绩 → 姓名（localeCompare，稳定兜底）
 * 只统计 completed；bye 记为在场者 1 胜；default/cancelled/未完成 跳过并给出警告。
 *
 * 纯函数（除 readGroupFile/readMatchFile 的文件读取外），不依赖 DOM，可在 Node 中测试。
 * 命名空间：TT.ImportGroups
 */
(function (root) {
  'use strict';

  var TT = root.TT;
  var util = TT.util;

  /* ==================== 基础工具 ==================== */

  function text(v) { return String(v == null ? '' : v).trim(); }

  function eventLabel(t) { return t === 'doubles' ? '双打' : '单打'; }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /** 参赛名规范化：统一斜杠/空格，双打按 "A / B" 比较；大小写保留 */
  function canonName(v) {
    var s = text(v).replace(/[／|｜]/g, '/');
    s = s.replace(/\s+/g, ' ');
    var parts = s.split('/').map(function (p) { return p.trim(); }).filter(Boolean);
    return parts.join(' / ');
  }

  /** 数字解析；空返回 null；非法返回 NaN（调用方负责报错，绝不静默丢数据） */
  function parseNumber(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    var s = text(v).replace(/[,，\s]/g, '');
    if (s === '') return null;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  /** 小组标签规范化：A组 / Group A / 小组A / a / 1 → A / B …；无法识别返回 null */
  function normalizeGroupLabel(raw) {
    var s = text(raw).replace(/\s+/g, '');
    if (!s) return null;
    s = s.replace(/^(?:group|小组)/i, '').replace(/^第/, '').replace(/组$/, '');
    s = s.toUpperCase();
    if (/^[A-Z]+$/.test(s)) return s;
    if (/^\d+$/.test(s)) {
      var n = parseInt(s, 10);
      if (n >= 1 && n <= 702) return util.groupLabel(n - 1);
    }
    return null;
  }

  /** A→0, B→1, … Z→25, AA→26 (Excel 列名序号) */
  function groupLabelIndex(label) {
    var n = 0;
    for (var i = 0; i < label.length; i++) n = n * 26 + (label.charCodeAt(i) - 64);
    return n - 1;
  }

  function normalizeKey(k) {
    return text(k).toLowerCase().replace(/[\s_\-]/g, '');
  }

  function hasAny(idx, keys) {
    for (var i = 0; i < keys.length; i++) if (idx[keys[i]] != null) return true;
    return false;
  }

  /** 找表头：在前 maxScan 行中找满足 requireFn 的行 */
  function findHeader(rows, aliases, requireFn, maxScan) {
    var limit = Math.min(rows.length, maxScan || 6);
    for (var r = 0; r < limit; r++) {
      var row = rows[r] || [];
      var idx = {};
      for (var c = 0; c < row.length; c++) {
        var nk = normalizeKey(row[c]);
        if (!nk) continue;
        Object.keys(aliases).forEach(function (key) {
          if (idx[key] != null) return;
          var hit = aliases[key].some(function (a) { return normalizeKey(a) === nk; });
          if (hit) idx[key] = c;
        });
      }
      if (requireFn(idx)) return { row: r, idx: idx };
    }
    return null;
  }

  /* ==================== 表头别名 ==================== */

  var GROUP_ALIASES = {
    group: ['小组', '组别', '组', 'group', 'groupname', '分组'],
    slot: ['位置', '位次', 'slot', 'pos', 'position', '序号'],
    id: ['id', '选手id', '编号', 'entryid'],
    entryName: ['参赛名', '姓名', '名称', '选手', '组合', 'entryname', 'entry', 'name'],
    player1: ['player1', '球员1', '选手1', 'p1', '队员1'],
    player2: ['player2', '球员2', '选手2', 'p2', '队员2'],
    groupPoints: ['积分', '组合积分', '分数', 'grouppoints', 'points'],
    seedRank: ['种子序', '种子', '种子号', 'seed', 'seedrank'],
    rank: ['排名', '名次', '录入排名', 'rank'],
    tier: ['档位', '档', 'tier'],
    remark: ['备注', '说明', 'remark', 'note'],
    qualRank: ['出线名次', '出线', '晋级名次', 'qualrank', 'advance']
  };

  var MATCH_ALIASES = {
    group: ['组别', '小组', '组', 'group', 'stage'],
    matchNum: ['场次', '场次号', '编号', 'no', 'matchnum', '序号'],
    players: ['对阵', '对阵双方', 'players', '对阵选手'],
    p1: ['选手a', '选手1', '球员1', '甲', 'player1', 'a', '主队'],
    p2: ['选手b', '选手2', '球员2', '乙', 'player2', 'b', '客队'],
    score: ['比分', 'score', '局比分'],
    winner: ['胜者', 'winner', '获胜者'],
    sets: ['局分', 'sets', '小分', '各局比分'],
    status: ['状态', 'status', '比赛状态']
  };

  /* ==================== 小组抽签表解析 ==================== */

  function makeNumError(where, label, raw, errors) {
    errors.push(where + '：' + label + '“' + text(raw) + '”不是有效数字。');
  }

  /**
   * 收口：把小组标签、成员、位置、编号、重名、单双打一致性全部校验并规范化。
   * @param {Array<{label, members:Array<{entry:Object, qualRank?:*, slot?:*}>}>} rawGroups
   * @param {{eventType?:string, fileEventType?:string}} opts
   */
  function finalizeGroups(rawGroups, opts) {
    opts = opts || {};
    var errors = [], notices = [];
    var fileEventType = opts.fileEventType || null;
    var eventType = opts.eventType || fileEventType || 'singles';
    eventType = eventType === 'doubles' ? 'doubles' : 'singles';

    if (fileEventType && opts.eventType && fileEventType !== opts.eventType) {
      errors.push('抽签表是' + eventLabel(fileEventType) + '，而当前选择的是' +
        eventLabel(opts.eventType) + '；请切换比赛类型后再导入。');
    }

    /* 1) 小组标签 → 排序 → 连续性 */
    var list = [];
    (rawGroups || []).forEach(function (rg, i) {
      var label = normalizeGroupLabel(rg.label);
      if (label == null) {
        errors.push('小组标签“' + text(rg.label) + '”（第 ' + (i + 1) + ' 组）无法识别，请使用 A、B、C 或 1、2、3。');
        return;
      }
      list.push({ label: label, index: groupLabelIndex(label), raw: rg });
    });
    var seenLabel = {};
    list.forEach(function (it) {
      if (seenLabel[it.label]) errors.push('小组标签“' + it.label + '”重复出现。');
      seenLabel[it.label] = true;
    });
    list.sort(function (a, b) { return a.index - b.index; });
    list.forEach(function (it, i) {
      if (it.index !== i) {
        errors.push('小组标签必须从 A 开始连续（A、B、C…）或 1、2、3…；当前有“' + it.label + '”但缺少前面的组。');
      }
    });
    if (!list.length) errors.push('抽签表中没有小组。');

    /* 2) 成员规范化（先收集，再统一生成 id / 排序） */
    var allMembers = [];
    var usedNames = {};
    var usedProvidedIds = {};
    list.forEach(function (it, gi) {
      var gLabel = util.groupLabel(gi);
      var members = [];
      (it.raw.members || []).forEach(function (rm, mi) {
        var rawEntry = (rm && rm.entry) ? rm.entry : (rm || {});
        var where = gLabel + ' 组（第 ' + (mi + 1) + ' 名）';

        var hadId = rawEntry.id != null && text(rawEntry.id) !== '';
        var rawPlayers = rawEntry.players;
        var e = TT.normalizeEntry({
          id: hadId ? text(rawEntry.id) : undefined,
          players: rawPlayers,
          name: rawEntry.name,
          seedRank: rawEntry.seedRank,
          tier: rawEntry.tier,
          rank: rawEntry.rank,
          groupPoints: rawEntry.groupPoints != null ? rawEntry.groupPoints : rawEntry.points,
          remark: rawEntry.remark
        }, allMembers.length);

        /* 数值字段：非空但非法时明确报错（normalizeEntry 会把非法值变成 null） */
        var numChecks = [
          ['seedRank', '种子序'], ['tier', '档位'], ['rank', '排名'],
          ['groupPoints', '积分']
        ];
        numChecks.forEach(function (pair) {
          var rawVal = rawEntry[pair[0]];
          if (pair[0] === 'groupPoints' && (rawVal == null || text(rawVal) === '')) rawVal = rawEntry.points;
          if (rawVal == null || text(rawVal) === '') return;
          var n = parseNumber(rawVal);
          if (n == null || isNaN(n)) makeNumError(where, pair[1], rawVal, errors);
        });

        var players = e.players.filter(Boolean);
        if (eventType === 'doubles') {
          if (players.length !== 2) {
            errors.push(where + '：“' + (util.entryName(e) || '（空）') + '”不是双打组合（需要 2 名球员）。');
          }
        } else {
          if (players.length < 1) errors.push(where + '：缺少参赛名。');
          if (players.length > 1) {
            errors.push(where + '：“' + util.entryName(e) + '”包含 2 名球员，但与当前比赛类型（单打）不一致。');
          }
        }

        var name = util.entryName(e);
        var key = canonName(name);
        if (key) {
          if (usedNames[key]) {
            errors.push('选手/组合“' + name + '”重复出现（' + usedNames[key] + ' 与 ' + gLabel +
              ' 组），无法按姓名匹配比赛记录，请改为唯一名称或补充 id。');
          } else {
            usedNames[key] = gLabel + ' 组';
          }
        }

        /* 位置 */
        var slotRaw = rm && rm.slot;
        var slot = null;
        if (slotRaw != null && text(slotRaw) !== '') {
          slot = parseNumber(slotRaw);
          if (slot == null || isNaN(slot) || slot < 1 || Math.floor(slot) !== slot) {
            errors.push(where + '：位置“' + text(slotRaw) + '”必须是从 1 开始的整数。');
            slot = null;
          }
        }
        if (slot == null) slot = mi + 1;

        /* 出线名次（表格标记） */
        var qrRaw = rm && rm.qualRank;
        var qr = null;
        if (qrRaw != null && text(qrRaw) !== '') {
          qr = parseNumber(qrRaw);
          if (qr == null || isNaN(qr) || qr < 1 || Math.floor(qr) !== qr) {
            errors.push(where + '：出线名次“' + text(qrRaw) + '”必须是从 1 开始的整数。');
            qr = null;
          }
        }

        var member = {
          entry: e,
          name: name,
          key: key,
          slot: slot,
          qualRank: qr,
          hadId: hadId,
          order: mi,
          groupLabel: gLabel,
          groupIndex: gi
        };
        if (hadId) {
          if (usedProvidedIds[e.id]) errors.push('参赛单元 id“' + e.id + '”重复。');
          usedProvidedIds[e.id] = true;
        }
        members.push(member);
        allMembers.push(member);
      });

      /* 组内按位置排序；重复位置报错；缺口按顺序重排 */
      var seenSlots = {};
      members.forEach(function (m) {
        if (seenSlots[m.slot]) {
          errors.push(gLabel + ' 组：位置 ' + m.slot + ' 重复（“' + m.name + '”）。');
        }
        seenSlots[m.slot] = true;
      });
      members.sort(function (a, b) { return (a.slot - b.slot) || (a.order - b.order); });
      var needRenumber = members.some(function (m, i) { return m.slot !== i + 1; });
      if (needRenumber) {
        notices.push(gLabel + ' 组的位置序号不连续，已按导入顺序重排为 1–' + members.length + '。');
      }
      members.forEach(function (m, i) { m.slot = i + 1; });

      /* 组内出线名次不能重复 */
      var seenQr = {};
      members.forEach(function (m) {
        if (m.qualRank == null) return;
        if (seenQr[m.qualRank]) errors.push(gLabel + ' 组：出线名次 ' + m.qualRank + ' 重复。');
        seenQr[m.qualRank] = true;
      });

      if (members.length < 2) notices.push(gLabel + ' 组只有 ' + members.length + ' 人，无法正常进行小组赛。');

      it.members = members;
      it.groupLabel = gLabel;
    });

    /* 3) 生成缺失 id（按“组-位置”稳定生成，避开已有 id） */
    var usedIds = {};
    allMembers.forEach(function (m) { if (m.hadId) usedIds[m.entry.id] = true; });
    allMembers.forEach(function (m) {
      if (m.hadId) return;
      var base = 'ig-' + m.groupLabel + '-' + m.slot;
      var id = base, n = 1;
      while (usedIds[id]) { n++; id = base + '-' + n; }
      usedIds[id] = true;
      m.entry.id = id;
    });

    if (errors.length) {
      return { ok: false, errors: errors, notices: notices, eventType: eventType, groups: [] };
    }

    var groups = list.map(function (it, gi) {
      var members = it.members.map(function (m) {
        m.entry.name = util.entryName(m.entry);
        m.entry.qualRank = m.qualRank == null ? null : m.qualRank;
        m.entry.slot = m.slot;
        m.entry.qualified = m.qualRank != null;
        return m.entry;
      });
      return {
        label: it.groupLabel,
        index: gi,
        size: members.length,
        members: members,
        qualRanks: it.members.map(function (m) { return m.qualRank == null ? null : m.qualRank; })
      };
    });

    return {
      ok: true, errors: [], notices: notices, eventType: eventType,
      groups: groups, entries: groups.reduce(function (acc, g) { return acc.concat(g.members); }, [])
    };
  }

  /**
   * 解析抽签表 JSON（table-tennis-draw/groups@1.1.0、table-tennis-draw@1.0.0、通用 entries/groups）
   */
  function parseGroupJson(data, opts) {
    opts = opts || {};
    var errors = [], notices = [];
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, errors: ['抽签表 JSON 顶层应为对象（含 entries / groups）。'], notices: notices };
    }
    var schema = text(data.schema);
    var entries = Array.isArray(data.entries) ? data.entries : [];
    var rawGroups = data.groups;
    if (!Array.isArray(rawGroups)) {
      if (Array.isArray(data.groupsList)) rawGroups = data.groupsList;
      else return { ok: false, errors: ['抽签表 JSON 中没有 groups 数组。'], notices: notices };
    }

    var fileEventType = null;
    if (text(data.eventType)) fileEventType = text(data.eventType);
    else if (data.event && text(data.event.type)) fileEventType = text(data.event.type);
    fileEventType = fileEventType === 'doubles' ? 'doubles' : (fileEventType === 'singles' ? 'singles' : null);

    var qFromFile = null;
    if (data.config && data.config.qualifiersPerGroup != null) qFromFile = Number(data.config.qualifiersPerGroup);
    else if (data.event && data.event.qualifiersPerGroup != null) qFromFile = Number(data.event.qualifiersPerGroup);

    var seed = null;
    if (data.randomSeed != null) seed = data.randomSeed;
    else if (data.event && data.event.randomSeed != null) seed = data.event.randomSeed;

    var meta = {};
    if (data.config) {
      if (data.config.seedCount != null) meta.seedCount = Number(data.config.seedCount);
      if (data.config.tierCount != null) meta.tierCount = Number(data.config.tierCount);
    } else if (data.event) {
      if (data.event.seedCount != null) meta.seedCount = Number(data.event.seedCount);
      if (data.event.tierCount != null) meta.tierCount = Number(data.event.tierCount);
    }

    /* entries 索引（id → entry） */
    var entryById = {};
    var entryByName = {};
    entries.forEach(function (e) {
      if (!e || typeof e !== 'object') return;
      if (e.id != null) entryById[text(e.id)] = e;
      var nm = e.name != null ? e.name : util.entryName(TT.normalizeEntry(e, 0));
      if (nm) entryByName[canonName(nm)] = e;
    });

    /* 全量导出的 knockout.qualifiers 也可作为出线标记 */
    var knockoutQual = {};
    if (data.knockout && Array.isArray(data.knockout.qualifiers)) {
      data.knockout.qualifiers.forEach(function (q) {
        if (q && q.entryId != null && q.rank != null) knockoutQual[text(q.entryId)] = Number(q.rank);
      });
    }

    var groups = rawGroups.map(function (g, gi) {
      var label = g && g.label != null ? g.label : (g && g.index != null ? util.groupLabel(Number(g.index)) : util.groupLabel(gi));
      var rawMembers = (g && (g.members || g.slots)) || [];
      var picks = (g && Array.isArray(g.picks)) ? g.picks.map(function (x) { return text(x); }) : [];
      var members = rawMembers.map(function (rm, mi) {
        var base = (rm && typeof rm === 'object' && !Array.isArray(rm)) ? rm : { name: rm };
        var memberEntry = null;
        if (base.entryId != null) memberEntry = entryById[text(base.entryId)] || null;
        if (!memberEntry && base.id != null) memberEntry = entryById[text(base.id)] || null;
        if (!memberEntry && base.name != null) memberEntry = entryByName[canonName(base.name)] || null;

        var merged = {};
        if (memberEntry) {
          Object.keys(memberEntry).forEach(function (k) { merged[k] = memberEntry[k]; });
        }
        Object.keys(base).forEach(function (k) {
          if (k === 'entryId') return;
          if (base[k] != null) merged[k] = base[k];
        });
        /* 合并时名字/players 以成员记录优先，但缺 participants 时用 entries 的 */
        if (!merged.players && memberEntry && memberEntry.players) merged.players = memberEntry.players;
        if (!merged.name && memberEntry && memberEntry.name) merged.name = memberEntry.name;
        if (merged.id == null) merged.id = base.entryId || base.id || (memberEntry && memberEntry.id);

        var qr = base.qualRank != null ? base.qualRank : null;
        var memberId = base.entryId != null ? text(base.entryId) : (base.id != null ? text(base.id) : '');
        if (qr == null && memberId) {
          var pi = picks.indexOf(memberId);
          if (pi >= 0) qr = pi + 1;
        }
        if (qr == null && base.entryId != null && knockoutQual[text(base.entryId)] != null) {
          qr = knockoutQual[text(base.entryId)];
        }
        if (qr == null && merged.id != null && knockoutQual[text(merged.id)] != null) {
          qr = knockoutQual[text(merged.id)];
        }
        if (base.qualRank != null && picks.length) {
          var byPicks = picks.indexOf(memberId);
          if (byPicks >= 0 && byPicks + 1 !== Number(base.qualRank)) {
            notices.push((label || util.groupLabel(gi)) + ' 组：成员 qualRank 与 picks 顺序不一致，已以 qualRank 为准。');
          }
        }

        return {
          entry: merged,
          slot: base.slot != null ? base.slot : (mi + 1),
          qualRank: qr
        };
      });

      /* 若 groups 自带 picks 但没有 qualRank/knockout，picks 顺序亦可作标记 */
      if (picks.length) {
        members.forEach(function (m) {
          if (m.qualRank != null) return;
          var id = m.entry.id != null ? text(m.entry.id) : (m.entry.entryId != null ? text(m.entry.entryId) : '');
          var idx = picks.indexOf(id);
          if (idx >= 0) m.qualRank = idx + 1;
        });
      }
      return { label: label, members: members };
    });

    var res = finalizeGroups(groups, {
      eventType: opts.eventType || fileEventType || 'singles',
      fileEventType: fileEventType
    });
    res.notices = notices.concat(res.notices || []);
    res.qualifiersPerGroup = isFinite(qFromFile) && qFromFile >= 1 ? qFromFile : null;
    res.seed = seed;
    res.meta = meta;
    res.sourceFormat = 'json';
    res.sourceSchema = schema || null;
    return res;
  }

  /**
   * 解析抽签表 CSV/XLSX 行
   */
  function parseGroupRows(rows, opts) {
    opts = opts || {};
    var errors = [], notices = [];
    rows = rows || [];
    if (!rows.length) return { ok: false, errors: ['抽签表文件为空。'], notices: notices };
    var eventType = opts.eventType === 'doubles' ? 'doubles' : 'singles';

    var hd = findHeader(rows, GROUP_ALIASES, function (idx) {
      return idx.group != null && hasAny(idx, ['entryName', 'player1', 'player2']);
    }, 6);
    if (!hd) {
      return {
        ok: false,
        errors: ['抽签表第 1 行未识别到表头：至少需要“小组”列，以及“参赛名”或“球员1/球员2”列（模板见“下载分组表模板”）。'],
        notices: notices
      };
    }
    var idx = hd.idx;
    var byLabel = {};
    var order = [];

    function get(row, key) {
      var i = idx[key];
      if (i == null) return '';
      return row[i] == null ? '' : text(row[i]);
    }

    for (var r = hd.row + 1; r < rows.length; r++) {
      var row = rows[r] || [];
      var where = '抽签表第 ' + (r + 1) + ' 行';
      var groupRaw = get(row, 'group');
      var entryName = get(row, 'entryName');
      var p1 = get(row, 'player1');
      var p2 = get(row, 'player2');
      if (!groupRaw && !entryName && !p1 && !p2) continue;
      if (!groupRaw) {
        errors.push(where + '：缺少小组。');
        continue;
      }
      var label = normalizeGroupLabel(groupRaw);
      if (label == null) {
        errors.push(where + '：小组“' + groupRaw + '”无法识别。');
        continue;
      }
      var players;
      if (eventType === 'doubles') {
        if (p1 || p2) {
          players = [p1, p2];
        } else {
          var parts = entryName.replace(/[／|｜]/g, '/').split('/').map(function (x) { return x.trim(); }).filter(Boolean);
          players = parts.slice(0, 2);
          if (parts.length > 2) notices.push(where + '：双打组合“' + entryName + '”超过 2 人，已取前 2 人。');
        }
      } else {
        players = [p1 || entryName || p2];
        /* 单打行如果同时出现两名球员，交给 finalizeGroups 报“与单打不一致”，不静默丢弃 */
        if (p2 && (p1 || entryName)) players.push(p2);
      }
      if (!players[0] && !players[1]) {
        errors.push(where + '：缺少参赛名。');
        continue;
      }

      var entry = {
        id: get(row, 'id') || undefined,
        players: players,
        seedRank: get(row, 'seedRank') === '' ? null : get(row, 'seedRank'),
        tier: get(row, 'tier') === '' ? null : get(row, 'tier'),
        rank: get(row, 'rank') === '' ? null : get(row, 'rank'),
        groupPoints: get(row, 'groupPoints') === '' ? null : get(row, 'groupPoints'),
        remark: get(row, 'remark')
      };
      if (entry.id === '') entry.id = undefined;

      if (!byLabel[label]) { byLabel[label] = { label: label, members: [] }; order.push(label); }
      byLabel[label].members.push({
        entry: entry,
        slot: get(row, 'slot') === '' ? null : get(row, 'slot'),
        qualRank: get(row, 'qualRank') === '' ? null : get(row, 'qualRank')
      });
    }

    var rawGroups = order.map(function (l) { return byLabel[l]; });
    var res = finalizeGroups(rawGroups, { eventType: eventType, fileEventType: null });
    res.notices = notices.concat(res.notices || []);
    res.qualifiersPerGroup = null;
    res.seed = null;
    res.meta = {};
    res.sourceFormat = 'rows';
    return res;
  }

  /* ==================== 比赛记录解析 ==================== */

  function splitPlayersText(s) {
    var str = text(s);
    if (!str) return ['', ''];
    var parts = str.split(/\s+(?:vs\.?|VS)\s+/i);
    if (parts.length < 2) parts = str.split(/\s*【对决】\s*/);
    if (parts.length < 2) parts = str.split(/\s+(?:vs\.?|VS)\s+/i);
    if (parts.length < 2) parts = str.split(/\s+VS\s+/);
    if (parts.length < 2) parts = str.split(/\s+对\s+/);
    if (parts.length < 2) parts = str.split(/\s*vs\.?\s*/i);
    if (parts.length >= 2) return [text(parts[0]), text(parts.slice(1).join(' vs '))];
    return [str, ''];
  }

  function isByeName(s) {
    var t = text(s).replace(/\s+/g, '');
    return !t || /^(轮空|bye|Bye|BYE|-|—|--|——)$/.test(t);
  }

  function normalizeStatus(raw, hasResult) {
    var t = text(raw).toLowerCase().replace(/\s+/g, '');
    if (!t) return hasResult ? 'completed' : 'pending';
    if (['completed', '完成', '已完成', '完赛'].indexOf(t) >= 0) return 'completed';
    if (['bye', '轮空'].indexOf(t) >= 0) return 'bye';
    if (['default', '弃赛', '弃权', 'defaultwin', 'walkover', 'w/o'].indexOf(t) >= 0) return 'default';
    if (['cancelled', 'canceled', '取消', '取消比赛'].indexOf(t) >= 0) return 'cancelled';
    if (['pending', '未完成', '未开始', '进行中', 'scheduled', 'inprogress', '未定'].indexOf(t) >= 0) return 'pending';
    return 'unknown';
  }

  function parseScore(raw) {
    if (raw == null || text(raw) === '') return null;
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      var a = parseNumber(raw.p1 != null ? raw.p1 : raw.a);
      var b = parseNumber(raw.p2 != null ? raw.p2 : raw.b);
      if (a != null && b != null && !isNaN(a) && !isNaN(b)) return { p1: a, p2: b };
      return { error: true };
    }
    if (Array.isArray(raw) && raw.length === 2) {
      var x = parseNumber(raw[0]), y = parseNumber(raw[1]);
      if (x != null && y != null && !isNaN(x) && !isNaN(y)) return { p1: x, p2: y };
      return { error: true };
    }
    var s = text(raw);
    if (!s || s === '—' || s === '无比分' || s === '未定') return null;
    var m = /(\d+)\s*[-:：]\s*(\d+)/.exec(s);
    if (!m) return { error: true };
    return { p1: parseInt(m[1], 10), p2: parseInt(m[2], 10) };
  }

  function pushSet(out, a, b) {
    if (a == null || b == null) return;
    if (isNaN(a) || isNaN(b)) return;
    out.push({ p1: a, p2: b });
  }

  function parseSets(raw) {
    var out = [];
    if (raw == null || raw === '') return out;
    if (Array.isArray(raw)) {
      raw.forEach(function (item) {
        if (typeof item === 'string') {
          var re = /(\d+)\s*[-:：]\s*(\d+)/g, m;
          while ((m = re.exec(item))) pushSet(out, parseInt(m[1], 10), parseInt(m[2], 10));
        } else if (item && typeof item === 'object') {
          pushSet(out, parseNumber(item.p1 != null ? item.p1 : item.a), parseNumber(item.p2 != null ? item.p2 : item.b));
        }
      });
      return out;
    }
    var s = text(raw);
    var re2 = /(\d+)\s*[-:：]\s*(\d+)/g, m2;
    while ((m2 = re2.exec(s))) pushSet(out, parseInt(m2[1], 10), parseInt(m2[2], 10));
    return out;
  }

  /**
   * 把一条原始比赛记录规范化。语法/结果矛盾直接报错；未完成类状态跳过并稍后给警告。
   * @returns {Object|null} match 或 null（出错时）
   */
  function normalizeMatch(raw, where, errors, notices) {
    raw = raw || {};
    var playersRaw = raw.players;
    var p1 = '', p2 = '';
    if (Array.isArray(playersRaw)) {
      p1 = text(playersRaw[0]);
      p2 = text(playersRaw[1] != null ? playersRaw[1] : '');
    } else if (playersRaw != null && text(playersRaw) !== '') {
      var sp = splitPlayersText(playersRaw);
      p1 = sp[0]; p2 = sp[1];
    }
    if (!p1 && raw.playerA != null) p1 = text(raw.playerA);
    if (!p1 && raw.p1 != null) p1 = text(raw.p1);
    if (!p1 && raw.a != null) p1 = text(raw.a);
    if (!p2 && raw.playerB != null) p2 = text(raw.playerB);
    if (!p2 && raw.p2 != null) p2 = text(raw.p2);
    if (!p2 && raw.b != null) p2 = text(raw.b);

    if (!p1 && !p2) {
      errors.push(where + '：缺少对阵双方。');
      return null;
    }
    if (!p1) { p1 = p2; p2 = ''; }

    var groupRaw = raw.stage != null ? raw.stage : (raw.group != null ? raw.group : raw.groupLabel);
    var groupLabel = null;
    if (groupRaw != null && text(groupRaw) !== '') {
      groupLabel = normalizeGroupLabel(groupRaw);
      if (groupLabel == null) {
        errors.push(where + '：组别“' + text(groupRaw) + '”无法识别。');
        return null;
      }
    }

    var scoreRaw = raw.score != null ? raw.score : raw.scores;
    var score = parseScore(scoreRaw);
    var setsRaw = (raw.details && raw.details.sets != null) ? raw.details.sets
      : (raw.sets != null ? raw.sets : raw.setScores);
    var sets = parseSets(setsRaw);
    if (score && score.error) {
      errors.push(where + '：比分“' + text(scoreRaw) + '”无法解析（需形如 3-2）。');
      return null;
    }
    var winnerRaw = raw.winner != null ? raw.winner : raw.win;
    var winner = text(winnerRaw);
    var hasResult = !!score || !!winner;
    var status = normalizeStatus(raw.status, hasResult);
    if (status === 'unknown') {
      errors.push(where + '：状态“' + text(raw.status) + '”无法识别（支持 已完成/completed、轮空/bye、弃赛/default、取消/cancelled、未完成）。');
      return null;
    }

    var p1Key = canonName(p1), p2Key = canonName(p2);
    var winnerKey = winner ? canonName(winner) : '';

    if (winner) {
      if (winnerKey !== p1Key && winnerKey !== p2Key) {
        errors.push(where + '：胜者“' + winner + '”不在对阵双方（' + p1 + ' vs ' + p2 + '）中。');
        return null;
      }
    }

    if (status === 'completed') {
      if (!score && !winner) {
        errors.push(where + '：已完成的比赛缺少比分或胜者，无法判定胜负。');
        return null;
      }
      if (score) {
        if (score.p1 === score.p2) {
          errors.push(where + '：比分 ' + score.p1 + '-' + score.p2 + ' 不可能决出胜者。');
          return null;
        }
        var inferred = score.p1 > score.p2 ? p1 : p2;
        if (winner && canonName(inferred) !== winnerKey) {
          errors.push(where + '：比分 ' + score.p1 + '-' + score.p2 + ' 与胜者“' + winner + '”矛盾。');
          return null;
        }
        if (!winner) winner = inferred;
      } else {
        notices.push(where + '：没有比分，仅按胜者“' + winner + '”记胜负，局分/净胜分按 0 计。');
      }
    } else if (status === 'bye') {
      if (!winner) {
        if (isByeName(p2)) winner = p1;
        else if (isByeName(p1)) { winner = p2; var tmp = p1; p1 = p2; p2 = tmp; }
        else winner = p1;
      }
      p1Key = canonName(p1);
      p2Key = canonName(p2);
      winnerKey = canonName(winner);
      if (winnerKey !== p1Key && winnerKey !== p2Key) {
        errors.push(where + '：轮空比赛的胜者“' + winner + '”不在对阵中。');
        return null;
      }
    }

    return {
      where: where,
      groupLabel: groupLabel,
      matchNum: raw.matchNum != null ? raw.matchNum : (raw.no != null ? raw.no : null),
      p1: p1, p2: p2,
      p1Key: p1Key, p2Key: p2Key,
      winner: winner || '',
      winnerKey: winnerKey,
      status: status,
      score: score,
      sets: sets
    };
  }

  /**
   * 解析比赛记录 JSON（QTTF matchdata.json 或兼容结构）
   */
  function parseMatchJson(data) {
    var errors = [], notices = [];
    if (!data || typeof data !== 'object') {
      return { ok: false, errors: ['比赛记录 JSON 顶层应为对象或数组。'], notices: notices, matches: [], playerData: null };
    }
    var list = null;
    if (Array.isArray(data)) list = data;
    else if (data.matchData && Array.isArray(data.matchData.groupStage)) list = data.matchData.groupStage;
    else if (Array.isArray(data.groupStage)) list = data.groupStage;
    else if (Array.isArray(data.matches)) list = data.matches;
    else if (data.matchData && Array.isArray(data.matchData.matches)) list = data.matchData.matches;
    if (!list) {
      return {
        ok: false,
        errors: ['比赛记录 JSON 中没有找到小组赛数组（需要 matchData.groupStage、groupStage 或 matches）。'],
        notices: notices, matches: [], playerData: null
      };
    }

    var playerData = null;
    if (data.playerData && typeof data.playerData === 'object') playerData = data.playerData;
    else if (data.matchData && data.matchData.playerData && typeof data.matchData.playerData === 'object') playerData = data.matchData.playerData;

    var matches = [];
    list.forEach(function (raw, i) {
      if (raw && typeof raw === 'object' && raw.details && raw.details.category === 'knockout') return;
      var m = normalizeMatch(raw, '比赛记录第 ' + (i + 1) + ' 条', errors, notices);
      if (m) matches.push(m);
    });
    return { ok: errors.length === 0, errors: errors, notices: notices, matches: matches, playerData: playerData, sourceFormat: 'json' };
  }

  /**
   * 解析比赛记录 CSV/XLSX 行
   */
  function parseMatchRows(rows) {
    var errors = [], notices = [];
    rows = rows || [];
    if (!rows.length) return { ok: false, errors: ['比赛记录文件为空。'], notices: notices, matches: [], playerData: null };
    var hd = findHeader(rows, MATCH_ALIASES, function (idx) {
      return idx.players != null || (idx.p1 != null && idx.p2 != null) || idx.p1 != null || idx.p2 != null;
    }, 6);
    if (!hd) {
      return {
        ok: false,
        errors: ['比赛记录第 1 行未识别到表头：至少需要“对阵”列，或“选手A / 选手B”两列（模板见“下载比赛记录模板”）。'],
        notices: notices, matches: [], playerData: null
      };
    }
    var idx = hd.idx;
    function get(row, key) {
      var i = idx[key];
      if (i == null) return '';
      return row[i] == null ? '' : text(row[i]);
    }
    var matches = [];
    for (var r = hd.row + 1; r < rows.length; r++) {
      var row = rows[r] || [];
      var playersCol = get(row, 'players');
      var a = get(row, 'p1'), b = get(row, 'p2');
      var group = get(row, 'group');
      var score = get(row, 'score');
      var winner = get(row, 'winner');
      var sets = get(row, 'sets');
      var status = get(row, 'status');
      var matchNum = get(row, 'matchNum');
      if (!playersCol && !a && !b && !group && !score && !winner && !status) continue;
      var raw = {
        stage: group || null,
        matchNum: matchNum === '' ? null : matchNum,
        players: playersCol || null,
        playerA: a || null,
        playerB: b || null,
        score: score || null,
        winner: winner || null,
        sets: sets || null,
        status: status || null
      };
      var m = normalizeMatch(raw, '比赛记录第 ' + (r + 1) + ' 行', errors, notices);
      if (m) matches.push(m);
    }
    return { ok: errors.length === 0, errors: errors, notices: notices, matches: matches, playerData: null, sourceFormat: 'rows' };
  }

  /* ==================== 小组排名计算 ==================== */

  function newStats(member, key) {
    return {
      entryId: member.id,
      name: member.name || util.entryName(member),
      key: key,
      played: 0, win: 0, loss: 0,
      setsFor: 0, setsAgainst: 0, setDiff: 0,
      pointsFor: 0, pointsAgainst: 0, pointDiff: 0,
      direct: {},
      rank: 0,
      computedQualRank: null,
      tableQualRank: member.qualRank == null ? null : member.qualRank,
      qualRank: null
    };
  }

  function compareStandings(a, b) {
    if (b.win !== a.win) return b.win - a.win;
    if (a.loss !== b.loss) return a.loss - b.loss;
    if (b.setDiff !== a.setDiff) return b.setDiff - a.setDiff;
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    var aBeatB = a.direct[b.key] || 0;
    var bBeatA = b.direct[a.key] || 0;
    if (aBeatB !== bBeatA) return bBeatA - aBeatB;
    return a.name.localeCompare(b.name, 'zh');
  }

  function sameExceptName(a, b) {
    return a.win === b.win && a.loss === b.loss && a.setDiff === b.setDiff &&
      a.pointDiff === b.pointDiff &&
      (a.direct[b.key] || 0) === (b.direct[a.key] || 0);
  }

  /**
   * 计算每组排名与最终出线名次。
   * @param {Array} groups finalizeGroups 的 groups
   * @param {Array} matches parseMatchJson/Rows 的 matches
   * @param {{q:number, mode:'auto'|'matches'|'table'}} opts
   */
  function computeStandings(groups, matches, opts) {
    opts = opts || {};
    var errors = [], notices = [];
    var q = Math.max(1, Math.floor(opts.q || 1));
    var mode = opts.mode === 'matches' || opts.mode === 'table' ? opts.mode : 'auto';

    var statsByGroup = [];
    var nameMap = {};
    var groupByLabel = {};
    groups.forEach(function (g, gi) {
      var map = {};
      var rows = [];
      g.members.forEach(function (m) {
        var key = canonName(m.name || util.entryName(m));
        var st = newStats(m, key);
        map[key] = st;
        rows.push(st);
        nameMap[key] = { gi: gi, member: m, stats: st };
      });
      statsByGroup.push({ map: map, rows: rows });
      groupByLabel[g.label] = gi;
    });

    var hasAny = groups.map(function () { return false; });
    var hasCounted = groups.map(function () { return false; });
    var skipped = groups.map(function () { return { 'default': 0, cancelled: 0, pending: 0 }; });
    var pairSeen = groups.map(function () { return {}; });

    matches.forEach(function (m, mi) {
      var where = m.where || ('比赛记录第 ' + (mi + 1) + ' 条');
      var p1Info = m.p1Key ? nameMap[m.p1Key] : null;
      var p2Info = m.p2Key ? nameMap[m.p2Key] : null;
      var gi = null;

      if (m.groupLabel) {
        if (groupByLabel[m.groupLabel] == null) {
          errors.push(where + '：组别“' + m.groupLabel + '”在小组签表中不存在。');
          return;
        }
        gi = groupByLabel[m.groupLabel];
      } else if (m.status === 'bye') {
        var winInfo = nameMap[m.winnerKey];
        if (!winInfo) {
          errors.push(where + '：轮空比赛的胜者“' + m.winner + '”不在小组签表中。');
          return;
        }
        gi = winInfo.gi;
      } else if (m.status === 'completed') {
        if (!p1Info) { errors.push(where + '：选手“' + m.p1 + '”不在小组签表中。'); return; }
        if (!p2Info) { errors.push(where + '：选手“' + m.p2 + '”不在小组签表中。'); return; }
        if (p1Info.gi !== p2Info.gi) {
          errors.push(where + '：选手“' + m.p1 + '”（' + groups[p1Info.gi].label + ' 组）与“' + m.p2 +
            '”（' + groups[p2Info.gi].label + ' 组）不在同一小组，不能对阵。');
          return;
        }
        gi = p1Info.gi;
      } else {
        /* 弃赛/取消/未完成：尽量定位小组，定位失败只警告并跳过 */
        if (p1Info && p2Info && p1Info.gi !== p2Info.gi) {
          errors.push(where + '：对阵双方不在同一小组。');
          return;
        }
        gi = p1Info ? p1Info.gi : (p2Info ? p2Info.gi : null);
        if (gi == null) {
          notices.push(where + '：无法确定所属小组，已跳过（状态 ' + m.status + '）。');
          return;
        }
      }

      hasAny[gi] = true;

      if (m.status === 'default' || m.status === 'cancelled' || m.status === 'pending') {
        skipped[gi][m.status]++;
        if (m.status === 'default' || m.status === 'cancelled') {
          notices.push(where + '：' + eventLabelOfStatus(m.status) + '，未计入小组排名（' +
            groups[gi].label + ' 组）。');
        }
        return;
      }

      if (m.status === 'completed') {
        if (!p1Info) { errors.push(where + '：选手“' + m.p1 + '”不在小组签表中。'); return; }
        if (!p2Info) { errors.push(where + '：选手“' + m.p2 + '”不在小组签表中。'); return; }
        if (p1Info.gi !== p2Info.gi) {
          errors.push(where + '：选手“' + m.p1 + '”（' + groups[p1Info.gi].label + ' 组）与“' + m.p2 +
            '”（' + groups[p2Info.gi].label + ' 组）不在同一小组，不能对阵。');
          return;
        }
        if (p1Info.gi !== gi || p2Info.gi !== gi) {
          errors.push(where + '：对阵双方必须都是 ' + groups[gi].label + ' 组成员。');
          return;
        }
        hasCounted[gi] = true;
        var s1 = statsByGroup[gi].map[m.p1Key];
        var s2 = statsByGroup[gi].map[m.p2Key];
        if (!s1 || !s2) {
          errors.push(where + '：选手不在 ' + groups[gi].label + ' 组签表中。');
          return;
        }
        var pairKey = [m.p1Key, m.p2Key].sort().join('|');
        if (pairSeen[gi][pairKey]) {
          notices.push(where + '：' + groups[gi].label + ' 组“' + m.p1 + ' vs ' + m.p2 +
            '”的比赛记录重复出现，已按两条计入，请核对。');
        }
        pairSeen[gi][pairKey] = true;

        s1.played++; s2.played++;
        var sw1 = 0, sw2 = 0;
        if (m.score) { sw1 = m.score.p1; sw2 = m.score.p2; }
        s1.setsFor += sw1; s1.setsAgainst += sw2;
        s2.setsFor += sw2; s2.setsAgainst += sw1;
        s1.setDiff = s1.setsFor - s1.setsAgainst;
        s2.setDiff = s2.setsFor - s2.setsAgainst;
        m.sets.forEach(function (set) {
          s1.pointsFor += set.p1; s1.pointsAgainst += set.p2;
          s2.pointsFor += set.p2; s2.pointsAgainst += set.p1;
        });
        s1.pointDiff = s1.pointsFor - s1.pointsAgainst;
        s2.pointDiff = s2.pointsFor - s2.pointsAgainst;

        if (m.winnerKey === m.p1Key) {
          s1.win++; s2.loss++;
          s1.direct[m.p2Key] = (s1.direct[m.p2Key] || 0) + 1;
        } else if (m.winnerKey === m.p2Key) {
          s2.win++; s1.loss++;
          s2.direct[m.p1Key] = (s2.direct[m.p1Key] || 0) + 1;
        } else {
          errors.push(where + '：无法确定胜者。');
        }
        return;
      }

      if (m.status === 'bye') {
        var ws = statsByGroup[gi].map[m.winnerKey];
        if (!ws) {
          errors.push(where + '：轮空胜者“' + m.winner + '”不在 ' + groups[gi].label + ' 组签表中。');
          return;
        }
        hasCounted[gi] = true;
        ws.played++; ws.win++;
        var loserKey = m.winnerKey === m.p1Key ? m.p2Key : m.p1Key;
        if (loserKey && statsByGroup[gi].map[loserKey]) ws.direct[loserKey] = (ws.direct[loserKey] || 0) + 1;
        notices.push(where + '：轮空，已按在场者“' + m.winner + '”记 1 胜（' + groups[gi].label + ' 组）。');
      }
    });

    /* 汇总跳过状态 */
    groups.forEach(function (g, gi) {
      var sk = skipped[gi];
      if (sk['default']) notices.push(g.label + ' 组：' + sk['default'] + ' 场弃赛未计入小组排名。');
      if (sk.cancelled) notices.push(g.label + ' 组：' + sk.cancelled + ' 场取消的比赛未计入小组排名。');
      if (sk.pending) notices.push(g.label + ' 组：' + sk.pending + ' 场未完成的比赛未计入小组排名。');
      if (q > g.members.length) {
        errors.push(g.label + ' 组只有 ' + g.members.length + ' 人，无法提供每组出线 ' + q + ' 人。');
      }
    });

    if (errors.length) {
      return { ok: false, errors: errors, notices: notices, groups: groups, standings: [] };
    }

    var standings = [];
    groups.forEach(function (g, gi) {
      var rows = statsByGroup[gi].rows.slice().sort(compareStandings);
      rows.forEach(function (r, i) { r.rank = i + 1; });

      /* 成绩完全相同、按姓名兜底的提示 */
      for (var t = 1; t < rows.length; t++) {
        if (sameExceptName(rows[t - 1], rows[t])) {
          notices.push(g.label + ' 组：“' + rows[t - 1].name + '”与“' + rows[t].name +
            '”的胜/负/净胜局/净胜分/相互战绩完全相同，已按姓名顺序兜底，请核对。');
        }
      }

      var computed = rows.slice(0, q);
      computed.forEach(function (r, i) { r.computedQualRank = i + 1; });

      /* 抽签表标记是否完整（每个名次 1..q 各一人） */
      var tableByRank = {};
      var tableCount = 0;
      rows.forEach(function (r) {
        if (r.tableQualRank == null) return;
        tableCount++;
        if (r.tableQualRank < 1 || r.tableQualRank > q) {
          errors.push(g.label + ' 组：抽签表出线名次 ' + r.tableQualRank + ' 超出范围（应为 1–' + q + '）。');
        }
        if (tableByRank[r.tableQualRank]) {
          errors.push(g.label + ' 组：抽签表出线名次 ' + r.tableQualRank + ' 重复（“' +
            tableByRank[r.tableQualRank].name + '”与“' + r.name + '”）。');
        } else tableByRank[r.tableQualRank] = r;
      });
      var tableComplete = tableCount === q;
      for (var qi = 1; qi <= q && tableComplete; qi++) if (!tableByRank[qi]) tableComplete = false;

      var tableQuals = [];
      if (tableComplete) {
        for (var qj = 1; qj <= q; qj++) tableQuals.push(tableByRank[qj]);
      }

      /* 计算值与表格标记不一致时列出差异（便于预览时选择来源） */
      if (tableComplete) {
        var cNames = computed.map(function (r) { return r.name; }).sort().join('|');
        var tNames = tableQuals.map(function (r) { return r.name; }).sort().join('|');
        if (cNames !== tNames) {
          notices.push(g.label + ' 组：按比赛记录前 ' + q + ' 名为 ' + computed.map(function (r) { return r.name; }).join('、') +
            '，与抽签表标记 ' + tableQuals.map(function (r) { return r.name; }).join('、') + ' 不一致。');
        }
      }

      var useTable = false;
      if (mode === 'table') {
        useTable = tableComplete;
        if (!tableComplete) notices.push(g.label + ' 组：抽签表出线标记不完整，已回退为按比赛记录计算。');
      } else if (mode === 'auto') {
        useTable = !hasCounted[gi] && tableComplete;
      }

      var finalQuals = useTable ? tableQuals : computed;
      if (!useTable) {
        if (!hasCounted[gi]) {
          notices.push(g.label + ' 组：没有可用的比赛记录，已按姓名顺序预填出线，请核对。');
        }
      } else if (!hasCounted[gi]) {
        notices.push(g.label + ' 组：没有可用的比赛记录，出线名次采用抽签表自带标记。');
      }

      finalQuals.forEach(function (r, i) { r.qualRank = useTable ? r.tableQualRank : i + 1; });

      /* 将最终出线名次写回成员（qualified 字段在 buildGroupResult 里重建） */
      g.members.forEach(function (m) {
        var key = canonName(m.name || util.entryName(m));
        var row = statsByGroup[gi].map[key];
        m.qualRank = row && row.qualRank != null ? row.qualRank : null;
      });

      standings.push({
        groupIndex: gi,
        label: g.label,
        qualSource: useTable ? 'table' : 'matches',
        rows: rows,
        hasAnyMatch: hasAny[gi],
        hasCountedMatch: hasCounted[gi]
      });
    });

    if (errors.length) return { ok: false, errors: errors, notices: notices, groups: groups, standings: [] };
    return { ok: true, errors: [], notices: notices, groups: groups, standings: standings };
  }

  function eventLabelOfStatus(s) {
    if (s === 'default') return '弃赛';
    if (s === 'cancelled') return '取消';
    if (s === 'pending') return '未完成';
    return s;
  }

  /* ==================== 合并（抽签表 + 比赛记录） ==================== */

  /** 从 playerData 给缺失积分的选手补积分等原始字段 */
  function applyPlayerData(groups, playerData, notices) {
    if (!playerData || typeof playerData !== 'object') return;
    var map = {};
    Object.keys(playerData).forEach(function (k) { map[canonName(k)] = playerData[k]; });
    var filledPoints = 0, filledSeed = 0, filledRank = 0;
    groups.forEach(function (g) {
      g.members.forEach(function (m) {
        var pd = map[canonName(m.name || util.entryName(m))];
        if (!pd && m.players && m.players.length === 1) pd = map[canonName(m.players[0])];
        if (!pd || typeof pd !== 'object') return;
        if (m.groupPoints == null && pd.points != null && text(pd.points) !== '') {
          var p = parseNumber(pd.points);
          if (p != null && !isNaN(p)) { m.groupPoints = p; filledPoints++; }
        }
        if (m.seedRank == null && pd.seed != null && text(pd.seed) !== '') {
          var sd = parseNumber(pd.seed);
          if (sd != null && !isNaN(sd)) { m.seedRank = sd; filledSeed++; }
        }
        if (m.rank == null && pd.rank != null && text(pd.rank) !== '') {
          var rk = parseNumber(pd.rank);
          if (rk != null && !isNaN(rk)) { m.rank = rk; filledRank++; }
        }
      });
    });
    var bits = [];
    if (filledPoints) bits.push('积分 ' + filledPoints + ' 个');
    if (filledSeed) bits.push('种子序 ' + filledSeed + ' 个');
    if (filledRank) bits.push('排名 ' + filledRank + ' 个');
    if (bits.length) notices.push('已从比赛记录的 playerData 补充：' + bits.join('、') + '（仅补签表中缺失的字段）。');
  }

  /**
   * 合并解析结果，得到可保存/可构建 groupResult 的 package。
   * @param {Object} groupRes readGroupFile/parseGroupJson/parseGroupRows 的返回
   * @param {Object|null} matchRes readMatchFile/parseMatchJson/parseMatchRows 的返回
   * @param {{qualifiersPerGroup?:number, sourceMode?:string, source?:Object}} opts
   */
  function computePackage(groupRes, matchRes, opts) {
    opts = opts || {};
    var errors = [], notices = [];
    if (!groupRes) return { ok: false, errors: ['缺少小组赛抽签表。'], notices: notices, package: null };
    if (!groupRes.ok) {
      errors = errors.concat(groupRes.errors || []);
    }
    if (matchRes && !matchRes.ok) {
      errors = errors.concat(matchRes.errors || []);
    }
    notices = notices.concat(groupRes.notices || []);
    if (matchRes) notices = notices.concat(matchRes.notices || []);
    if (errors.length) return { ok: false, errors: errors, notices: notices, package: null };

    var groups = groupRes.groups.map(function (g) {
      return {
        label: g.label,
        index: g.index,
        size: g.members.length,
        members: g.members.map(function (m) {
          return {
            id: m.id,
            name: m.name || util.entryName(m),
            players: (m.players || []).slice(),
            seedRank: m.seedRank == null ? null : m.seedRank,
            tier: m.tier == null ? null : m.tier,
            rank: m.rank == null ? null : m.rank,
            groupPoints: m.groupPoints == null ? null : m.groupPoints,
            remark: m.remark || '',
            qualRank: m.qualRank == null ? null : m.qualRank,
            slot: m.slot
          };
        })
      };
    });

    if (matchRes && matchRes.playerData) applyPlayerData(groups, matchRes.playerData, notices);

    var q = opts.qualifiersPerGroup != null ? Math.floor(Number(opts.qualifiersPerGroup)) : null;
    if (!(q >= 1)) q = groupRes.qualifiersPerGroup || 2;
    var mode = opts.sourceMode || 'auto';

    var st = computeStandings(groups, matchRes ? matchRes.matches : [], { q: q, mode: mode });
    if (!st.ok) {
      errors = errors.concat(st.errors || []);
      notices = notices.concat(st.notices || []);
      return { ok: false, errors: errors, notices: notices, package: null };
    }
    notices = notices.concat(st.notices || []);

    var seed = groupRes.seed != null && groupRes.seed !== '' ? groupRes.seed : 'imported';
    var meta = groupRes.meta || {};
    var pkg = {
      ok: true,
      errors: [],
      notices: notices,
      eventType: groupRes.eventType,
      qualifiersPerGroup: q,
      seed: seed,
      meta: { seedCount: meta.seedCount, tierCount: meta.tierCount },
      groups: groups,
      standings: st.standings,
      source: opts.source || null,
      sourceMode: mode
    };
    return { ok: true, errors: [], notices: notices, package: pkg };
  }

  /* ==================== package → groupResult ==================== */

  /**
   * 构建与 TT.drawGroups 同形的结果，并返回条目/落位表/配置，供 app 使用。
   */
  function buildGroupResult(pkg) {
    if (!pkg || !pkg.ok) throw new Error('导入数据未通过校验，无法构建小组结果。');
    var entries = [];
    var tiers = {};
    var placements = [];
    var landedMap = {};
    var sizes = [];
    var picks = {};

    var groups = (pkg.groups || []).map(function (g, gi) {
      var label = g.label || util.groupLabel(gi);
      var members = (g.members || []).slice().sort(function (a, b) {
        return (a.slot == null ? 0 : a.slot) - (b.slot == null ? 0 : b.slot);
      }).map(function (m, si) {
        var e = {
          id: String(m.id),
          players: (m.players || []).slice(),
          seedRank: m.seedRank == null ? null : m.seedRank,
          tier: m.tier == null ? null : m.tier,
          rank: m.rank == null ? null : m.rank,
          groupPoints: m.groupPoints == null ? null : m.groupPoints,
          remark: m.remark || '',
          name: util.entryName({ players: (m.players || []).slice() }),
          qualRank: m.qualRank == null ? null : m.qualRank,
          slot: si + 1
        };
        e.qualified = e.qualRank != null;
        var tier = e.tier != null ? e.tier : (si + 1);
        tiers[e.id] = tier;
        entries.push(e);
        placements.push({ entryId: e.id, groupIndex: gi, slot: si + 1, kind: 'imported', tier: tier });
        landedMap[gi + ':' + si] = {
          entry: e, tier: tier, kind: 'imported', justLanded: false, qualRank: e.qualRank
        };
        return e;
      });
      sizes.push(members.length);
      picks[gi] = members.filter(function (m) { return m.qualRank != null; })
        .sort(function (a, b) { return a.qualRank - b.qualRank; })
        .map(function (m) { return m.id; });
      var slots = members.map(function (m, si) {
        return { level: si + 1, slot: si + 1, entry: m, kind: 'imported' };
      });
      return {
        index: gi,
        label: label,
        size: members.length,
        slots: slots,
        members: members
      };
    });

    var maxSize = sizes.length ? Math.max.apply(null, sizes) : 0;
    var cap = [0];
    for (var lv = 1; lv <= maxSize; lv++) {
      var c = 0;
      for (var si = 0; si < sizes.length; si++) if (sizes[si] >= lv) c++;
      cap[lv] = c;
    }

    var seedCount = pkg.meta && pkg.meta.seedCount != null && isFinite(pkg.meta.seedCount)
      ? pkg.meta.seedCount : entries.filter(function (e) { return e.seedRank != null; }).length;
    var tierCount = pkg.meta && pkg.meta.tierCount != null && isFinite(pkg.meta.tierCount)
      ? pkg.meta.tierCount : maxSize;

    var q = pkg.qualifiersPerGroup || 1;
    var groupResult = {
      ok: true,
      errors: [],
      notices: (pkg.notices || []).slice(),
      seed: pkg.seed != null ? pkg.seed : 'imported',
      groups: groups,
      sizes: sizes,
      tiers: tiers,
      cap: cap,
      maxLevel: maxSize,
      events: [],
      placements: placements,
      seeds: entries.filter(function (e) { return e.seedRank != null; }).map(function (e) { return e.id; }),
      imported: true
    };

    var config = {
      eventType: pkg.eventType === 'doubles' ? 'doubles' : 'singles',
      groupCount: groups.length,
      groupSize: maxSize,
      qualifiersPerGroup: q,
      seedCount: seedCount,
      tierCount: tierCount
    };

    return {
      entries: entries,
      groupResult: groupResult,
      landedMap: landedMap,
      picks: picks,
      config: config
    };
  }

  /* ==================== 文件读取 ==================== */

  function readGroupFile(file, opts) {
    opts = opts || {};
    var name = (file && file.name) || '';
    var lower = name.toLowerCase();
    if (/\.xlsx$/.test(lower)) {
      return TT.Import.readRows(file).then(function (rows) {
        var res = parseGroupRows(rows, opts);
        res.sourceFormat = 'xlsx';
        return res;
      });
    }
    return file.text().then(function (txt) {
      var trimmed = String(txt || '').replace(/^\ufeff/, '').trim();
      if (/\.json$/i.test(lower) || trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
        var data;
        try { data = JSON.parse(trimmed); }
        catch (e) { return { ok: false, errors: ['抽签表 JSON 解析失败：' + e.message], notices: [] }; }
        return parseGroupJson(data, opts);
      }
      return parseGroupRows(TT.Import.parseCsv(txt), opts);
    });
  }

  function readMatchFile(file) {
    var name = (file && file.name) || '';
    var lower = name.toLowerCase();
    if (/\.xlsx$/.test(lower)) {
      return TT.Import.readRows(file).then(function (rows) {
        var res = parseMatchRows(rows);
        res.sourceFormat = 'xlsx';
        return res;
      });
    }
    return file.text().then(function (txt) {
      var trimmed = String(txt || '').replace(/^\ufeff/, '').trim();
      if (/\.json$/i.test(lower) || trimmed.charAt(0) === '{' || trimmed.charAt(0) === '[') {
        var data;
        try { data = JSON.parse(trimmed); }
        catch (e) { return { ok: false, errors: ['比赛记录 JSON 解析失败：' + e.message], notices: [], matches: [], playerData: null }; }
        return parseMatchJson(data);
      }
      return parseMatchRows(TT.Import.parseCsv(txt));
    });
  }

  /** 文件选中时快速读取 JSON 自带的比赛类型/每组出线人数（不做完整校验） */
  function peekGroupJson(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    var out = {};
    var et = text(data.eventType) || (data.event && text(data.event.type));
    if (et === 'singles' || et === 'doubles') out.eventType = et;
    var q = (data.config && data.config.qualifiersPerGroup != null)
      ? data.config.qualifiersPerGroup
      : (data.event && data.event.qualifiersPerGroup != null ? data.event.qualifiersPerGroup : null);
    if (q != null && isFinite(Number(q))) out.qualifiersPerGroup = Math.floor(Number(q));
    if (data.randomSeed != null) out.seed = data.randomSeed;
    return out;
  }

  /* ==================== 模板 ==================== */

  function groupTemplateRows() {
    return [
      ['小组', '位置', '参赛名', '球员1', '球员2', '积分', '种子序', '排名', '档位', '出线名次', '备注'],
      ['A', 1, '示例选手A', '', '', 1800, 1, '', 1, '', '请替换为真实数据，可删除示例行'],
      ['A', 2, '示例选手B', '', '', 1200, 2, '', 2, '', ''],
      ['B', 1, '示例选手C', '', '', 1500, 3, '', 1, '', ''],
      ['B', 2, '示例选手D', '', '', 1100, 4, '', 2, '', '']
    ];
  }

  function matchTemplateRows() {
    return [
      ['组别', '场次', '选手A', '选手B', '比分', '胜者', '局分', '状态'],
      ['A', 1, '示例选手A', '示例选手B', '3-2', '示例选手A', '11-9;9-11;11-8;9-11;11-7', '已完成'],
      ['B', 1, '示例选手C', '示例选手D', '3-0', '示例选手C', '', '已完成']
    ];
  }

  TT.ImportGroups = {
    /* 解析 */
    parseGroupJson: parseGroupJson,
    parseGroupRows: parseGroupRows,
    parseMatchJson: parseMatchJson,
    parseMatchRows: parseMatchRows,
    readGroupFile: readGroupFile,
    readMatchFile: readMatchFile,
    peekGroupJson: peekGroupJson,
    /* 计算与构建 */
    computePackage: computePackage,
    computeStandings: computeStandings,
    buildGroupResult: buildGroupResult,
    /* 模板 */
    groupTemplateRows: groupTemplateRows,
    matchTemplateRows: matchTemplateRows,
    /* 工具（测试用） */
    normalizeGroupLabel: normalizeGroupLabel,
    canonName: canonName
  };

})(typeof globalThis !== 'undefined' ? globalThis : this);
