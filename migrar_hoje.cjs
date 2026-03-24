const Database = require('better-sqlite3');
const db = new Database('database.db');

const rows = db.prepare("SELECT * FROM producao WHERE start_time >= '2026-03-19T03:00:00.000Z' AND start_time <= '2026-03-20T02:59:59.999Z'").all();
console.log("OS de hoje na producao:", rows.length);

let ok = 0, skip = 0;
for (const r of rows) {
  try {
    const s = JSON.parse(r.saved_state || '{}');
    const f = s.formData || {};
    const client = s.sharedClient || s.billingClient || r.faturar_para || '';
    const area = parseFloat(f.area) || 0;
    const revenue = parseFloat(String(f.valorTotal || '0').replace(',', '.')) || 0;
    const serviceType = f.tipoServico || '';
    const osSeq = f.osSeq || '';
    const osBase = (r.os_final || '').replace(osSeq, '');

    db.prepare('INSERT OR REPLACE INTO os_history (id,os_base,os_seq,client,operator,area,revenue,service_type,status,timestamp,nome_base,nome_final,erro_msg,imagem_servico,imagem_maquina,saved_state,pdf_url,faturar_para,imagem_prova_cores,last_update) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      r.id, osBase, osSeq, client, r.operator || '', area, revenue, serviceType,
      r.status || 'TRATAMENTO', r.start_time || new Date().toISOString(),
      r.nome_base || '', r.nome_final || '', r.erro_msg || '',
      r.imagem_servico || '', r.imagem_maquina || '', r.saved_state || '{}',
      r.pdf_url || '', r.faturar_para || '', r.imagem_prova_cores || '',
      new Date().toISOString()
    );
    ok++;
    console.log('OK:', r.id, r.os_final, client, r.status);
  } catch (e) {
    skip++;
    console.log('ERRO:', r.id, r.os_final, e.message);
  }
}
console.log('Migradas:', ok, '| Erros:', skip);
