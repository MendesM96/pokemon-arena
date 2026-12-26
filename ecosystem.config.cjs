// pm2 process file. Run through the npm scripts so PM2_HOME stays inside the repo:
//   npm run prod:start | prod:restart | prod:stop | prod:logs | prod:status
// The server reads HOST, PORT, AUTH_SECRET and ClickHouse settings from .env itself.
module.exports = {
  apps: [
    {
      name: 'creature-arena',
      script: 'server/dist/index.js',
      cwd: __dirname,
      env: { NODE_ENV: 'production' },
      exec_mode: 'fork',
      instances: 1, // battles live in memory: keep exactly one process
      autorestart: true,
      max_restarts: 20,
      restart_delay: 2000,
      kill_timeout: 8000,
      time: true,
    },
  ],
};
