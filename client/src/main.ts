import { App } from './ui/app';
import { registerServiceWorker } from './pwa';

document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  const app = new App(document.getElementById('screen')!);
  // Test hook (e2e): the same ?debug switch the battle scene uses; production runs never see it.
  if (location.search.includes('debug')) (window as unknown as { __arenaApp?: App }).__arenaApp = app;
  app.start();
});
