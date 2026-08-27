# Skill local: acessos do servidor Flexo

Quando a pergunta for sobre "quem acessou", "quais computadores acessaram" ou "o que aconteceu no servidor da porta 3000", usar este roteiro:

1. Confirmar processo ouvindo a porta `3000`.
2. Conferir se o app em execucao e o `flexo` via `PM2`.
3. Ler os ultimos registros em `C:\Flexo-Sistema\logs\access-log.jsonl`.
4. Se precisar de filtro ou historico mais limpo, consultar a tabela `access_logs` no `database.db`.
5. Cruza com `C:\Users\User\.pm2\logs\flexo-out.log` e `flexo-error.log` para reinicios, falhas e contexto.
6. Se a pergunta for rapida, usar `node C:\Flexo-Sistema\consultar_acessos.cjs 7 200`.

## Fontes confiaveis do projeto

- App principal: `C:\Flexo-Sistema\server.cjs`
- Banco: `C:\Flexo-Sistema\database.db`
- Log persistente de acesso: `C:\Flexo-Sistema\logs\access-log.jsonl`
- PM2 dump: `C:\Users\User\.pm2\dump.pm2`

## Observacoes importantes

- O log persistente passou a existir em `2026-04-24`.
- Registros antigos anteriores a essa data nao terao IP salvo, salvo se existirem em roteador, firewall, proxy ou outro sistema externo.
- O login registra `login_success` e `login_failure` com `ip`, `operador`, rota e `user-agent`.
- Todas as requisicoes tambem geram evento `request`, entao o arquivo pode crescer com o tempo.
