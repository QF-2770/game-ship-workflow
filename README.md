# 独立小游戏上线流程 Skill

`game-ship-workflow` 是一套面向独立小游戏开发的端到端工作流 Skill：从需求确认、改前备份、小步实现、专项/回归测试、多端打包，到多平台发布、数据与广告记录、实机素材宣传与复盘。

## 内容

```text
SKILL.md                     主流程（agent 读取入口）
references/
  release-checklist.md       发布前检查表
  platform-notes.md          多平台与双分支发布注意事项
  promo-rules.md             宣传素材与四平台文案规则
  skill-map.md               可选技能搭配
templates/
  release-notes.md           更新公告模板
  promo-copy.md              宣传文案模板
```

## 使用方式

把 `SKILL.md` 交给支持 Agent Skills 的工具，或把整个目录放进你的 skills 目录。主流程不依赖特定工具；`references/skill-map.md` 里列出的玩法、手感、测试、视觉类 skill 都是可选项。

## 核心原则

- 先定范围，再动代码；涉及玩法/手感/UI 先给方案或预览。
- 改前备份，小步实现，确保可回档。
- 真实输入玩测 + 回归测试；微信小游戏必须真机验证。
- 对外发布使用稳定版，产物文件名带版本与分支。
- 流量、广告、测试结果不编造；未验证就写明未验证。
- 宣传素材来自实机，不用 AI 生成游戏画面。
- 公开仓库与上传包不包含密钥、服务器地址、广告 ID、签名文件和个人隐私。

## License

MIT
