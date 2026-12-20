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
  let row;
  while ((row = stmt.get()) !== null) rows.push(row);
  console.log('rows:', JSON.stringify(rows));
  stmt.free();
  db.close();
  console.log('OK');
})().catch((e) => { console.error('ERR', e); process.exit(1); });
