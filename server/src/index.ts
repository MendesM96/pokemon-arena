import { config } from './config';
import { createAppServer } from './app';
import { MemoryStore } from './store/memory';
import { KnowledgeBase } from './knowledge';
import { PushSender, resolvePushConfig } from './push';
import { Redeployer, resolveTarget } from './redeploy';
import type { Store } from './store/types';

async function makeStore(): Promise<Store> {
  if (config.store === 'clickhouse') {
    const { ClickHouseStore } = await import('./store/clickhouse');
    return new ClickHouseStore(config.clickhouse);
  }
  console.warn('[store] using in-memory store (data is lost on restart). Set STORE=clickhouse to persist.');
  return new MemoryStore();
}

async function main() {
  const store = await makeStore();
  await store.init();
  const knowledge = new KnowledgeBase(config.aiKnowledgeFile);
  console.log(`[knowledge] ${knowledge.size} lessons loaded from ${config.aiKnowledgeFile}`);
  const push = new PushSender(store, resolvePushConfig());
  const target = resolveTarget(config);
  const redeploy = target && new Redeployer(target, [config.authSecret, config.clickhouse.password]);
  const { server, hub } = createAppServer({ redeploy, store, secret: config.authSecret, clientDist: config.clientDist, rules: config.rules, hub: { knowledge, push }, vapidPublicKey: push.publicKey });
  console.log(`[arena] team rules: legendary ${config.rules.blockLegendary ? 'BLOCKED' : 'allowed'}, mythical ${config.rules.blockMythical ? 'BLOCKED' : 'allowed'}`);
  server.listen(config.port, config.host, () => {
    console.log(`[arena] listening on http://${config.host}:${config.port} (store: ${config.store})`);
  });
  const shutdown = async () => {
    console.log('[arena] shutting down');
    server.close();
    hub.close();
    await hub.flush();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
