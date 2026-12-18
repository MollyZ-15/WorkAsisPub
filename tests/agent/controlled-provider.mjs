import http from 'node:http';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';

export const name = 'workasis-e2e-provider';
export const inject = ['llm'];
export function apply(ctx) {
  let started = 0, aborted = 0, active = 0;
  class ControlledProvider extends LlmAdapter {
    async listModels(provider) {
      return [{ provider, id: 'controlled', name: 'Controlled test model' }];
    }

    async *stream(options) {
      started++; active++;
      try {
        await new Promise(resolve => {
          if (options.signal.aborted) resolve();
          else options.signal.addEventListener('abort', resolve, { once: true });
        });
        aborted++;
        options.signal.throwIfAborted();
      } finally { active--; }
    }
  }
  ctx.effect(() => ctx.llm.registerAdapter(['workasis-e2e'], new ControlledProvider()));
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ started, aborted, active }));
  });
  server.listen(Number(process.env.E2E_PROVIDER_PORT), '127.0.0.1');
  ctx.effect(() => () => server.close());
}
