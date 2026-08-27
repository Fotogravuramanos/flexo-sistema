# Memoria ChatGPT Flexo

Este diretório guarda contexto operacional do projeto para consultas futuras sem repetir a investigação do zero.

## Estado registrado em 2026-04-24

- O servidor principal roda em `C:\Flexo-Sistema\server.cjs`.
- O processo fica exposto na porta `3000`.
- O projeto costuma ser iniciado via `PM2` com o nome `flexo`.
- Os logs do PM2 ficam em `C:\Users\User\.pm2\logs\flexo-out.log` e `C:\Users\User\.pm2\logs\flexo-error.log`.
- Antes desta data, o sistema não persistia IP/maquina cliente em logs de acesso.
- A partir desta data, o servidor passa a gravar acessos em:
  - `C:\Flexo-Sistema\logs\access-log.jsonl`
  - tabela SQLite `access_logs` dentro de `C:\Flexo-Sistema\database.db`
- Script rapido de consulta:
  - `node C:\Flexo-Sistema\consultar_acessos.cjs 7 200`

## O que guardar aqui

- Diagnosticos operacionais
- Decisoes de infraestrutura
- Procedimentos de consulta recorrentes
- Observacoes sobre logs, banco e processos
- Memorias de correcoes importantes do comportamento de sessao e integridade de O.S.

## Arquivos salvos

- `acessos-servidor.md`: historico e procedimento para consulta de acessos ao servidor Flexo
- `sessao-os-guard.md`: comportamento de bloqueio quando o servidor cai, reconexao sem relogin e protecao contra O.S. duplicada

## Como consultar rapidamente

- Ver ultimos acessos no arquivo JSONL
- Consultar a tabela `access_logs` no `database.db`
- Rodar `consultar_acessos.cjs` para listar acessos recentes por periodo
- Cruzar com `PM2` se precisar de contexto de reinicio/erro
