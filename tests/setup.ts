// 全局默认屏蔽小记写入的异步成就提取钩子(lib/achievements/trigger.ts):
// 它是 fire-and-forget,测试 teardown 清理临时目录时仍可能在跑,
// 造成 ENOTEMPTY 竞态或对真实 getGateway() 的多余调用(干扰 spy 计数)。
// 需要覆盖提取路径的测试在 beforeEach 里显式
// process.env.ACHIEVEMENT_AUTO = "on"(extract.ts 只判 === "off")。
process.env.ACHIEVEMENT_AUTO ??= "off";
