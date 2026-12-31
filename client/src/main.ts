import { App } from './ui/app';
import { registerServiceWorker } from './pwa';

document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  new App(document.getElementById('screen')!).start();
});
