export const name = 'workasis-sdk-guard';
export const inject = ['tools'];
export function apply(ctx, config={}) {
  ctx.tools.guard(execution => !config.writing && execution.name === 'mcp__workasis__read_history'
    ? undefined : 'WorkAsis desktop SDK permits only its scoped read-only history tool');
  ctx.provide('workasisSdkGuard', true);
}
