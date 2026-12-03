---
name: tv-dashboard
description: 生成或刷新家庭电视智能看板的每日内容。拉取滴答清单任务、Home Assistant / 小米设备状态和自动化统计，由 AI 判断今天最该展示什么，再回写到 auto-board 的 /tv 大屏。用户说“刷新电视看板”“今天推什么”“今天展示什么”“看看今天的重点”时使用。
metadata:
  author: mihaker
  version: "1.0"
---

# 电视智能看板

把「今天要做什么」和「家里设备怎么样」压缩成一块电视大屏。数据由 auto-board 提供，判断由当前 AI 完成。

## 前置条件

- auto-board 正在运行，`/tv` 可访问
- auto-board 已配置 `TICKTICK_TOKEN`（滴答清单开放 API 令牌）
- auto-board 已配置 `HA_URL` / `HA_TOKEN`（设备数据来源，小米设备需先接入 HA）
- 可选：`LASTFM_API_KEY` / `LASTFM_USER`（听歌记录与每日推荐），未配置时看板自动隐藏音乐卡片
- 可选：`NAVIDROME_URL` / `NAVIDROME_USER` / `NAVIDROME_PASSWORD`（极空间上的 Navidrome 本地音乐库），配置后优先播放本地资源
- 可选：`TV_SPEAKER_ENTITY`（HA 音箱实体）与 `TV_SPEAKER_SERVICE`（默认 `media_player.play_media`），配置后音乐卡片出现“播放试听”按钮
- 如果配置了 `TV_TOKEN`，所有命令都要带 `--token`

脚本只用 Node 18+ 内置 `fetch`，不需要安装依赖。

## 工作流

### 1. 采集上下文

```bash
node scripts/collect.mjs --base http://<auto-board地址>:3423 --token <TV_TOKEN> --out context.json
```

没配置 `TV_TOKEN` 时省略 `--token`。输出结构：

- `tasks.items[]`：未完成任务，`priority` 5=高 3=中 1=低，`dueDate` 为滴答原始时间
- `devices.environment[]`：温度 / 湿度 / PM2.5 / CO₂，带 `level`（ok / warn / bad）
- `devices.appliances[]`：空调、净化器、加湿器等运行状态
- `devices.alerts[]`：低电量、门窗未关、设备离线、滤芯到期等
- `automation`：今日自动化触发数、HA / 极客版连接状态
- `draftAdvice[]`：规则引擎的兜底建议，可参考、可改写
- `music.recent[]`：最近 50 首听歌记录（含艺术家、曲名、专辑、播放时间）
- `music.pick`：Last.fm 规则推荐的一首歌，带推荐理由，可作为 AI 推荐的基础

### 2. AI 分析

只根据 `context.json` 里存在的事实下结论，不要编造设备或任务。判断顺序：

1. **任务**：逾期优先；其次 `priority = 5`；再次今天到期的。时间冲突要指出。
2. **设备异常**：`devices.alerts` 里 high 级别必须进入建议。
3. **环境**：PM2.5 > 75 建议关窗开净化器；CO₂ > 1200 建议通风；湿度 < 35 建议加湿；室温 ≥ 28 且空调关闭可建议提前开空调。
4. **取舍**：最多 3 个 focus、6 条 advice。电视是远看的，每句话都要短。
5. **音乐**：结合 `music.recent` 和 `music.pick` 推荐一首今天适合听的歌。可以沿用规则推荐，也可以换成最近听歌风格里更合适的一首；不要推荐 `recent` 里最近已经听过的曲目。

如果用户环境里还有未接入 HA 的小米设备，可以在 AI 侧用米家 MCP 补充读取，但必须把来源写进 `deviceNotes`，不能混进 HA 数据。

### 3. 产出 analysis.json

```json
{
  "date": "2026-12-03",
  "headline": "上午先交方案，下午处理 3 项逾期",
  "summary": "今天有 2 个高优先级任务，其中方案评审在 10 点前截止。客厅 PM2.5 偏高，出门前关窗开净化器。",
  "focus": ["10:00 前提交方案评审", "处理逾期 3 天的报销单"],
  "advice": [
    { "level": "high", "title": "10:00 前提交方案评审", "detail": "高优先级且今天到期" },
    { "level": "high", "title": "关窗并开启空气净化器", "detail": "客厅 PM2.5 86，已超阈值" },
    { "level": "mid", "title": "给书房温湿度计换电池", "detail": "电量 12%" }
  ],
  "deviceNotes": ["净水器滤芯剩余 8%，本周可安排更换"],
  "music": { "artist": "Portishead", "title": "Glory Box", "reason": "你最近常听 Radiohead，这首更适合作息前半段的专注" }
}
```

字段要求：

| 字段 | 约束 |
|---|---|
| `date` | 必须等于 context 的 `date`，否则大屏不显示 |
| `headline` | ≤ 30 字，一句话结论 |
| `summary` | 2–3 句，说明为什么这么安排 |
| `focus` | ≤ 3 条，今天必须推进的事 |
| `advice.level` | `high` / `mid` / `low` |
| `advice` | ≤ 6 条 |
| `deviceNotes` | 可选，≤ 6 条 |
| `music` | 可选，`{ artist, title, reason }`；不填则使用 Last.fm 规则推荐 |

### 4. 回写并确认

```bash
node scripts/apply.mjs --base http://<auto-board地址>:3423 --token <TV_TOKEN> --file analysis.json
```

成功返回 `{ "ok": true, "analysis": ... }`。电视页面会在一个刷新周期内（默认 60s）自动更新。

## 播放试听

配置 `TV_SPEAKER_ENTITY` 后，电视上点「播放试听」会依次：

1. 取当天推荐（AI 优先，其次 Last.fm 规则推荐）
2. **B 站优先**：搜索视频 → 选音质最好的版本 → 解析最高码率 dash 音频 → 经 auto-board 代理转发（补上 B 站要求的 Referer）
3. B 站搜不到时回退 Navidrome 本地库，先找原曲，再换同艺术家
4. 最后回退 iTunes 30 秒试听
5. 调用 HA 服务把音频直链推到音箱

也可以直接调接口，便于自动化和排查：

```bash
curl -X POST http://<auto-board地址>:3423/api/tv/play -H "x-tv-token: <TV_TOKEN>"
```

成功返回 `{ ok: true, source: "bilibili|local|artist|preview", playing: { artist, title }, bvid, via }`。`source` 表示实际音源；`substituted: true` 说明播的不是推荐曲目本身。失败时 `error` 会列出每一级失败原因。

B 站注意事项：

- 音频直链必须带 `Referer: https://www.bilibili.com`，所以音箱拿到的是 auto-board 的 `/api/tv/audio` 代理地址（带 HMAC 签名，2 小时过期）
- 通过 HA 面板打开 `/tv` 时，请求 Host 是 HA 地址，需要配置 `PUBLIC_BASE_URL=http://<auto-board内网IP>:3423`，否则音箱拿到的代理地址不可达
- 搜索失败可配置 `BILIBILI_COOKIE`（浏览器里复制完整 cookie），提高成功率

## 每天自动执行

让任意支持 skill 的 AI 客户端在早上定时执行本流程即可。也可以在 NAS 上用 cron 直接调用 skill 里的脚本，但那样只有规则兜底，没有 AI 分析；AI 分析是可选增强，不影响大屏可用性。
