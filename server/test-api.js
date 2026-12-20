const http = require('http');
function get(path) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: 'localhost', port: 3000, path, headers: { Accept: 'application/json' } }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    }).on('error', reject);
  });
}
(async () => {
  for (const p of ['/api/hubs', '/api/hubs/3', '/api/hubs/3/platforms', '/api/hubs/3/sensors', '/api/predictions', '/api/routes', '/api/lidar', '/api/analytics', '/api/alerts']) {
    try {
      const r = await get(p);
      console.log('=== ' + p + ' [' + r.status + '] ===');
      console.log(r.body.slice(0, 800));
    } catch (e) {
      console.log('=== ' + p + ' ERROR ===');
      console.log(e.message);
    }
  }
})();
