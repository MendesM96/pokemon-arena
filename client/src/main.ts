import { App } from './ui/app';

document.addEventListener('DOMContentLoaded', () => {
  new App(document.getElementById('screen')!).start();
});
