const SQL = require('sql.js');
(async () => {
  const SQLlib = await SQL();
  const DB = SQLlib.Database;
  const db = new DB();
  db.run('CREATE TABLE t (a INTEGER, b TEXT)');
  db.run('INSERT INTO t VALUES (?, ?)', [1, 'hello']);
  const stmt = db.prepare('SELECT * FROM t');
  console.log('columns:', JSON.stringify(stmt.columns()));
  const rows = [];
  while (stmt.step()) {
    const cols = stmt.columns();
    const obj = {};
    cols.forEach((c, i) => (obj[c.name] = stmt.get()[i]));
    rows.push(obj);
  }
  console.log('rows:', JSON.stringify(rows));
  stmt.free();
  db.close();
  console.log('OK');
})().catch((e) => { console.error('ERR', e); process.exit(1); });
