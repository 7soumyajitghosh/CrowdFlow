const SQL = require('sql.js');
(async () => {
  const SQLlib = await SQL();
  const DB = SQLlib.Database;
  const db = new DB();
  db.run('CREATE TABLE t (a INTEGER, b TEXT)');
  db.run('INSERT INTO t VALUES (?, ?)', [1, 'hello']);
  db.run('INSERT INTO t VALUES (?, ?)', [2, 'world']);
  const stmt = db.prepare('SELECT * FROM t');
  const rows = [];
  while (stmt.step()) rows.push(stmt.get());
  console.log('rows:', JSON.stringify(rows));
  stmt.free();
  // named columns via exec
  const named = [];
  db.exec('SELECT * FROM t', (row) => named.push(row));
  console.log('named:', JSON.stringify(named));
  db.close();
  console.log('OK');
})().catch((e) => { console.error('ERR', e); process.exit(1); });
