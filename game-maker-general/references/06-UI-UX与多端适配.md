# 06 · UI / UX 与多端适配

> 读于：P3。一句话：**每块 HUD 都在自己的格子里；手机横屏是独立的一套排版，不是把桌面缩小。**

---

## 1. 屏幕流（缺一步都算不完整）

```
启动 → 菜单（标题/开始/最高分/提示）
      → 玩（HUD：得分、命、暂停、静音）
      → 暂停（继续 / 重开 / 回菜单）
      → 结算（本局分 / 最高分或新纪录 / 再来一局）
      → 再来一局（0 成本，一键回到 play）
另外：设置（音效/音乐/画质/操作/按键）、静音、新手引导（首局 3 步内，可跳过）
```

---

## 2. 桌面 HUD「九宫格」布局（每格显式定位）

```
┌──────────────┬──────────────┬──────────────┐
│ 左上：得分    │  上中：最佳/进度│ 右上：暂停 静音 │
├──────────────┼──────────────┼──────────────┤
│ 左中：连击/状态│  正中：提示/准星 │ 右中：小地图？  │
├──────────────┼──────────────┼──────────────┤
│ 左下：操作提示 │  下中：生命/能量 │ 右下：道具/技能 │
└──────────────┴──────────────┴──────────────┘
```
- `#hud{display:grid;grid-template-columns:1fr auto 1fr;grid-template-rows:auto 1fr auto;pointer-events:none}`，每格显式 `grid-area`；
- 可点的按钮在 HUD 里单独放 `pointer-events:auto` 的容器；
- 中央区域（1/3 面积）默认不摆常驻 HUD，留给玩法；
- 得分/最佳用等宽数字（`font-variant-numeric: tabular-nums`）避免跳动。

---

## 3. 手机横屏 844×390（最常用的小游戏比例）——独立重排

**原则：桌面一套 DOM，手机用 `body.mobile` 切版（或 `@media (max-height: 480px)`），不要用同一个坐标硬缩。**

| 区域 | 手机横屏放什么 |
|---|---|
| 左上 | 得分（20–24px 粗体，带阴影） |
| 上中 | 最佳 / 进度 |
| 右上 | 暂停、静音（42–48px 圆角方块，避开刘海/安全区） |
| 左下 | 左手操作区：◀ ▶ 或摇杆（≥64px 圆形按钮） |
| 右下 | 右手操作区：油门/刹车/跳跃/技能 |
| 中下 | 速度表 / 状态条（放在左右操作区之间，别相交） |
| 顶部安全区 | `padding-top: calc(10px + env(safe-area-inset-top))`，`viewport-fit=cover` |

**反面教材（踩过）**：把桌面右下角的 4 个圆形按钮照搬到手机，结果和速度表、转向键叠在一起 —— 所以手机要有自己的 HUD 容器（`#hud .cp-pill` 搬进 `.hud-tr` 这种重排函数 `layoutHudDock(on)`），并写断言检查矩形不相交。

---

## 4. 竖屏 390×844（如果游戏是竖屏）

- 上方 1/3：分数 / 标题；中间：玩法；下方 1/4：单指操作区（点/拖/划）；
- 单位 `dvh` 而不是 `vh`（地址栏收起会变）；`height: 100dvh`；
- 文字 ≥ 14px；按钮 ≥ 48px。

---

## 5. 全屏与横屏锁

```js
async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      await screen.orientation.lock('landscape').catch(() => {});
    } else { await document.exitFullscreen(); }
  } catch (e) {}                       // 不支持就静默失败，别报错
}
```
- 浏览器全屏按钮可隐藏（APK 壳里注入 `appFullscreenFix` 把 `requestFullscreen/exitFullscreen` 覆写成空实现并隐藏全屏按钮，见 09 §4）；
- 打桩测试：临时让 `document.fullscreenElement` 为假，调 `toggleFullscreen()` 不抛异常即可；
- **不要在移动端做「请把手机横过来」的拦截页**（用户嫌挡）；横屏排版自适应，竖屏也能玩。

---

## 6. 设置（默认三处一致 + 存档迁移）

- 项：音效开关、音乐开关、画质（low/medium/high/ultra）、操作方式、按键自定义（可省）；
- **三处一致**：`CFG` 默认值 = 设置界面显示的初始态 = 读不到存档时的回退值；
- 改默认值要加迁移标记：旧存档读到 `xxx_defaults_v1` → 写入新默认并标记 `v2`，之后不覆盖用户手动改的；
- 存档 key 带前缀与版本：`<game>_best_v1`、`<game>_mute_v1`、`<game>_defaults_v1`。

---

## 7. 多语言、引导、可访问性

- 多语言：最简 `TEXT = { zh:{start:'开始游戏'}, en:{start:'Start'} }`，所有界面文字走 `T(lang,'start')`，别硬编码；默认中文，可切英文/繁中；
- 新手引导：首局 3 步内；用飘字或高亮操作区，**不用模态弹窗挡画面**；可跳过、只出现一次（存档记 `tutorialDone`）；
- 可访问性：对比度 ≥ 4.5:1；危险/奖励除颜色外用形状区分；震屏/闪白可在设置关；字号不随屏幕缩到 12px 以下。

---

## 8. CSS 八个坑

1. `grid-area: auto` 会让元素乱跳 → 九宫格每格显式 `grid-area`；
2. 祖先有 `transform/filter/backdrop-filter` → 它变成 `position:fixed` 的包含块，fixed 浮层会跑偏；
3. `visibility:hidden` 仍占流 → 隐藏浮层用 `.hidden{display:none!important}`；
4. `@media` 顺序：基础样式在前，手机覆盖在后；被后面的规则反盖是常事；
5. 手机重复控件（桌面的按钮 + 手机按钮同时显示）→ 用 `body.mobile` 显式隐藏一份；
6. 按钮 < 44px、`padding:0` 没设 → 点不中；统一 `.pill{width:42–48px;height:42–48px}`；
7. `user-select/text-size-adjust/tap-highlight` 没关 → 长按弹菜单、双击放大、点击闪蓝；
8. `100vh` 在手机上被地址栏吃掉一截 → 用 `100dvh` 或 `position:fixed;inset:0`。

---

## 9. 手机验收 10 条（P3 / 发版前必跑）

1. 844×390 横屏：所有 HUD 在视口内（`getBoundingClientRect` 四边都在 0..w / 0..h）
2. 左操作区与右操作区不相交（`left.right < right.left`）
3. 左上得分与左下按钮不重叠（`score.bottom < left.top`）
4. 触控按钮 ≥ 44px；`body.mobile` 时 `#touch` 的 `display:flex`
5. 画布尺寸随视口变（`__G.state().w === 844`）
6. 竖屏 390×844 也能玩（不破版、不遮挡）
7. 三种状态截图各看一眼：菜单 / 玩 / 结算
8. `env(safe-area-inset-*)` 有；刘海屏不被切
9. 静音/暂停/全屏 按钮可点、不误触
10. 双击缩放 / 长按菜单 / 下拉刷新 被禁（`touch-action:none`、`user-scalable=no`、`overscroll-behavior:none`）

---

## 10. P3 验收门

- [ ] 屏幕流完整（菜单→玩→暂停→结算→重开）
- [ ] 桌面九宫格 + 手机横屏重排 + 竖屏（如做）
- [ ] 设置三处一致；存档迁移标记在
- [ ] 手机验收 10 条全过；截图 2 张已看
