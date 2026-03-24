const Database = require('better-sqlite3');
const db = new Database('C:/Flexo-Sistema/database.db');

console.log("⚙️  Puxando as 455 OS para o presente...");

// 1. Traz todas as OSs antigas para Março de 2026 (para aparecerem no "Este Ano")
db.exec(`UPDATE os_history SET timestamp = '2026-03-01T12:00:00.000Z'`);

// 2. A tela nova exige o "nomeBase". Se a OS antiga não tiver, a gente copia do código dela
db.exec(`UPDATE os_history SET nome_base = os_base || os_seq WHERE nome_base IS NULL OR nome_base = ''`);

// 3. Garante que os valores e áreas não estejam nulos
db.exec(`UPDATE os_history SET area = 0 WHERE area IS NULL`);
db.exec(`UPDATE os_history SET revenue = 0 WHERE revenue IS NULL`);

console.log("✅ As 455 OS foram atualizadas e injetadas no Dashboard!");
const qtd = db.prepare("SELECT COUNT(*) as c FROM os_history WHERE timestamp LIKE '2026%'").get();
console.log(`🚀 Total de OS prontas na tela: ${qtd.c}`);