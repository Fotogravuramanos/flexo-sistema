const path = require("path");
const Database = require("better-sqlite3");

const dbPath = path.join(__dirname, "database.db");
const db = new Database(dbPath, { readonly: true });

const days = Number(process.argv[2] || 7);
const limit = Number(process.argv[3] || 200);

const rows = db.prepare(`
  SELECT
    timestamp,
    event_type,
    ip,
    method,
    route,
    status_code,
    operator_name,
    details,
    user_agent
  FROM access_logs
  WHERE datetime(timestamp) >= datetime('now', ?)
  ORDER BY datetime(timestamp) DESC
  LIMIT ?
`).all(`-${days} days`, limit);

if (!rows.length) {
  console.log(`Nenhum acesso encontrado nos ultimos ${days} dia(s).`);
  process.exit(0);
}

for (const row of rows) {
  console.log(
    [
      row.timestamp,
      row.event_type,
      row.ip || "-",
      row.method || "-",
      row.route || "-",
      String(row.status_code || 0),
      row.operator_name || "-",
      row.details || "-"
    ].join(" | ")
  );
}
