// The native cancel RPC preserves the inbox and does not drain background jobs.
export async function drainNativeWork(ctx, sessions, timeoutMs = 8000, all = false) {
  let timer;
  const drain = async () => {
    const agents = ctx.agents.list().filter(agent => sessions.includes(agent.session.id));
    const owners = all ? [...agents, undefined] : agents;
    for (const agent of agents) agent.cancel({ kind: "user" }, { keepInbox: false });
    for (const owner of owners) {
      for (const job of ctx.jobs.list(owner)) {
        if (owner ? job.ownerSession !== owner.session.id : job.ownerSession !== undefined) continue;
        if (job.status === "failed") throw new Error("Failed job has no resource-release proof; controlled operator recovery required");
        if (job.status === "running" || job.status === "stopping") {
          ctx.jobs.kill(job.id, owner, "WorkAsis cancellation");
          const result = await ctx.jobs.wait(job.id, timeoutMs, owner);
          if (!["completed", "killed"].includes(result.status)) throw new Error("Native job resource release not confirmed");
        }
      }
    }
    await Promise.all(agents.map(agent => agent.whenIdle()));
  };
  try {
    await Promise.race([drain(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Native teardown not confirmed; no automatic restart or lease reclamation")), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}
