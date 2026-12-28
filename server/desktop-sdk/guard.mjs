export const name = 'workasis-sdk-guard';
export const inject = ['tools'];
export function apply(ctx) {
  ctx.tools.guard(execution => execution.name === 'mcp__workasis__read_history'
    ? undefined : 'WorkAsis desktop SDK permits only its scoped read-only history tool');
  ctx.provide('workasisSdkGuard', true);
}
