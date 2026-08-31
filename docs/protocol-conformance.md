# EmoRepo 协议符合性

- 权威来源：Android EmoRepo 仓库同版本的 `docs/protocol`
- 状态：`implemented-mvp`

## 已实现

- 仓库根目录保留 `recent` 和 `.git`，隐藏目录不是表情包。
- 根索引只允许 `name`、可选 `collapsed:true`，拒绝未知字段和重复名称。
- 根索引存在时必须与实际表情包目录一一对应。
- 根索引缺失时只读加载使用确定性目录名顺序，不写仓库。
- 包内索引只允许 `name, md5, ext, time, icon`，拒绝重复 MD5、多个封面和丢失图片的自动删除。
- 包内 JSONL 行序是唯一显示顺序。
- recent CSV 使用 RFC 4180 引号规则，按 `(package,name)` 去重并取最大时间。
- 跨设备最近记录按时间倒序，时间相同按包名和文件名稳定排序。
- 所有协议文本拒绝 UTF-8 BOM，序列化末尾保留换行；空包索引输出空文件。
- 支持创建表情包、导入表情、设置封面与折叠状态，以及单表情移动和删除。
- 支持表情包重命名和删除，并同步维护各设备 recent；跨文件修改使用 Android 兼容的表情包事务目录恢复中断操作。

## 尚未实现

- 旧 JSONL `order` 字段的一次性迁移。
- 通用的根索引和任意多文件写操作事务；当前事务恢复只覆盖与 Android 对齐的表情包重命名和删除。
- Git JSONL/CSV 三方冲突自动处理。当前同步遇到 rebase 冲突时会收集冲突路径并安全执行 `rebase --abort`，保留两侧提交，不会 force push 或 reset。

## Git CLI 首版

- Git 自动同步默认关闭；用户选择仓库并显式打开后才启动后台任务。
- 默认每 30 分钟检查远端，可配置 1–1440 分钟。
- 最近使用默认从第一条待同步记录起等待 30 分钟；配置为 0 时立即请求。
- 流水线为 `git add/commit → fetch → rebase → push`；本地干净时仍 fetch、rebase 并 push。
- 使用 `git status --porcelain -z`，文件名中的空格和 ` -> ` 文本不参与行解析。
