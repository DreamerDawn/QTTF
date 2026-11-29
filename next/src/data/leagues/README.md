# 联赛数据格式

联赛拆成三层，便于逐场维护与实时计算：

```text
src/data/leagues.json                       联赛元信息、区域、规则说明、手填积分榜
src/data/leagues/<leagueId>/rounds.json     轮次与赛程（轮次 → 比赛 id）
src/data/leagues/<leagueId>/matches/*.json  单场比赛
```

`leagues.json` 里的手填 `standings` 现在只作为**校验基准**：逐场数据齐全时，
计算值应与它一致；页面始终优先展示计算值。

## rounds.json

```json
{
  "leagueId": "qsl-2025-26-ii",
  "rounds": [
    {
      "id": "r1",
      "label": "第 1 轮",
      "date": "2026-05-10",
      "matches": ["qsl-2025-26-ii-r1-1", "qsl-2025-26-ii-r1-2"]
    }
  ]
}
```

- `id` 唯一，`label` 用于 tab 文案
- `date` 可为 `null`
- `matches` 是比赛文件 id 数组；引用的文件必须存在

## matches/<id>.json

沿用赛事的 match 结构：

```json
{
  "id": "qsl-2025-26-ii-r1-1",
  "number": 1,
  "players": ["谢承宇", "郭东珉"],
  "score": { "gamesWon": 3, "gamesLost": 1 },
  "winner": "谢承宇",
  "status": "completed",
  "flags": ["league", "round-r1"],
  "detail": {
    "sets": [
      { "pointsWon": 11, "pointsLost": 7 },
      { "pointsWon": 9, "pointsLost": 11 },
      { "pointsWon": 11, "pointsLost": 6 },
      { "pointsWon": 11, "pointsLost": 8 }
    ],
    "playedAt": "2026-05-10",
    "time": "18:00",
    "venue": "QTTF Breeze Arena",
    "note": null
  }
}
```

### 常规赛制：固定 4 局

- `score.gamesWon + score.gamesLost` 必须等于 **4**
- 3–1 / 4–0 → `status: "completed"`，`winner` 为胜者
- 2–2 → `status: "draw"`，`winner` 必须为 `null`

### status 取值

| 值 | 含义 | 计入积分榜 |
|---|---|---|
| `completed` | 已完赛 | 是 |
| `draw` | 平局 | 是 |
| `default` | 弃赛（`winner` 为判胜方） | 是 |
| `scheduled` | 未开赛 | 否 |
| `cancelled` | 取消 | 否 |

## 积分与排序

- 胜 3 分、平 1 分、负 0 分
- 排序：积分 → 净胜局 → 净胜分 → 相互对阵胜负 → 相互对阵净胜分
- 仍无法区分时计算器会标记 `tied: true`，页面显示「需附加赛」

计算逻辑在 `src/lib/league-standings.js`，页面与校验脚本共用同一份实现。

## 选手名单

以 `leagues.json` 中 `standings[].team` 为名单来源；比赛里的 `players`
必须在名单内，否则校验失败。名单顺序同时是排序种子：积分与各项小分完全相同时
按名单先后排列（开赛前即按报名顺序展示）。

## 赛季归档

赛季结束时，把整项联赛移入历史存档，同时做四件事：

1. `status` 改为 `archived`，`group` 改为 `classleague-history`，并补 `archivedAt`；
2. `route` 改成 `events/league/history/<leagueId>/`，并在该目录放一个 `index.html`
   （入口统一用 `src/pages/league.js`）；
3. 新赛季占用原来的 `events/league/<slug>/` 路由；
4. 旧 slug 目录留一个 `legacy-redirect.js` 跳转页，避免旧链接 404。

`src/pages/league-history.js`（页面 `events/league/history/`）会自动列出所有
`status: "archived"` 的联赛。
