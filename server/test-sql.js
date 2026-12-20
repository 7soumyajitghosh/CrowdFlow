const SQL = require('sql.js');
(async () => {
  console.log('typeof SQL:', typeof SQL);
  let DB;
  if (typeof SQL === 'function') {
    const resolved = await SQL();
    console.log('resolved typeof:', typeof resolved);
    DB = resolved.Database || resolved.default;
  } else if (SQL.default) {
    DB = SQL.default.Database || SQL.default;
  } else {
    DB = SQL.Database || SQL;
  }
  console.log('DB:', typeof DB);
  const db = new DB();
  db.run('CREATE TABLE t (a INTEGER, b TEXT)');
  db.run('INSERT INTO t VALUES (?, ?)', [1, 'hello']);
  const stmt = db.prepare('SELECT * FROM t');
  const rows = stmt.all();
  console.log('rows:', JSON.stringify(rows));
  stmt.free();
  db.close();
})().catch((e) => { console.error('ERR', e); process.exit(1); });
