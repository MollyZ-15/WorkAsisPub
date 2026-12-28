export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build" || process.env.NODE_ENV === "test" || process.env.VITEST) return;
  if (process.env.AGENT_BACKEND === "desktop-sdk") {
    const { initializeDesktopSdkCredentials } = await import("./lib/agent/desktop-sdk");
    await initializeDesktopSdkCredentials();
  }
  const { initializeCurrentVaultAi } = await import("./lib/vault/ai-startup");
  await initializeCurrentVaultAi();
  // 网站启动即拉起 AI 运行时(开关开才真拉;失败不落异常,状态经 /api/ai/config 上报)
  const { ensureAIRuntime } = await import("./lib/agent/ai-runtime");
  void ensureAIRuntime().catch(() => {});
  if (process.env.QUANTITY_SYNC_SCHEDULER_DISABLED !== "1") {
    const { startQuantitySyncScheduler } = await import("./lib/quantities/sync-runtime");
    startQuantitySyncScheduler();
  }
  if (process.env.BBDC_SCHEDULER_DISABLED !== "1") {
    const { startBbdcScheduler } = await import("./lib/bbdc/scheduler");
    startBbdcScheduler();
  }
  if (process.env.CALDAV_SCHEDULER_DISABLED !== "1") {
    const { startCaldavScheduler } = await import("./lib/caldav/scheduler");
    startCaldavScheduler();
  }
  if (process.env.XUNJI_SCHEDULER_DISABLED !== "1") {
    const { startXunjiScheduler } = await import("./lib/xunji/scheduler");
    startXunjiScheduler();
  }
  if (process.env.LIBRARY_PROGRESS_SCHEDULER_DISABLED !== "1") {
    const { startLibraryProgressScheduler } = await import("./lib/library/progress-runtime");
    startLibraryProgressScheduler();
  }
  if (process.env.VAULT_BACKUP_RETENTION === "1") {
    const { startBackupRetention } = await import("./lib/vault/backup-retention");
    const { vaultPath } = await import("./lib/env");
    startBackupRetention(vaultPath());
  }
  const { startVaultJobWorker } = await import("./lib/vault/background-jobs");
  startVaultJobWorker();
  if (process.env.WEREAD_SCHEDULER_DISABLED === "1") return;
  const { startWereadScheduler } = await import("./lib/weread/scheduler");
  startWereadScheduler();
}
