# 素材与缓存升级说明

## 数据契约

- `user-sample:v2:<mediaId>` 保存全局用户素材、lastUsedAt、缩略图引用。图片身份由内容引用确定；视频帧额外包含来源、时间。未知来源包含旧 ID，避免错误合并。
- `demo-sample:v2:<mediaId>` 单独保存已选 demo，不进入用户素材列表。category 的 `demoSampleIds` 决定 demo 卡片。
- `sample-alias:v2:<encodedOldId>` 是每个素材批次的已提交标记；`category-selected:<category>` 是分类最近选择指针。
- `current:v2:<algorithmId>:[category,sample,version,environment]` 覆盖保存当前状态；steps 每个操作最多一项。
- `cache:v2:<algorithmId>:<generation>:<resultKey>` 隔离算法复用索引；`cache-generation:<algorithmId>` 是清理代次。
- `artifact:<id>` 保存共享 blob/矩阵，素材和缩略图引用独立于算法缓存；清理时扫描保留记录的引用再回收计算产物。

## 迁移顺序与重试

1. 持久记录 `user-sample-migration-time:v2`，读取旧历史提供的最近时间；缺少时间的项使用该固定时间，保证重试排序不漂移。
2. 逐素材原子提交全局记录及 alias。重复图合并，较新 lastUsedAt 不被较旧批次覆盖。分类指针只在仍等于读取时旧值时改写，避免覆盖新选择。
3. 逐旧运行事务读取算法清理代次。仅初始代次可导入其当前状态和可确认输出归属的旧缓存；同作用域仅保留 createdAt/id 最新状态，操作事件压缩为最新节点状态。
4. 原子删除已转存的旧历史索引。只删除已经有新缓存归属的旧缓存索引。素材已建立 alias 且 blob 可读时才清理旧 `category-sample:`/`sample:` 副本；缺失引用、格式不明或归属不明的数据保留。
5. 扫描完成后提交 `experiment-migration:v2`。失败批次不会删掉其旧记录；已成功的批次可重复读取，失败后从 alias/当前状态继续，不复制素材。当 `experiment-migration:v2` 已提交且无待迁移或可清理的旧键时（即便仍保守保留坏引用或归属不明的旧键），后续 `journal.list()` 等只读路径不再发起写事务重复改写完成标记。

清理事务推进代次、删除目标算法所有命名空间、保护其他引用并回收产物。运行、恢复和迁移提交再次检查持久代次，所以“迁移暂停→清理 A→继续迁移”不会复活 A。不同页面通过 BroadcastChannel 接收失效通知，数据库事务仍是最终校验。

## 可重复夹具和验证

`frontend/tests/fixtures/legacyMedia.ts` 生成旧素材记录；`frontend/tests/core/experimentCache.test.ts` 组合两个分类、重复图片、同画面不同来源帧、demo、共享计算缓存、部分运行及坏引用。每项测试使用唯一数据库名，可以反复运行。

`experimentDatabase.test.ts` 验证混合写删、精确前缀、重复删除、写入拒绝和中止回滚；`userSamples.test.ts` 验证迁移失败重试、来源/时间、去重和排序；`categorySamples.test.ts` 验证刷新恢复、参数编辑优先、跨连接清理在飞任务及等待恢复的产物。浏览器验收页 `frontend/acceptance/workbench.html` 使用单独测试数据库执行真实 IndexedDB/BroadcastChannel 验收，不接触日常工作台数据。

## 升级与回退

升级前可备份浏览器用户配置，或先在独立站点来源运行新版本。迁移不导出或上传用户图片。新格式不承诺旧代码可读；运行旧版不能从新全局素材键和当前状态键恢复数据。需要回退时使用升级前浏览器配置备份，或在独立配置/站点运行旧版；不要把新键简单改回旧前缀。此变更不提供历史回放或旧版本结果的浏览入口。
