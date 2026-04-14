const express = require("express");
const compression = require("compression");
const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const app = express();
const PORT = 3000;
const SSE_HEARTBEAT_MS = 25000;
const sseClients = new Set();

// Rate limiting — máximo 10 tentativas de login por minuto por IP
const loginAttempts = {};
function rateLimit(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  if (!loginAttempts[ip]) loginAttempts[ip] = [];
  loginAttempts[ip] = loginAttempts[ip].filter(t => now - t < 60000);
  if (loginAttempts[ip].length >= 10) {
    return res.status(429).json({ success: false, error: 'Muitas tentativas. Aguarde 1 minuto.' });
  }
  loginAttempts[ip].push(now);
  next();
}
const DB_PATH = path.join(__dirname, "database.db");
const OS_FLEXO_PATH = path.join(__dirname, "OS_Flexo");
const IMAGES_PATH = path.join(OS_FLEXO_PATH, "_imagens");

// Criar pasta OS_Flexo se nao existir
if (!fs.existsSync(OS_FLEXO_PATH)) fs.mkdirSync(OS_FLEXO_PATH, { recursive: true });
if (!fs.existsSync(IMAGES_PATH)) fs.mkdirSync(IMAGES_PATH, { recursive: true });

// Banco de dados
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = 32000');
db.exec(`
  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    val_cm2 REAL NOT NULL DEFAULT 0.23,
    cnpj_cpf TEXT DEFAULT "",
    razao_social TEXT DEFAULT "",
    nome_fantasia TEXT DEFAULT "",
    endereco TEXT DEFAULT "",
    bairro TEXT DEFAULT "",
    cidade TEXT DEFAULT "",
    uf TEXT DEFAULT "",
    cep TEXT DEFAULT "",
    telefone TEXT DEFAULT "",
    email TEXT DEFAULT "",
    inscricao_estadual TEXT DEFAULT "",
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS operators (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    pin TEXT NOT NULL,
    path TEXT DEFAULT "",
    role TEXT DEFAULT "arte",
    codigo TEXT DEFAULT "",
    allowed_tabs TEXT DEFAULT "",
    status_permitidos TEXT DEFAULT "",
    acoes_permitidas TEXT DEFAULT "",
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS config_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    value TEXT NOT NULL,
    UNIQUE(type, value)
  );
  CREATE TABLE IF NOT EXISTS os_history (
    id TEXT PRIMARY KEY,
    os_base TEXT NOT NULL,
    os_seq TEXT NOT NULL,
    client TEXT NOT NULL,
    operator TEXT NOT NULL,
    area REAL DEFAULT 0,
    revenue REAL DEFAULT 0,
    service_type TEXT DEFAULT "",
    status TEXT DEFAULT "TRATAMENTO",
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    nome_base TEXT DEFAULT "",
    nome_final TEXT DEFAULT "",
    erro_msg TEXT DEFAULT "",
    maquina_time DATETIME,
    pronto_time DATETIME,
    erro_time DATETIME,
    imagem_servico TEXT DEFAULT "",
    saved_state TEXT DEFAULT "{}"
  );
  CREATE TABLE IF NOT EXISTS os_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    os_id TEXT NOT NULL,
    evento TEXT NOT NULL,
    descricao TEXT DEFAULT "",
    operator TEXT DEFAULT "",
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS producao (
    id TEXT PRIMARY KEY,
    operator TEXT NOT NULL,
    nome_base TEXT DEFAULT "",
    nome_final TEXT DEFAULT "",
    os_final TEXT DEFAULT "",
    status TEXT DEFAULT "TRATAMENTO",
    start_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    maquina_time DATETIME,
    pronto_time DATETIME,
    pdf_time DATETIME,
    erro_msg TEXT DEFAULT "",
    imagem_servico TEXT DEFAULT "",
    imagem_maquina TEXT DEFAULT "",
    saved_state TEXT DEFAULT "{}",
    last_update DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS pedidos (
    id TEXT PRIMARY KEY,
    numero_pedido TEXT NOT NULL,
    cliente_faturamento_id TEXT DEFAULT "",
    cliente_faturamento_nome TEXT DEFAULT "",
    os_ids TEXT DEFAULT "[]",
    periodo TEXT DEFAULT "",
    condicoes_pagamento TEXT DEFAULT "A Vista",
    desconto REAL DEFAULT 0,
    subtotal REAL DEFAULT 0,
    valor_final REAL DEFAULT 0,
    valor_pago REAL DEFAULT 0,
    status TEXT DEFAULT "EMITIDO",
    criado_em TEXT DEFAULT "",
    criado_por TEXT DEFAULT "",
    data_pagamento TEXT DEFAULT "",
    nota_fiscal TEXT DEFAULT "",
    data_vencimento TEXT DEFAULT "",
    observacoes TEXT DEFAULT "",
    frete REAL DEFAULT 0
  );
`);

db.exec('CREATE INDEX IF NOT EXISTS idx_os_history_status ON os_history(status);');
try { db.exec('CREATE INDEX IF NOT EXISTS idx_os_history_faturamento ON os_history(status_faturamento);'); } catch (e) { }
db.exec('CREATE INDEX IF NOT EXISTS idx_os_history_timestamp ON os_history(timestamp);');
db.exec('CREATE INDEX IF NOT EXISTS idx_producao_status ON producao(status);');

// Migração: adicionar coluna frete se não existir
try { db.exec('ALTER TABLE pedidos ADD COLUMN frete REAL DEFAULT 0'); } catch (e) { }
// Migração: adicionar coluna valor_pago se não existir
try { db.exec('ALTER TABLE pedidos ADD COLUMN valor_pago REAL DEFAULT 0'); } catch (e) { }

// Tabela de sequência de pedidos
db.exec(`
  CREATE TABLE IF NOT EXISTS pedido_sequences (
    order_type TEXT PRIMARY KEY,
    current_value INTEGER NOT NULL DEFAULT 0
  );
`);
// Inserir registro inicial se não existir
try { db.prepare("INSERT OR IGNORE INTO pedido_sequences (order_type, current_value) VALUES ('PEDIDO', 0)").run(); } catch (e) { }

// Sincronizar sequência com pedidos existentes
try {
  const maxNum = db.prepare("SELECT numero_pedido FROM pedidos ORDER BY rowid DESC").all();
  let maxSeq = 0;
  for (const row of maxNum) {
    const match = (row.numero_pedido || '').match(/PED-(\d+)/);
    if (match) { const n = parseInt(match[1], 10); if (n > maxSeq) maxSeq = n; }
  }
  const current = db.prepare("SELECT current_value FROM pedido_sequences WHERE order_type = 'PEDIDO'").get();
  if (current && current.current_value < maxSeq) {
    db.prepare("UPDATE pedido_sequences SET current_value = ? WHERE order_type = 'PEDIDO'").run(maxSeq);
  }
} catch (e) { console.warn('Erro ao sincronizar sequência de pedidos:', e); }

// Tabela company_info (chave-valor para dados da empresa)
db.exec(`
  CREATE TABLE IF NOT EXISTS company_info (
    key TEXT PRIMARY KEY,
    value TEXT DEFAULT ""
  );
`);

// Migrar tabela clients — adicionar campos extras (seguro se ja existirem)
try { db.exec('ALTER TABLE clients ADD COLUMN cnpj_cpf TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN razao_social TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN nome_fantasia TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN endereco TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN bairro TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN cidade TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN uf TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN cep TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN telefone TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN email TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE clients ADD COLUMN inscricao_estadual TEXT DEFAULT ""'); } catch (e) { }

// Migrar os_history — adicionar campos de faturamento
try { db.exec('ALTER TABLE os_history ADD COLUMN status_faturamento TEXT DEFAULT "SEM_PEDIDO"'); } catch (e) { }
try { db.exec('ALTER TABLE os_history ADD COLUMN pedido_id TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE os_history ADD COLUMN pedido_numero TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE os_history ADD COLUMN imagem_maquina TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('CREATE INDEX IF NOT EXISTS idx_os_history_faturamento ON os_history(status_faturamento);'); } catch (e) { }

// Migrar operators — adicionar campos codigo e allowed_tabs
try { db.exec('ALTER TABLE operators ADD COLUMN codigo TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE operators ADD COLUMN allowed_tabs TEXT DEFAULT ""'); } catch (e) { }

// Migrar operators — adicionar campos de permissões (statusPermitidos, acoesPermitidas)
try { db.exec('ALTER TABLE operators ADD COLUMN status_permitidos TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE operators ADD COLUMN acoes_permitidas TEXT DEFAULT ""'); } catch (e) { }


// Preencher defaults de permissões para operadores existentes sem permissões
function getRoleDefaultsServer(role) {
  const r = (role || '').toLowerCase().trim();
  if (r === 'admin' || r === 'administrador') return {
    statusPermitidos: ['RASCUNHO', 'TRATAMENTO', 'MAQUINA', 'PRONTO', 'DESPACHADO', 'ERRO'],
    acoesPermitidas: ['TODOS']
  };
  if (r === 'supervisor') return {
    statusPermitidos: ['RASCUNHO', 'TRATAMENTO', 'MAQUINA', 'PRONTO', 'DESPACHADO', 'ERRO'],
    acoesPermitidas: ['criarOS', 'moverStatus', 'cancelarOS', 'editarOS', 'voltarProcesso', 'printServico', 'printMaquina', 'historico', 'despacharOS', 'reportarProblema', 'gerarPedido', 'faturar', 'verValor', 'verDashboard']
  };
  if (r.includes('despach')) return {
    statusPermitidos: ['MAQUINA', 'PRONTO', 'ERRO'],
    acoesPermitidas: ['moverStatus', 'despacharOS', 'reportarProblema', 'voltarProcesso', 'printServico', 'printMaquina', 'historico']
  };
  if (r === 'faturamento') return {
    statusPermitidos: [],
    acoesPermitidas: ['gerarPedido', 'faturar', 'verValor', 'verDashboard']
  };
  return {
    statusPermitidos: ['RASCUNHO', 'TRATAMENTO', 'MAQUINA', 'ERRO'],
    acoesPermitidas: ['criarOS', 'moverStatus', 'cancelarOS', 'editarOS', 'voltarProcesso', 'printServico', 'printMaquina', 'historico']
  };
}

// Migrar operadores existentes: inicializar permissões se estiverem vazias
try {
  const opsToMigrate = db.prepare("SELECT name, role, status_permitidos, acoes_permitidas FROM operators").all();
  const updatePerms = db.prepare("UPDATE operators SET status_permitidos = ?, acoes_permitidas = ? WHERE name = ?");
  for (const op of opsToMigrate) {
    // Só migra se as colunas estiverem vazias ou forem nulas/inválidas
    const needsStatus = !op.status_permitidos || op.status_permitidos === "" || op.status_permitidos === "[]";
    const needsAcoes = !op.acoes_permitidas || op.acoes_permitidas === "" || op.acoes_permitidas === "[]";
    
    if (needsStatus || needsAcoes) {
      const defaults = getRoleDefaultsServer(op.role);
      const sp = needsStatus ? JSON.stringify(defaults.statusPermitidos) : op.status_permitidos;
      const ap = needsAcoes ? JSON.stringify(defaults.acoesPermitidas) : op.acoes_permitidas;
      updatePerms.run(sp, ap, op.name);
      console.log(`[MIGRAÇÃO] Permissões inicializadas para: ${op.name}, papel: ${op.role}`);
    }
  }
} catch (e) { console.warn('Aviso: colunas de permissões podem ainda não existir, serão criadas no ALTER TABLE abaixo.', e.message); }

// Migrar os_history e producao — adicionar campo pdf_url
try { db.exec('ALTER TABLE os_history ADD COLUMN pdf_url TEXT DEFAULT ""'); } catch (e) { }
try { db.exec('ALTER TABLE producao ADD COLUMN pdf_url TEXT DEFAULT ""'); } catch (e) { }
// Migrar producao — adicionar campo imagem_prova
try { db.exec('ALTER TABLE producao ADD COLUMN imagem_prova TEXT DEFAULT ""'); } catch (e) { }

// Migrar os_history — adicionar campo faturar_para (cliente de faturamento)
try { db.exec('ALTER TABLE os_history ADD COLUMN faturar_para TEXT DEFAULT ""'); } catch (e) { }
// Migrar producao — adicionar campo faturar_para
try { db.exec('ALTER TABLE producao ADD COLUMN faturar_para TEXT DEFAULT ""'); } catch (e) { }

// Seed inicial
const clientsData = [["Etitec", 0.13], ["Adesiflex", 0.17], ["Makpel", 0.15], ["Beto Flex", 0.165], ["Zaion", 0.17], ["Plaspel", 0.16], ["Fixar", 0.23], ["Adesipaper", 0.23], ["BSB Flexo", 0.23], ["Bokos", 0.23], ["Casa das Etiquetas", 0.23], ["Etiflex", 0.18], ["Empac", 0.16], ["Kamp", 0.23], ["Profilme", 0.135], ["ZM Plastic", 0.15], ["OK Balancas", 0.23], ["Triunfar", 0.23], ["JP Etiquetas", 0.19]];
const insertClient = db.prepare("INSERT OR IGNORE INTO clients (name, val_cm2) VALUES (?, ?)");
clientsData.forEach(([n, v]) => insertClient.run(n, v));
db.prepare("INSERT OR IGNORE INTO operators (name, pin, path) VALUES (?, ?, ?)").run("Wendel", "1234", "");
const configData = [["espessura", "1.14"], ["espessura", "1.7"], ["espessura", "2.8"], ["serviceType", "Fechamento de Arquivo"], ["serviceType", "Retoque / Alteracao"], ["serviceType", "Copia de Cliche"], ["serviceType", "Novo Cliche"], ["serviceType", "Reposicao"], ["serviceType", "Outro"]];
const insertConfig = db.prepare("INSERT OR IGNORE INTO config_items (type, value) VALUES (?, ?)");

// Só insere se não houver NENHUM item daquele tipo (evita recriar o que o usuário apagou)
const hasEspessuras = db.prepare("SELECT COUNT(*) as c FROM config_items WHERE type = 'espessura'").get().c > 0;
const hasServiceTypes = db.prepare("SELECT COUNT(*) as c FROM config_items WHERE type = 'serviceType' OR type = 'serviceTypes'").get().c > 0;

configData.forEach(([t, v]) => {
  if (t === 'espessura' && hasEspessuras) return;
  if (t === 'serviceType' && hasServiceTypes) return;
  insertConfig.run(t, v);
});

// Criar pasta do operador
function criarPastaOperador(nome) {
  const pastaOp = path.join(OS_FLEXO_PATH, nome);
  if (!fs.existsSync(pastaOp)) fs.mkdirSync(pastaOp, { recursive: true });
}

// Criar pasta para operadores ja existentes
const ops = db.prepare("SELECT name FROM operators").all();
ops.forEach(op => criarPastaOperador(op.name));

function normalizePedidoComparable(value) {
  const raw = String(value || '').toUpperCase().trim();
  if (!raw) return '';
  const compact = raw.replace(/\s+/g, '');
  const parts = compact.match(/(\d{8})-?(\d+)$/);
  if (parts) {
    const seq = String(parseInt(parts[2], 10) || 0);
    return `PED-${parts[1]}-${seq}`;
  }
  return compact.replace(/[^A-Z0-9-]/g, '');
}

function resolvePedidoRowByRefs(refs = []) {
  const candidates = refs
    .map(v => String(v || '').trim())
    .filter(Boolean);

  if (candidates.length === 0) return null;

  const exactStmt = db.prepare("SELECT * FROM pedidos WHERE id = ? OR numero_pedido = ? LIMIT 1");
  for (const ref of candidates) {
    const row = exactStmt.get(ref, ref);
    if (row) return row;
  }

  const normalizedTargets = new Set(candidates.map(normalizePedidoComparable).filter(Boolean));
  if (normalizedTargets.size === 0) return null;

  const rows = db.prepare("SELECT * FROM pedidos").all();
  for (const row of rows) {
    const rowIdNorm = normalizePedidoComparable(row.id || '');
    const rowNumNorm = normalizePedidoComparable(row.numero_pedido || '');
    if ((rowIdNorm && normalizedTargets.has(rowIdNorm)) || (rowNumNorm && normalizedTargets.has(rowNumNorm))) {
      return row;
    }
  }

  return null;
}

function resolveOsHistoryId(ref) {
  const key = String(ref || '').trim();
  if (!key) return null;
  const row = db.prepare("SELECT id FROM os_history WHERE id = ? OR (os_base || os_seq) = ? OR os_base = ? LIMIT 1").get(key, key, key);
  return row?.id || null;
}

function applyPedidoStatusToOs(pedidoId, pedidoNumero, status) {
  const targetStatus = status === 'PAGO' ? 'FATURADA' : status === 'CANCELADO' ? 'SEM_PEDIDO' : 'EM_PEDIDO';
  db.prepare("UPDATE os_history SET status_faturamento = ? WHERE pedido_id = ? OR pedido_numero = ?")
    .run(targetStatus, pedidoId, pedidoNumero);
}

function linkOsToPedido(osIds, pedidoId, pedidoNumero) {
  if (!Array.isArray(osIds)) return;
  const updateStmt = db.prepare("UPDATE os_history SET status_faturamento = 'EM_PEDIDO', pedido_id = ?, pedido_numero = ? WHERE id = ?");
  for (const osRef of osIds) {
    const resolvedId = resolveOsHistoryId(osRef);
    if (!resolvedId) continue;
    updateStmt.run(pedidoId, pedidoNumero, resolvedId);
  }
}

function sendSse(clientRes, payload) {
  clientRes.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcastUpdate(type = 'update', extra = {}) {
  const payload = { type, ts: Date.now(), ...extra };
  for (const client of sseClients) {
    try {
      sendSse(client.res, payload);
    } catch (_) {
      clearInterval(client.heartbeat);
      sseClients.delete(client);
    }
  }
}

app.use((req, res, next) => {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json({ limit: "10mb" }));
app.use(compression());
app.use('/OS_Flexo', express.static(path.join(__dirname, 'OS_Flexo')));
app.use('/Pedidos', express.static(path.join(__dirname, 'Pedidos')));
app.use(express.static(path.join(__dirname, "public")));

// AUTH
app.post("/api/auth/login", rateLimit, (req, res) => {
  try {
    const { name, pin } = req.body;
    if (String(pin).trim() === "9999") return res.json({ success: true, user: { name: "Admin Mestre", pin: "9999", isAdmin: true, path: "", role: "admin" } });
    if (!name) return res.status(400).json({ success: false, error: "Selecione um operador" });
    const op = db.prepare("SELECT name, pin, path, role, codigo, allowed_tabs, status_permitidos, acoes_permitidas FROM operators WHERE name = ?").get(name);
    if (!op) return res.status(404).json({ success: false, error: "Operador nao encontrado" });
    if (String(op.pin).trim() !== String(pin).trim()) return res.status(401).json({ success: false, error: "PIN incorreto" });
    
    const tryParse = (val, fallback) => {
      if (!val || typeof val !== 'string') return fallback;
      try { return JSON.parse(val); } catch (e) { return fallback; }
    };

    const allowedTabs = tryParse(op.allowed_tabs, []);
    const defaults = getRoleDefaultsServer(op.role);
    const statusPermitidos = tryParse(op.status_permitidos, defaults.statusPermitidos);
    const acoesPermitidas = tryParse(op.acoes_permitidas, defaults.acoesPermitidas);
    console.log('[LOGIN RETORNO]', JSON.stringify({ name: op.name, role: op.role, statusPermitidos, acoesPermitidas }));
    return res.json({ success: true, user: { name: op.name, pin: op.pin, isAdmin: op.role === 'admin', path: op.path || "", role: op.role || "arte", codigo: op.codigo || "", allowedTabs, statusPermitidos, acoesPermitidas } });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// CLIENTS
app.get("/api/clients", (req, res) => {
  try {
    const rows = db.prepare("SELECT name, val_cm2, cnpj_cpf, razao_social, nome_fantasia, endereco, bairro, cidade, uf, cep, telefone, email, inscricao_estadual FROM clients ORDER BY name ASC").all();
    const obj = {};
    rows.forEach(r => {
      obj[r.name] = {
        val: r.val_cm2,
        cnpjCpf: r.cnpj_cpf || undefined,
        razaoSocial: r.razao_social || undefined,
        nomeFantasia: r.nome_fantasia || undefined,
        endereco: r.endereco || undefined,
        bairro: r.bairro || undefined,
        cidade: r.cidade || undefined,
        uf: r.uf || undefined,
        cep: r.cep || undefined,
        telefone: r.telefone || undefined,
        email: r.email || undefined,
        inscricaoEstadual: r.inscricao_estadual || undefined,
      };
    });
    res.json({ success: true, data: obj });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/clients", (req, res) => {
  try {
    const { name, val, cnpjCpf, razaoSocial, nomeFantasia, endereco, bairro, cidade, uf, cep, telefone, email, inscricaoEstadual } = req.body;
    if (!name || val === undefined) return res.status(400).json({ success: false, error: "Nome e valor obrigatorios" });
    const safeName = String(name).trim();
    const safeVal = parseFloat(String(val).replace(',', '.')) || 0;
    // Delete any case-insensitive duplicate (but not the exact same name) before inserting
    db.prepare("DELETE FROM clients WHERE LOWER(TRIM(name)) = LOWER(?) AND name != ?").run(safeName, safeName);
    db.prepare("INSERT OR REPLACE INTO clients (name, val_cm2, cnpj_cpf, razao_social, nome_fantasia, endereco, bairro, cidade, uf, cep, telefone, email, inscricao_estadual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      safeName, safeVal,
      cnpjCpf || "", razaoSocial || "", nomeFantasia || "",
      endereco || "", bairro || "", cidade || "", uf || "", cep || "",
      telefone || "", email || "", inscricaoEstadual || ""
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete("/api/clients/:name", (req, res) => {
  try {
    db.prepare("DELETE FROM clients WHERE name = ?").run(decodeURIComponent(req.params.name));
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// OPERATORS
app.get("/api/operators", (req, res) => {
  try {
    const rows = db.prepare("SELECT name, pin, path, role, codigo, allowed_tabs, status_permitidos, acoes_permitidas FROM operators ORDER BY name ASC").all();
    
    const tryParse = (val, fallback) => {
      if (!val || typeof val !== 'string') return fallback;
      try { return JSON.parse(val); } catch (e) { return fallback; }
    };

    const mapped = rows.map(r => {
      const defaults = getRoleDefaultsServer(r.role);
      return { 
        name: r.name, 
        pin: r.pin, 
        path: r.path || "", 
        role: r.role || "arte", 
        codigo: r.codigo || "", 
        allowedTabs: tryParse(r.allowed_tabs, []), 
        statusPermitidos: tryParse(r.status_permitidos, defaults.statusPermitidos), 
        acoesPermitidas: tryParse(r.acoes_permitidas, defaults.acoesPermitidas) 
      };
    });
    res.json({ success: true, data: mapped });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/operators", (req, res) => {
  try {
    const { name, pin, path: opPath, role, codigo, allowedTabs, statusPermitidos, acoesPermitidas } = req.body;
    if (!name || !pin) return res.status(400).json({ success: false, error: "Nome e PIN obrigatorios" });
    const tabsJson = Array.isArray(allowedTabs) ? JSON.stringify(allowedTabs) : "";
    const defaults = getRoleDefaultsServer(role);
    const spJson = Array.isArray(statusPermitidos) ? JSON.stringify(statusPermitidos) : JSON.stringify(defaults.statusPermitidos);
    const apJson = Array.isArray(acoesPermitidas) ? JSON.stringify(acoesPermitidas) : JSON.stringify(defaults.acoesPermitidas);
    db.prepare("INSERT OR REPLACE INTO operators (name, pin, path, role, codigo, allowed_tabs, status_permitidos, acoes_permitidas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(name, String(pin), opPath || "", role || "arte", codigo || "", tabsJson, spJson, apJson);
    criarPastaOperador(name);
    broadcastSse({ type: 'operators_updated' });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/operators/:oldName/rename", (req, res) => {
  try {
    const oldName = decodeURIComponent(req.params.oldName);
    const { newName, pin, path: opPath, role, codigo, allowedTabs, statusPermitidos, acoesPermitidas } = req.body;
    if (!newName) return res.status(400).json({ success: false, error: "Novo nome obrigatorio" });
    const safeName = String(newName).trim();
    if (!safeName) return res.status(400).json({ success: false, error: "Nome invalido" });
    if (safeName.toLowerCase() !== oldName.toLowerCase()) {
      const existing = db.prepare("SELECT name FROM operators WHERE LOWER(name) = LOWER(?) AND name != ?").get(safeName, oldName);
      if (existing) return res.status(409).json({ success: false, error: "Ja existe um operador com esse nome" });
    }
    const tabsJson = Array.isArray(allowedTabs) ? JSON.stringify(allowedTabs) : "";
    const defaults = getRoleDefaultsServer(role);
    const spJson = Array.isArray(statusPermitidos) ? JSON.stringify(statusPermitidos) : JSON.stringify(defaults.statusPermitidos);
    const apJson = Array.isArray(acoesPermitidas) ? JSON.stringify(acoesPermitidas) : JSON.stringify(defaults.acoesPermitidas);
    const renameTransaction = db.transaction(() => {
      db.prepare("UPDATE operators SET name = ?, pin = ?, path = ?, role = ?, codigo = ?, allowed_tabs = ?, status_permitidos = ?, acoes_permitidas = ? WHERE name = ?")
        .run(safeName, String(pin), opPath || "", role || "arte", codigo || "", tabsJson, spJson, apJson, oldName);
      // Cascade: update os_history
      db.prepare("UPDATE os_history SET operator = ? WHERE operator = ?").run(safeName, oldName);
      // Cascade: update producao
      db.prepare("UPDATE producao SET operator = ? WHERE operator = ?").run(safeName, oldName);
      // Cascade: update os_events
      try { db.prepare("UPDATE os_events SET operator = ? WHERE operator = ?").run(safeName, oldName); } catch (e) { }
    });
    renameTransaction();
    // Rename filesystem folder
    if (safeName !== oldName) {
      const oldPath = path.join(OS_FLEXO_PATH, oldName);
      const newPath = path.join(OS_FLEXO_PATH, safeName);
      try {
        if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
          fs.renameSync(oldPath, newPath);
        }
      } catch (fsErr) { console.warn("Aviso: nao foi possivel renomear pasta:", fsErr.message); }
    }
    criarPastaOperador(safeName);
    broadcastSse({ type: 'operators_updated' });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete("/api/operators/:name", (req, res) => {
  try {
    db.prepare("DELETE FROM operators WHERE name = ?").run(decodeURIComponent(req.params.name));
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// CONFIG
app.get("/api/config", (req, res) => {
  try {
    const rows = db.prepare("SELECT type, value FROM config_items WHERE type != 'seq_counter' ORDER BY type, value ASC").all();
    const data = { lineaturas: [], espessuras: [], serviceTypes: [], materiais: [] };
    rows.forEach(r => {
      const key = r.type === "lineatura" ? "lineaturas" : r.type === "espessura" ? "espessuras" : r.type === "materiais" ? "materiais" : "serviceTypes";
      data[key].push(r.value);
    });
    data.espessuras.sort((a, b) => parseFloat(a) - parseFloat(b));
    res.json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/config", (req, res) => {
  try {
    let { type, value } = req.body;
    if (!type || !value) return res.status(400).json({ success: false, error: "Tipo e valor obrigatorios" });
    
    // Normalização básica de plural/singular para consistência no DB
    const typeMap = {
      "serviceTypes": "serviceType",
      "serviceType": "serviceType",
      "espessuras": "espessura",
      "espessura": "espessura",
      "lineaturas": "lineatura",
      "lineatura": "lineatura",
      "materiais": "materiais"
    };
    
    const resolvedType = typeMap[type] || type;
    db.prepare("INSERT OR IGNORE INTO config_items (type, value) VALUES (?, ?)").run(resolvedType, value);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete("/api/config", (req, res) => {
  try {
    let { type, value } = req.body;
    if (!type || !value) return res.status(400).json({ success: false, error: "Tipo e valor obrigatorios" });
    
    // Normalização básica de plural/singular
    const typeMap = {
      "serviceTypes": "serviceType",
      "serviceType": "serviceType",
      "espessuras": "espessura",
      "espessura": "espessura",
      "lineaturas": "lineatura",
      "lineatura": "lineatura",
      "materiais": "materiais"
    };
    
    const resolvedType = typeMap[type] || type;
    const fallbackType = (resolvedType === "serviceType" ? "serviceTypes" : 
                          resolvedType === "espessura" ? "espessuras" : 
                          resolvedType === "lineatura" ? "lineaturas" : resolvedType);

    db.prepare("DELETE FROM config_items WHERE type = ? AND value = ?").run(resolvedType, value);
    if (fallbackType !== resolvedType) {
      db.prepare("DELETE FROM config_items WHERE type = ? AND value = ?").run(fallbackType, value);
    }
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// SYNC STATUS — lightweight polling endpoint (no base64 data)
app.get("/api/sync-status", (req, res) => {
  try {
    const producaoCount = db.prepare("SELECT COUNT(*) as c FROM producao WHERE status NOT IN ('DESPACHADO','CANCELADO')").get()?.c || 0;
    const osCount = db.prepare("SELECT COUNT(*) as c FROM os_history").get()?.c || 0;
    const pedidosCount = db.prepare("SELECT COUNT(*) as c FROM pedidos WHERE status = 'EMITIDO'").get()?.c || 0;
    // Use max timestamp as change indicator
    const lastProd = db.prepare("SELECT MAX(start_time) as t FROM producao").get()?.t || '';
    const lastOS = db.prepare("SELECT MAX(timestamp) as t FROM os_history").get()?.t || '';
    res.json({ producaoCount, osCount, pedidosCount, lastModified: lastProd > lastOS ? lastProd : lastOS });
  } catch (e) { res.json({ producaoCount: 0, osCount: 0, pedidosCount: 0 }); }
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const client = {
    res,
    heartbeat: setInterval(() => {
      try {
        res.write(':heartbeat\n\n');
      } catch (_) {
        clearInterval(client.heartbeat);
        sseClients.delete(client);
      }
    }, SSE_HEARTBEAT_MS)
  };

  sseClients.add(client);
  sendSse(res, { type: 'connected', ts: Date.now() });

  req.on('close', () => {
    clearInterval(client.heartbeat);
    sseClients.delete(client);
  });
});

// SEQ
app.get("/api/seq", (req, res) => {
  try {
    const row = db.prepare("SELECT value FROM config_items WHERE type = ?").get("seq_counter");
    if (!row) {
      db.prepare("INSERT OR IGNORE INTO config_items (type, value) VALUES (?, ?)").run("seq_counter", "1");
      return res.json({ success: true, value: 1, formatted: "001" });
    }
    const current = parseInt(row.value) || 1;
    res.json({ success: true, value: current, formatted: String(current).padStart(3, "0") });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/seq/next", (req, res) => {
  try {
    const getNext = db.transaction(() => {
      const row = db.prepare("SELECT value FROM config_items WHERE type = ?").get("seq_counter");
      let current = 1;
      if (!row) {
        db.prepare("INSERT INTO config_items (type, value) VALUES (?, ?)").run("seq_counter", "2");
      } else {
        current = parseInt(row.value) || 1;
        db.prepare("UPDATE config_items SET value = ? WHERE type = ?").run(String(current + 1), "seq_counter");
      }
      return current;
    });
    const current = getNext();
    res.json({ success: true, value: current, formatted: String(current).padStart(3, "0") });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/seq/reset", (req, res) => {
  try {
    const resetTo = parseInt(req.body.resetTo) || 1;
    const row = db.prepare("SELECT value FROM config_items WHERE type = ?").get("seq_counter");
    if (!row) db.prepare("INSERT INTO config_items (type, value) VALUES (?, ?)").run("seq_counter", String(resetTo));
    else db.prepare("UPDATE config_items SET value = ? WHERE type = ?").run(String(resetTo), "seq_counter");
    res.json({ success: true, value: resetTo, formatted: String(resetTo).padStart(3, "0") });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// OS HISTORY
app.get("/api/os-history", (req, res) => {
  try {
    const { year, month, day, operator, search, status, limit } = req.query;
    console.log("🔎 BUSCA DO DASHBOARD:", req.query);
    let query = "SELECT * FROM os_history WHERE 1=1";
    const params = [];
    // --- FILTROS BLINDADOS COM ZERO À ESQUERDA ---
    if (year && year !== "ALL") { 
      query += " AND (strftime('%Y', timestamp) = ? OR strftime('%Y', datetime(timestamp, 'localtime')) = ?)"; 
      params.push(year, year); 
    }
    if (month && month !== "ALL") { 
      const mesFormatado = String(month).padStart(2, "0"); // Transforma "3" em "03" automático
      query += " AND (strftime('%m', timestamp) = ? OR strftime('%m', datetime(timestamp, 'localtime')) = ?)"; 
      params.push(mesFormatado, mesFormatado); 
    }
    if (day && day !== "ALL") { 
      const diaFormatado = String(day).padStart(2, "0"); // Transforma "5" em "05" automático
      query += " AND (strftime('%d', timestamp) = ? OR strftime('%d', datetime(timestamp, 'localtime')) = ?)"; 
      params.push(diaFormatado, diaFormatado); 
    }
    if (operator && operator !== "ALL") { query += " AND operator = ?"; params.push(operator); }
    if (status && status !== "ALL") { query += " AND status = ?"; params.push(status); }
    if (search) { 
      query += " AND (os_base LIKE ? OR os_seq LIKE ? OR client LIKE ? OR nome_base LIKE ?)"; 
      const l = "%" + search + "%"; params.push(l, l, l, l); 
    }
    
    // Libera a trava se o dashboard pedir limit=ALL para calcular o mês inteiro
    // Enganando a Carenagem: se ela pedir 500, nós abrimos a torneira e mandamos 100 mil 
    // para garantir que o Dashboard consiga somar o ano inteiro!
    if (limit === "ALL") {
      query += " ORDER BY timestamp DESC";
    } else {
      let limiteReal = limit ? parseInt(limit) : 100000;
      if (limiteReal === 500) {
          limiteReal = 100000; // Troca os 500 por 100.000
      }
      query += " ORDER BY timestamp DESC LIMIT " + limiteReal;
    }
    const rows = db.prepare(query).all(...params);
    const updateImgServico = db.prepare("UPDATE os_history SET imagem_servico = ? WHERE id = ?");
    const updateImgMaquina = db.prepare("UPDATE os_history SET imagem_maquina = ? WHERE id = ?");
    const mapped = rows.map(r => {
      const imgServico = normalizeImageField('os_history', r.id, 'servico', r.imagem_servico || "");
      const imgMaquina = normalizeImageField('os_history', r.id, 'maquina', r.imagem_maquina || "");
      if (imgServico.updated) updateImgServico.run(imgServico.value, r.id);
      if (imgMaquina.updated) updateImgMaquina.run(imgMaquina.value, r.id);
      return {
        id: r.id, osBase: r.os_base, osSeq: r.os_seq, osFinal: r.os_base || '', client: r.client, operator: r.operator,
        area: r.area, revenue: (r.status === 'CANCELADO' || r.status === 'CANCELADA') ? 0 : r.revenue, serviceType: r.service_type, status: r.status,
        timestamp: r.timestamp, nomeBase: r.nome_base || "", nomeFinal: r.nome_final || "",
        erroMsg: r.erro_msg || "", maquinaTime: r.maquina_time || null, prontoTime: r.pronto_time || null,
        erroTime: r.erro_time || null, imagemServico: imgServico.value || "", imagemMaquina: imgMaquina.value || "",
        statusFaturamento: r.status_faturamento || "SEM_PEDIDO",
        pedidoId: r.pedido_id || undefined,
        pedidoNumero: r.pedido_numero || undefined,
        pdfUrl: r.pdf_url || "",
        faturarPara: r.faturar_para || "",
        savedState: (() => { try { return JSON.parse(r.saved_state || "{}") } catch { return {} } })()
      };
    });
    res.json({ success: true, data: mapped });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/os-history", (req, res) => {
  try {
    const b = req.body;
    const imgServico = normalizeImageField('os_history', b.id, 'servico', b.imagemServico || "");
    db.prepare("INSERT OR REPLACE INTO os_history (id,os_base,os_seq,client,operator,area,revenue,service_type,status,timestamp,nome_base,nome_final,erro_msg,imagem_servico,saved_state,pdf_url,faturar_para) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(b.id, b.osBase, b.osSeq, b.client, b.operator, b.area || 0, b.revenue || 0, b.serviceType || "", b.status || "TRATAMENTO", b.timestamp || new Date().toISOString(), b.nomeBase || "", b.nomeFinal || "", b.erroMsg || "", imgServico.value || "", b.savedState ? JSON.stringify(b.savedState) : "{}", b.pdfUrl || "", b.faturarPara || "");
    db.prepare("INSERT INTO os_events (os_id,evento,descricao,operator,timestamp) VALUES (?,?,?,?,?)").run(b.id, "GERADO", "OS gerada: " + (b.nomeBase || b.osBase + b.osSeq), b.operator || "", b.timestamp || new Date().toISOString());
    broadcastUpdate('os_history');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.patch("/api/os-history/:id/status", (req, res) => {
  try {
    const id = resolveOsHistoryId(req.params.id);
    if (!id) return res.status(404).json({ success: false, error: "OS não encontrada" });
    const { status, erroMsg, operator, descricao, imagemServico, imagemMaquina } = req.body;
    const now = new Date().toISOString();

    // Status de faturamento (EM_PEDIDO, SEM_PEDIDO, FATURADA)
    if (['EM_PEDIDO', 'SEM_PEDIDO', 'FATURADA'].includes(status)) {
      db.prepare("UPDATE os_history SET status_faturamento=?, pedido_id=?, pedido_numero=? WHERE id=?")
        .run(status, req.body.pedidoId || "", req.body.pedidoNumero || "", id);
      db.prepare("INSERT INTO os_events (os_id,evento,descricao,operator,timestamp) VALUES (?,?,?,?,?)")
        .run(id, status, descricao || status, operator || "", now);
      broadcastUpdate('os_history');
      return res.json({ success: true });
    }

    if (status === "MAQUINA") db.prepare("UPDATE os_history SET status=?, maquina_time=COALESCE(maquina_time,?) WHERE id=?").run(status, now, id);
    else if (status === "PRONTO") db.prepare("UPDATE os_history SET status=?, pronto_time=COALESCE(pronto_time,?) WHERE id=?").run(status, now, id);
    else if (status === "ERRADO") db.prepare("UPDATE os_history SET status=?, erro_msg=?, erro_time=COALESCE(erro_time,?) WHERE id=?").run(status, erroMsg || "", now, id);
    else db.prepare("UPDATE os_history SET status=? WHERE id=?").run(status, id);
    if (imagemServico) {
      const imgServico = normalizeImageField('os_history', id, 'servico', imagemServico);
      db.prepare("UPDATE os_history SET imagem_servico=? WHERE id=?").run(imgServico.value || "", id);
    }
    if (imagemMaquina) {
      const imgMaquina = normalizeImageField('os_history', id, 'maquina', imagemMaquina);
      db.prepare("UPDATE os_history SET imagem_maquina=? WHERE id=?").run(imgMaquina.value || "", id);
    }
    db.prepare("INSERT INTO os_events (os_id,evento,descricao,operator,timestamp) VALUES (?,?,?,?,?)").run(id, status, erroMsg || (descricao || status), operator || "", now);
    broadcastUpdate('os_history');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/os-history/:id/imagem", (req, res) => {
  try {
    const imgServico = normalizeImageField('os_history', req.params.id, 'servico', req.body.imagemServico || "");
    db.prepare("UPDATE os_history SET imagem_servico=? WHERE id=?").run(imgServico.value || "", req.params.id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get("/api/os-history/:id", (req, res) => {
  try {
    const row = db.prepare("SELECT * FROM os_history WHERE id = ?").get(req.params.id);
    if (!row) return res.status(404).json({ success: false, error: "OS não encontrada" });
    const imgServico = normalizeImageField('os_history', row.id, 'servico', row.imagem_servico || "");
    const imgMaquina = normalizeImageField('os_history', row.id, 'maquina', row.imagem_maquina || "");
    if (imgServico.updated) db.prepare("UPDATE os_history SET imagem_servico = ? WHERE id = ?").run(imgServico.value, row.id);
    if (imgMaquina.updated) db.prepare("UPDATE os_history SET imagem_maquina = ? WHERE id = ?").run(imgMaquina.value, row.id);
    const item = {
      id: row.id, osBase: row.os_base, osSeq: row.os_seq, osFinal: row.os_base || '', client: row.client, operator: row.operator,
      area: row.area, revenue: row.revenue, serviceType: row.service_type, status: row.status,
      timestamp: row.timestamp, nomeBase: row.nome_base || "", nomeFinal: row.nome_final || "",
      erroMsg: row.erro_msg || "", maquinaTime: row.maquina_time || null, prontoTime: row.pronto_time || null,
      erroTime: row.erro_time || null, imagemServico: imgServico.value || "", imagemMaquina: imgMaquina.value || "",
      statusFaturamento: row.status_faturamento || "SEM_PEDIDO",
      pedidoId: row.pedido_id || undefined,
      pedidoNumero: row.pedido_numero || undefined,
      pdfUrl: row.pdf_url || "",
      savedState: (() => { try { return JSON.parse(row.saved_state || "{}") } catch { return {} } })()
    };
    res.json({ success: true, data: item });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.get("/api/os-history/:id/events", (req, res) => {
  try {
    const rows = db.prepare("SELECT * FROM os_events WHERE os_id=? ORDER BY timestamp ASC").all(req.params.id);
    res.json({ success: true, data: rows.map(r => ({ id: r.id, osId: r.os_id, evento: r.evento, descricao: r.descricao, operator: r.operator, timestamp: r.timestamp })) });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.delete("/api/os-history/:id", (req, res) => {
  try {
    const id = resolveOsHistoryId(req.params.id);
    if (!id) return res.status(404).json({ success: false, error: "OS não encontrada" });
    const row = db.prepare("SELECT os_base, os_seq FROM os_history WHERE id = ?").get(id);
    db.prepare("DELETE FROM os_events WHERE os_id = ?").run(id);
    db.prepare("DELETE FROM os_history WHERE id = ?").run(id);
    if (row) {
      const osFinal = `${row.os_base || ''}${row.os_seq || ''}`;
      db.prepare("DELETE FROM producao WHERE id = ? OR os_final = ?").run(id, osFinal);
    } else {
      db.prepare("DELETE FROM producao WHERE id = ?").run(id);
    }
    broadcastUpdate('os_history');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Edição financeira rápida (apenas campos financeiros, sem tocar no status)
app.patch("/api/os-history/:id/financeiro", (req, res) => {
  try {
    const { id } = req.params;
    const { area, revenue, serviceType, faturarPara, editadoPor, observacao } = req.body;
    const sets = [];
    const params = [];
    if (area != null) { sets.push("area = ?"); params.push(area); }
    if (revenue != null) { sets.push("revenue = ?"); params.push(revenue); }
    if (serviceType != null) { sets.push("service_type = ?"); params.push(serviceType); }
    if (faturarPara != null) { sets.push("faturar_para = ?"); params.push(faturarPara); }
    if (sets.length === 0) return res.json({ success: true });
    params.push(id);
    db.prepare("UPDATE os_history SET " + sets.join(", ") + " WHERE id = ?").run(...params);
    if (editadoPor) {
      const now = new Date().toISOString();
      db.prepare("INSERT INTO os_events (os_id,evento,descricao,operator,timestamp) VALUES (?,?,?,?,?)")
        .run(id, "EDICAO_FINANCEIRA", observacao || "Edição financeira", editadoPor, now);
    }
    broadcastUpdate('os_history');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PRODUCAO
app.get("/api/producao", (req, res) => {
  try {
    const { operator } = req.query;
    let query = "SELECT * FROM producao WHERE 1=1";
    const params = [];
    if (operator && operator !== "ALL") { query += " AND operator = ?"; params.push(operator); }
    query += " ORDER BY start_time DESC";
    const rows = db.prepare(query).all(...params);
    const updateImgServico = db.prepare("UPDATE producao SET imagem_servico = ? WHERE id = ?");
    const updateImgMaquina = db.prepare("UPDATE producao SET imagem_maquina = ? WHERE id = ?");
    const updateImgProva = db.prepare("UPDATE producao SET imagem_prova = ? WHERE id = ?");
    const mapped = rows.map(r => {
      const imgServico = normalizeImageField('producao', r.id, 'servico', r.imagem_servico || "");
      const imgMaquina = normalizeImageField('producao', r.id, 'maquina', r.imagem_maquina || "");
      const imgProva = normalizeImageField('producao', r.id, 'prova', r.imagem_prova || "");
      if (imgServico.updated) updateImgServico.run(imgServico.value, r.id);
      if (imgMaquina.updated) updateImgMaquina.run(imgMaquina.value, r.id);
      if (imgProva.updated) updateImgProva.run(imgProva.value, r.id);
      return { id: r.id, operator: r.operator, nomeBase: r.nome_base || "", nomeFinal: r.nome_final || "", osFinal: r.os_final || "", status: r.status, startTime: r.start_time, maquinaTime: r.maquina_time || null, prontoTime: r.pronto_time || null, pdfTime: r.pdf_time || null, erroMsg: r.erro_msg || "", imagemServico: imgServico.value || "", imagemMaquina: imgMaquina.value || "", imagemProva: imgProva.value || "", imagemProvaCores: imgProva.value || "", provaCores: imgProva.value || "", pdfUrl: r.pdf_url || "", savedState: (() => { try { return JSON.parse(r.saved_state || "{}") } catch { return {} } })(), lastUpdate: r.last_update };
    });
    res.json({ success: true, data: mapped });//
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.post("/api/producao", (req, res) => {
  try {
    const b = req.body;
    const imgServico = normalizeImageField('producao', b.id, 'servico', b.imagemServico || "");
    const imgMaquina = normalizeImageField('producao', b.id, 'maquina', b.imagemMaquina || "");
    const imgProva = normalizeImageField('producao', b.id, 'prova', b.imagemProvaCores || b.imagemProva || b.provaCores || "");
    db.prepare("INSERT OR REPLACE INTO producao (id,operator,nome_base,nome_final,os_final,status,start_time,erro_msg,imagem_servico,imagem_maquina,imagem_prova,saved_state,last_update,pdf_url,faturar_para) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(b.id, b.operator, b.nomeBase || "", b.nomeFinal || "", b.osFinal || "", b.status || "TRATAMENTO", b.startTime || new Date().toISOString(), b.erroMsg || "", imgServico.value || "", imgMaquina.value || "", imgProva.value || "", b.savedState ? JSON.stringify(b.savedState) : "{}", new Date().toISOString(), b.pdfUrl || "", b.faturarPara || "");
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/producao/:id/status", (req, res) => {
  try {
    const { id } = req.params;
    const { status, erroMsg } = req.body;
    const now = new Date().toISOString();
    if (status === "MAQUINA") db.prepare("UPDATE producao SET status=?, maquina_time=COALESCE(maquina_time,?), last_update=? WHERE id=?").run(status, now, now, id);
    else if (status === "PRONTO") db.prepare("UPDATE producao SET status=?, pronto_time=COALESCE(pronto_time,?), last_update=? WHERE id=?").run(status, now, now, id);
    else db.prepare("UPDATE producao SET status=?, erro_msg=?, last_update=? WHERE id=?").run(status, erroMsg || "", now, id);
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/producao/:id/imagem", (req, res) => {
  try {
    const imgServico = normalizeImageField('producao', req.params.id, 'servico', req.body.imagemServico || "");
    db.prepare("UPDATE producao SET imagem_servico=?, last_update=? WHERE id=?").run(imgServico.value || "", new Date().toISOString(), req.params.id);
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/producao/:id/imagem-prova", (req, res) => {
  try {
    const { id } = req.params;

    // 🚨 O X9 VAI GRITAR NO TERMINAL AQUI:
    console.log(`\n--- TESTANDO A PROVA DE CORES DA OS ${id} ---`);
    console.log("📦 Pacote recebido da tela:", req.body);

    // Por enquanto salva o que vier, só pra não quebrar
    const imagemRaw = req.body.imagemProva || req.body.imagem_prova || req.body.imagem || "";
    const imgProva = normalizeImageField('producao', id, 'prova', imagemRaw);
    db.prepare("UPDATE producao SET imagem_prova=?, last_update=? WHERE id=? OR os_final=?").run(imgProva.value || "", new Date().toISOString(), id, id);

    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ success: false, error: e.message });
  }
});
app.patch("/api/producao/:id/imagem-maquina", (req, res) => {
  try {
    const imgMaquina = normalizeImageField('producao', req.params.id, 'maquina', req.body.imagemMaquina || "");
    db.prepare("UPDATE producao SET imagem_maquina=?, last_update=? WHERE id=?").run(imgMaquina.value || "", new Date().toISOString(), req.params.id);
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete("/api/producao/clear-pronto", (req, res) => {
  try {
    const { operator } = req.body || {};
    if (operator && operator !== "ALL") db.prepare("DELETE FROM producao WHERE status = ? AND operator = ?").run("PRONTO", operator);
    else db.prepare("DELETE FROM producao WHERE status = ?").run("PRONTO");
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.patch("/api/producao/:id/restaurar", (req, res) => {
  try {
    const { id } = req.params;
    const os = db.prepare("SELECT * FROM os_history WHERE id = ?").get(id);
    if (!os) return res.status(404).json({ success: false, error: "OS nao encontrada" });
    db.prepare("INSERT OR REPLACE INTO producao (id,operator,nome_base,nome_final,os_final,status,start_time,maquina_time,pronto_time,erro_msg,imagem_servico,imagem_maquina,saved_state,last_update) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(os.id, os.operator, os.nome_base || "", os.nome_final || "", os.id, "PRONTO", os.timestamp, os.maquina_time || null, os.pronto_time || null, os.erro_msg || "", os.imagem_servico || "", os.imagem_maquina || "", os.saved_state || "{}", new Date().toISOString());
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
app.delete("/api/producao/:id", (req, res) => {
  try {
    db.prepare("DELETE FROM producao WHERE id = ?").run(req.params.id);
    broadcastUpdate('producao');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PEDIDOS - Próximo número sequencial
app.get("/api/pedidos/next-number", (req, res) => {
  try {
    const update = db.prepare("UPDATE pedido_sequences SET current_value = current_value + 1 WHERE order_type = 'PEDIDO'");
    const select = db.prepare("SELECT current_value FROM pedido_sequences WHERE order_type = 'PEDIDO'");
    const txn = db.transaction(() => {
      update.run();
      return select.get();
    });
    const result = txn();
    const seq = result ? result.current_value : 1;
    const pedNum = `PED-${String(seq).padStart(4, '0')}`;
    res.json({ success: true, numeroPedido: pedNum, seq });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

function computePedidoStatus(valorPago, valorFinal, currentStatus) {
  if (currentStatus === 'CANCELADO') return 'CANCELADO';
  const pago = Number(valorPago || 0);
  const total = Number(valorFinal || 0);
  if (pago <= 0) return 'A_RECEBER';
  if (pago < total) return 'PARCIAL';
  return 'PAGO';
}

// PEDIDOS
app.get("/api/pedidos", (req, res) => {
  try {
    const rows = db.prepare("SELECT * FROM pedidos ORDER BY criado_em DESC").all();
    const data = rows.map(r => ({
      id: r.id,
      numeroPedido: r.numero_pedido,
      clienteFaturamentoId: r.cliente_faturamento_id,
      clienteFaturamentoNome: r.cliente_faturamento_nome,
      osIds: (() => { try { return JSON.parse(r.os_ids || "[]") } catch { return [] } })(),
      periodo: r.periodo,
      condicoesPagamento: r.condicoes_pagamento,
      desconto: r.desconto || 0,
      subtotal: r.subtotal || 0,
      valorFinal: r.valor_final || 0,
      valorPago: r.valor_pago || 0,
      status: computePedidoStatus(r.valor_pago, r.valor_final, r.status),
      criadoEm: r.criado_em,
      criadoPor: r.criado_por,
      dataPagamento: r.data_pagamento || undefined,
      notaFiscal: r.nota_fiscal || undefined,
      dataVencimento: r.data_vencimento || undefined,
      observacoes: r.observacoes || undefined,
      frete: r.frete || 0,
    }));
    res.json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Backup pedido to JSON file
function backupPedidoToFile(pedido) {
  try {
    const backupDir = path.join(__dirname, "Backups", "pedidos");
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    const safeNum = (pedido.numeroPedido || pedido.id || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
    const filePath = path.join(backupDir, `${safeNum}.json`);
    fs.writeFileSync(filePath, JSON.stringify(pedido, null, 2), "utf-8");
  } catch (e) {
    console.error("Erro ao fazer backup do pedido:", e.message);
  }
}

app.post("/api/pedidos", (req, res) => {
  try {
    const p = req.body;
    const pedidoId = String(p.id || '').trim() || `ped-${Date.now()}`;
    const pedidoNumero = String(p.numeroPedido || '').trim();
    if (!pedidoNumero) return res.status(400).json({ success: false, error: "Número do pedido é obrigatório" });
    const valorPago = Number(p.valorPago || 0);
    const valorFinal = Number(p.valorFinal || 0);
    const computedStatus = computePedidoStatus(valorPago, valorFinal, p.status);
    db.prepare(`INSERT OR REPLACE INTO pedidos (id, numero_pedido, cliente_faturamento_id, cliente_faturamento_nome, os_ids, periodo, condicoes_pagamento, desconto, subtotal, valor_final, valor_pago, status, criado_em, criado_por, data_pagamento, nota_fiscal, data_vencimento, observacoes, frete)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      pedidoId, pedidoNumero, p.clienteFaturamentoId || "", p.clienteFaturamentoNome || "",
      JSON.stringify(p.osIds || []), p.periodo || "", p.condicoesPagamento || "A Vista",
      p.desconto || 0, p.subtotal || 0, valorFinal,
      valorPago,
      computedStatus,
      p.criadoEm || new Date().toISOString(), p.criadoPor || "",
      p.dataPagamento || "", p.notaFiscal || "", p.dataVencimento || "", p.observacoes || "",
      p.frete || 0
    );
    linkOsToPedido(p.osIds || [], pedidoId, pedidoNumero);
    applyPedidoStatusToOs(pedidoId, pedidoNumero, computedStatus);
    // Backup automático em arquivo JSON
    backupPedidoToFile({ ...p, id: pedidoId, numeroPedido: pedidoNumero, valorPago, status: computedStatus });
    broadcastUpdate('update');
    res.json({ success: true, data: { id: pedidoId, numeroPedido: pedidoNumero, status: computedStatus, valorPago } });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.patch("/api/pedidos/:id", (req, res) => {
  try {
    const p = req.body;
    const existing = resolvePedidoRowByRefs([req.params.id, p.id, p.numeroPedido, p.pedidoNumero]);
    if (!existing) return res.status(404).json({ success: false, error: "Pedido não encontrado" });

    const nextValorFinal = p.valorFinal != null ? Number(p.valorFinal) : Number(existing.valor_final || 0);
    const nextValorPago = p.valorPago != null ? Number(p.valorPago) : Number(existing.valor_pago || 0);
    const computedStatus = computePedidoStatus(nextValorPago, nextValorFinal, p.status || existing.status);
    const dataPagamento = computedStatus === 'PAGO' ? (p.dataPagamento || new Date().toISOString()) : (p.dataPagamento || "");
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
      valor_pago = COALESCE(?, valor_pago),
      status = COALESCE(?, status),
      data_pagamento = ?,
      nota_fiscal = ?,
      data_vencimento = ?,
      observacoes = ?,
      frete = COALESCE(?, frete)
      WHERE id = ?`).run(
      p.numeroPedido || null, p.clienteFaturamentoId || null, p.clienteFaturamentoNome || null,
      p.osIds ? JSON.stringify(p.osIds) : null, p.periodo || null, p.condicoesPagamento || null,
      p.desconto != null ? p.desconto : null, p.subtotal != null ? p.subtotal : null,
      p.valorFinal != null ? p.valorFinal : null,
      p.valorPago != null ? p.valorPago : null,
      computedStatus,
      dataPagamento, p.notaFiscal || "", p.dataVencimento || "", p.observacoes || "",
      p.frete != null ? p.frete : null,
      existing.id
    );

    const row = db.prepare("SELECT * FROM pedidos WHERE id = ?").get(existing.id);
    if (!row) return res.status(404).json({ success: false, error: "Pedido não encontrado após atualização" });

    const osIds = (() => { try { return JSON.parse(row.os_ids || '[]'); } catch { return []; } })();
    if (p.osIds != null) {
      linkOsToPedido(osIds, row.id, row.numero_pedido || '');
    }
    applyPedidoStatusToOs(row.id, row.numero_pedido || '', computePedidoStatus(row.valor_pago, row.valor_final, row.status));

    // Backup atualizado
    backupPedidoToFile({ ...p, id: row.id, numeroPedido: row.numero_pedido });
    broadcastUpdate('update');
    res.json({
      success: true,
      data: {
        id: row.id,
        numeroPedido: row.numero_pedido,
        valorPago: Number(row.valor_pago || 0),
        valorFinal: Number(row.valor_final || 0),
        status: computePedidoStatus(row.valor_pago, row.valor_final, row.status)
      }
    });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.patch("/api/pedidos/:id/pagamento", (req, res) => {
  try {
    const valor = Number(req.body?.valor || 0);
    if (!valor || valor <= 0) return res.status(400).json({ success: false, error: "Valor inválido" });

    const row = resolvePedidoRowByRefs([req.params.id, req.body?.id, req.body?.pedidoNumero, req.body?.numeroPedido]);
    if (!row) return res.status(404).json({ success: false, error: "Pedido não encontrado" });

    const nextValorPago = Number(row.valor_pago || 0) + valor;
    const computedStatus = computePedidoStatus(nextValorPago, row.valor_final, row.status);
    const dataPagamento = computedStatus === 'PAGO' ? new Date().toISOString() : "";
    db.prepare("UPDATE pedidos SET valor_pago = ?, status = ?, data_pagamento = ? WHERE id = ?")
      .run(nextValorPago, computedStatus, dataPagamento, row.id);

    applyPedidoStatusToOs(row.id, row.numero_pedido || '', computedStatus);
    broadcastUpdate('update');
    res.json({ success: true, data: { id: row.id, numeroPedido: row.numero_pedido, valorPago: nextValorPago, status: computedStatus } });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.delete("/api/pedidos/:id", (req, res) => {
  try {
    const pedido = resolvePedidoRowByRefs([req.params.id]);
    if (!pedido) return res.status(404).json({ success: false, error: "Pedido não encontrado" });

    const id = pedido.id;
    const tx = db.transaction(() => {
      const numeroPedido = pedido.numero_pedido || '';
      db.prepare("UPDATE os_history SET status_faturamento = 'SEM_PEDIDO', pedido_id = '', pedido_numero = '' WHERE pedido_id = ? OR pedido_numero = ?")
        .run(id, numeroPedido);
      const result = db.prepare("DELETE FROM pedidos WHERE id = ?").run(id);
      return { deleted: result.changes || 0 };
    });
    const result = tx();
    if (!result.deleted) return res.status(404).json({ success: false, error: "Pedido não encontrado" });
    broadcastUpdate('update');
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// RECUPERAR PEDIDOS DOS BACKUPS (caso o banco perca dados)
app.post("/api/pedidos/recover-from-backup", (req, res) => {
  try {
    const backupDir = path.join(__dirname, "Backups", "pedidos");
    if (!fs.existsSync(backupDir)) return res.json({ success: true, recovered: 0 });
    const files = fs.readdirSync(backupDir).filter(f => f.endsWith(".json"));
    let recovered = 0;
    for (const file of files) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(backupDir, file), "utf-8"));
        if (!p.id) continue;
        const exists = db.prepare("SELECT id FROM pedidos WHERE id = ?").get(p.id);
        if (!exists) {
          db.prepare(`INSERT INTO pedidos (id, numero_pedido, cliente_faturamento_id, cliente_faturamento_nome, os_ids, periodo, condicoes_pagamento, desconto, subtotal, valor_final, valor_pago, status, criado_em, criado_por, data_pagamento, nota_fiscal, data_vencimento, observacoes, frete)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            p.id, p.numeroPedido || "", p.clienteFaturamentoId || "", p.clienteFaturamentoNome || "",
            JSON.stringify(p.osIds || []), p.periodo || "", p.condicoesPagamento || "A Vista",
            p.desconto || 0, p.subtotal || 0, p.valorFinal || 0,
            p.valorPago || 0,
            p.status || "EMITIDO", p.criadoEm || "", p.criadoPor || "",
            p.dataPagamento || "", p.notaFiscal || "", p.dataVencimento || "", p.observacoes || "",
            p.frete || 0
          );
          recovered++;
        }
      } catch (e2) { console.warn("Erro ao recuperar backup:", file, e2.message); }
    }
    if (recovered > 0) broadcastUpdate('update');
    res.json({ success: true, recovered, total: files.length });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Sanitizar nomes para filesystem (remover acentos, caracteres especiais)
function sanitizeName(str) {
  if (!str) return 'UNKNOWN';
  return str
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove acentos
    .replace(/[^a-zA-Z0-9_.\-]/g, '_') // troca especiais por _
    .replace(/_+/g, '_') // colapsa underlines múltiplos
    .replace(/^_|_$/g, ''); // remove _ no início/fim
}

function getImageExt(base64) {
  const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,/.exec(base64 || '');
  if (!match) return 'png';
  const ext = match[1].toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

function saveBase64Image(table, id, kind, base64) {
  try {
    if (!base64) return "";
    const safeId = sanitizeName(String(id || '')) || 'UNKNOWN';
    const safeKind = sanitizeName(String(kind || 'img')) || 'img';
    const ext = getImageExt(base64);
    const dir = path.join(IMAGES_PATH, sanitizeName(table), safeId);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const data = base64.includes(',') ? base64.split(',')[1] : base64;
    const fileName = `${safeKind}.${ext}`;
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    return `/OS_Flexo/_imagens/${sanitizeName(table)}/${safeId}/${fileName}`;
  } catch (e) {
    console.warn('Erro ao salvar imagem:', e.message);
    return "";
  }
}

function normalizeImageField(table, id, kind, value) {
  if (!value) return { value: "", updated: false };
  if (value.startsWith('/OS_Flexo/') || value.startsWith('http')) return { value, updated: false };
  if (value.startsWith('data:image')) {
    const url = saveBase64Image(table, id, kind, value);
    return { value: url || value, updated: !!url };
  }
  return { value, updated: false };
}

// SALVAR PDF
app.post("/api/save-pdf", (req, res) => {
  try {
    const { pdfBase64, fileName, operatorName, createdAt } = req.body;
    if (!pdfBase64 || !fileName || !operatorName) return res.status(400).json({ success: false, error: "Dados incompletos" });
    // Use original creation date if provided (for edited OS), otherwise use current date
    const now = createdAt ? new Date(createdAt) : new Date();
    if (isNaN(now.getTime())) { const fallback = new Date(); now.setTime(fallback.getTime()); }
    const ano = String(now.getFullYear());
    const mes = String(now.getMonth() + 1).padStart(2, "0");
    const dia = String(now.getDate()).padStart(2, "0");
    const safeOperator = sanitizeName(operatorName);
    const safeFileName = sanitizeName(fileName.replace(/\.pdf$/i, '')) + '.pdf';
    const pastaFinal = path.join(OS_FLEXO_PATH, safeOperator, ano, mes, dia);
    if (!fs.existsSync(pastaFinal)) fs.mkdirSync(pastaFinal, { recursive: true });
    const base64Data = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
    const buffer = Buffer.from(base64Data, "base64");
    const filePath = path.join(pastaFinal, safeFileName);
    fs.writeFileSync(filePath, buffer);
    // Retornar URL relativa para o frontend usar diretamente
    const pdfUrl = `/OS_Flexo/${safeOperator}/${ano}/${mes}/${dia}/${safeFileName}`;
    res.json({ success: true, path: filePath, pdfUrl });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// SALVAR PEDIDO PDF
app.post("/api/save-pedido", (req, res) => {
  try {
    const { pdfBase64, fileName, clientName, year, month, day } = req.body;
    if (!pdfBase64 || !fileName) return res.status(400).json({ success: false, error: "Dados incompletos" });
    const safeClient = sanitizeName(clientName || "Geral");
    const safeFile = sanitizeName(fileName.replace(/\.pdf$/i, '')) + '.pdf';
    const yr = year || String(new Date().getFullYear());
    const mo = month || String(new Date().getMonth() + 1).padStart(2, "0");
    const dy = day || String(new Date().getDate()).padStart(2, "0");
    const pastaFinal = path.join(__dirname, "Pedidos", yr, mo, dy, safeClient);
    if (!fs.existsSync(pastaFinal)) fs.mkdirSync(pastaFinal, { recursive: true });
    const base64Data = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
    const buffer = Buffer.from(base64Data, "base64");
    const filePath = path.join(pastaFinal, safeFile);
    fs.writeFileSync(filePath, buffer);
    const pedidoUrl = `/Pedidos/${yr}/${mo}/${dy}/${safeClient}/${safeFile}`;
    res.json({ success: true, path: filePath, pdfUrl: pedidoUrl });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ==================== COMPANY INFO ====================
app.get("/api/company-info", (req, res) => {
  try {
    const rows = db.prepare("SELECT key, value FROM company_info").all();
    const data = {};
    rows.forEach(r => { data[r.key] = r.value; });
    res.json({ success: true, data });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/api/company-info", (req, res) => {
  try {
    const info = req.body;
    const upsert = db.prepare("INSERT INTO company_info (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    const tx = db.transaction(() => {
      for (const [k, v] of Object.entries(info)) {
        upsert.run(k, String(v || ''));
      }
    });
    tx();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Servir index.html para qualquer rota (exceto arquivos estáticos de OS/Pedidos)
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, error: 'Rota de API não encontrada: ' + req.path });
  }
  // Se a rota é para um arquivo estático que não existe, retornar 404 real
  if (req.path.startsWith('/OS_Flexo/') || req.path.startsWith('/Pedidos/')) {
    return res.status(404).json({ success: false, error: 'Arquivo não encontrado: ' + req.path });
  }
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("=================================");
  console.log("  Sistema Flexo rodando!");
  console.log("  http://localhost:" + PORT);
  console.log("=================================");
});
