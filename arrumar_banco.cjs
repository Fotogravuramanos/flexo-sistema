const Database = require('better-sqlite3');
const db = new Database('C:/Flexo-Sistema/database.db');

const alteracoes = [
    // Tabela: clients
    "ALTER TABLE clients ADD COLUMN val REAL DEFAULT 0;",
    "ALTER TABLE clients ADD COLUMN data_json TEXT DEFAULT '{}';",
    "ALTER TABLE clients ADD COLUMN created_at TEXT;",
    "ALTER TABLE clients ADD COLUMN updated_at TEXT;",

    // Tabela: operators
    "ALTER TABLE operators ADD COLUMN pin TEXT DEFAULT '';",
    "ALTER TABLE operators ADD COLUMN path TEXT DEFAULT '';",
    "ALTER TABLE operators ADD COLUMN codigo TEXT DEFAULT '';",
    "ALTER TABLE operators ADD COLUMN role TEXT DEFAULT 'arte';",
    "ALTER TABLE operators ADD COLUMN is_admin INTEGER DEFAULT 0;",
    "ALTER TABLE operators ADD COLUMN allowed_tabs_json TEXT DEFAULT '[]';",
    "ALTER TABLE operators ADD COLUMN status_permitidos_json TEXT DEFAULT '[]';",
    "ALTER TABLE operators ADD COLUMN acoes_permitidas_json TEXT DEFAULT '[]';",
    "ALTER TABLE operators ADD COLUMN created_at TEXT;",
    "ALTER TABLE operators ADD COLUMN updated_at TEXT;",

    // Tabela: os_history
    "ALTER TABLE os_history ADD COLUMN status TEXT DEFAULT 'RASCUNHO';",
    "ALTER TABLE os_history ADD COLUMN operator TEXT DEFAULT '';",
    "ALTER TABLE os_history ADD COLUMN erro_msg TEXT DEFAULT '';",
    "ALTER TABLE os_history ADD COLUMN pedido_numero TEXT;",
    "ALTER TABLE os_history ADD COLUMN status_faturamento TEXT;",
    "ALTER TABLE os_history ADD COLUMN image_servico_path TEXT;",
    "ALTER TABLE os_history ADD COLUMN image_maquina_path TEXT;",
    "ALTER TABLE os_history ADD COLUMN image_prova_cores_path TEXT;",
    "ALTER TABLE os_history ADD COLUMN data_json TEXT DEFAULT '{}';",
    "ALTER TABLE os_history ADD COLUMN created_at TEXT;",
    "ALTER TABLE os_history ADD COLUMN updated_at TEXT;",

    // Tabela: producao
    "ALTER TABLE producao ADD COLUMN status TEXT DEFAULT 'RASCUNHO';",
    "ALTER TABLE producao ADD COLUMN operator TEXT DEFAULT '';",
    "ALTER TABLE producao ADD COLUMN erro_msg TEXT DEFAULT '';",
    "ALTER TABLE producao ADD COLUMN image_servico_path TEXT;",
    "ALTER TABLE producao ADD COLUMN image_maquina_path TEXT;",
    "ALTER TABLE producao ADD COLUMN image_prova_cores_path TEXT;",
    "ALTER TABLE producao ADD COLUMN data_json TEXT DEFAULT '{}';",
    "ALTER TABLE producao ADD COLUMN created_at TEXT;",
    "ALTER TABLE producao ADD COLUMN updated_at TEXT;",

    // Tabela: pedidos
    "ALTER TABLE pedidos ADD COLUMN numero_pedido TEXT;",
    "ALTER TABLE pedidos ADD COLUMN status TEXT;",
    "ALTER TABLE pedidos ADD COLUMN data_json TEXT DEFAULT '{}';",
    "ALTER TABLE pedidos ADD COLUMN created_at TEXT;",
    "ALTER TABLE pedidos ADD COLUMN updated_at TEXT;",

    // Tabela Nova: app_meta (Cria se não existir)
    "CREATE TABLE IF NOT EXISTS app_meta (meta_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);"
];

let inseridas = 0;
console.log("Iniciando a reconstrução do banco de dados...\n");

alteracoes.forEach(query => {
    try {
        db.exec(query);
        inseridas++;
        console.log(`✅ Sucesso: ${query}`);
    } catch (err) {
        // Ignora silenciosamente as colunas que a gente já criou hoje cedo ou que já existiam
    }
});

// Criando os Índices de pesquisa rápida que a IA também pediu
db.exec("CREATE INDEX IF NOT EXISTS idx_os_history_updated ON os_history(updated_at DESC);");
db.exec("CREATE INDEX IF NOT EXISTS idx_os_history_status ON os_history(status);");
db.exec("CREATE INDEX IF NOT EXISTS idx_producao_updated ON producao(updated_at DESC);");
db.exec("CREATE INDEX IF NOT EXISTS idx_producao_status ON producao(status);");
db.exec("CREATE INDEX IF NOT EXISTS idx_pedidos_numero ON pedidos(numero_pedido);");

console.log(`\n🚀 FIM DA LINHA! ${inseridas} colunas preparadas. O banco está idêntico ao novo sistema!`);