// ========================================
// PEDIDOS ENDPOINTS — Adicionar ao server.cjs
// ========================================
// Cole este código no seu server.cjs, logo após os endpoints de producao.

// --- Criar tabela de pedidos (adicionar no bloco de criação de tabelas) ---
/*
db.exec(`
  CREATE TABLE IF NOT EXISTS pedidos (
    id TEXT PRIMARY KEY,
    numero_pedido TEXT NOT NULL,
    cliente_faturamento_id TEXT,
    cliente_faturamento_nome TEXT,
    os_ids TEXT DEFAULT '[]',
    periodo TEXT,
    condicoes_pagamento TEXT DEFAULT 'À Vista',
    desconto REAL DEFAULT 0,
    subtotal REAL DEFAULT 0,
    valor_final REAL DEFAULT 0,
    status TEXT DEFAULT 'EMITIDO',
    criado_em TEXT,
    criado_por TEXT,
    data_pagamento TEXT,
    nota_fiscal TEXT,
    data_vencimento TEXT,
    observacoes TEXT
  )
`);
*/

// --- Endpoints ---

// GET /api/pedidos
/*
app.get('/api/pedidos', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM pedidos ORDER BY criado_em DESC').all();
    const data = rows.map(r => ({
      id: r.id,
      numeroPedido: r.numero_pedido,
      clienteFaturamentoId: r.cliente_faturamento_id,
      clienteFaturamentoNome: r.cliente_faturamento_nome,
      osIds: JSON.parse(r.os_ids || '[]'),
      periodo: r.periodo,
      condicoesPagamento: r.condicoes_pagamento,
      desconto: r.desconto || 0,
      subtotal: r.subtotal || 0,
      valorFinal: r.valor_final || 0,
      status: r.status,
      criadoEm: r.criado_em,
      criadoPor: r.criado_por,
      dataPagamento: r.data_pagamento || undefined,
      notaFiscal: r.nota_fiscal || undefined,
      dataVencimento: r.data_vencimento || undefined,
      observacoes: r.observacoes || undefined,
    }));
    res.json({ data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
*/

// POST /api/pedidos (criar)
/*
app.post('/api/pedidos', (req, res) => {
  try {
    const p = req.body;
    db.prepare(`INSERT INTO pedidos (id, numero_pedido, cliente_faturamento_id, cliente_faturamento_nome, os_ids, periodo, condicoes_pagamento, desconto, subtotal, valor_final, status, criado_em, criado_por, data_pagamento, nota_fiscal, data_vencimento, observacoes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      p.id, p.numeroPedido, p.clienteFaturamentoId, p.clienteFaturamentoNome,
      JSON.stringify(p.osIds || []), p.periodo || '', p.condicoesPagamento || 'À Vista',
      p.desconto || 0, p.subtotal || 0, p.valorFinal || 0,
      p.status || 'EMITIDO', p.criadoEm, p.criadoPor,
      p.dataPagamento || null, p.notaFiscal || null, p.dataVencimento || null, p.observacoes || null
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
*/

// PATCH /api/pedidos/:id (atualizar)
/*
app.patch('/api/pedidos/:id', (req, res) => {
  try {
    const p = req.body;
    db.prepare(`UPDATE pedidos SET
      numero_pedido = COALESCE(?, numero_pedido),
      cliente_faturamento_id = COALESCE(?, cliente_faturamento_id),
      cliente_faturamento_nome = COALESCE(?, cliente_faturamento_nome),
      os_ids = COALESCE(?, os_ids),
      periodo = COALESCE(?, periodo),
      condicoes_pagamento = COALESCE(?, condicoes_pagamento),
      desconto = COALESCE(?, desconto),
      subtotal = COALESCE(?, subtotal),
      valor_final = COALESCE(?, valor_final),
      status = COALESCE(?, status),
      data_pagamento = ?,
      nota_fiscal = ?,
      data_vencimento = ?,
      observacoes = ?
      WHERE id = ?`).run(
      p.numeroPedido || null, p.clienteFaturamentoId || null, p.clienteFaturamentoNome || null,
      p.osIds ? JSON.stringify(p.osIds) : null, p.periodo || null, p.condicoesPagamento || null,
      p.desconto != null ? p.desconto : null, p.subtotal != null ? p.subtotal : null,
      p.valorFinal != null ? p.valorFinal : null, p.status || null,
      p.dataPagamento || null, p.notaFiscal || null, p.dataVencimento || null, p.observacoes || null,
      req.params.id
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
*/

// DELETE /api/pedidos/:id
/*
app.delete('/api/pedidos/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM pedidos WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
*/

// --- Também precisa adicionar essas colunas na tabela os_history (se não existirem): ---
/*
try { db.exec("ALTER TABLE os_history ADD COLUMN status_faturamento TEXT DEFAULT 'SEM_PEDIDO'"); } catch(e) {}
try { db.exec("ALTER TABLE os_history ADD COLUMN pedido_id TEXT DEFAULT ''"); } catch(e) {}
try { db.exec("ALTER TABLE os_history ADD COLUMN pedido_numero TEXT DEFAULT ''"); } catch(e) {}
*/

// --- No endpoint PATCH /api/os-history/:id/status, adicionar suporte para statusFaturamento: ---
// Quando o status vier como 'EM_PEDIDO', 'SEM_PEDIDO' ou 'FATURADA', atualizar a coluna status_faturamento
// além do status normal. Exemplo:
/*
if (['EM_PEDIDO', 'SEM_PEDIDO', 'FATURADA'].includes(status)) {
  db.prepare('UPDATE os_history SET status_faturamento = ?, pedido_id = ?, pedido_numero = ? WHERE id = ?')
    .run(status, body.pedidoId || '', body.pedidoNumero || '', id);
}
*/

// --- No GET /api/os-history, mapear os campos: ---
// statusFaturamento: r.status_faturamento || 'SEM_PEDIDO',
// pedidoId: r.pedido_id || undefined,
// pedidoNumero: r.pedido_numero || undefined,
