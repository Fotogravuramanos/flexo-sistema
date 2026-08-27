# Sessao e O.S. Guard

Memoria operacional das mudancas feitas em 2026-04-24 para evitar duplicidade de O.S. e bloquear o sistema quando o servidor principal ficar indisponivel.

## Objetivo

- Se o PC/servidor cair ou reiniciar, as outras maquinas devem parar de operar imediatamente.
- As maquinas nao devem continuar em modo offline criando risco de O.S. duplicada.
- Quando o servidor voltar, os operadores devem conseguir continuar sem precisar fazer login novamente.
- A unicidade da O.S. deve ser garantida no backend e no banco.

## Backend

- Arquivo principal: `C:\Flexo-Sistema\server.cjs`
- `BOOT_ID` ativo para identificar reinicio do servidor.
- Indice unico garantido em `os_history(os_base, os_seq)`.
- Endpoints de gravacao rejeitam conflito com `HTTP 409`.
- Saneamento de duplicados antigos remove:
  - `os_history` duplicada antiga
  - `os_events` vinculados ao `os_id` removido
  - `producao` vinculada ao `id` removido
  - `producao` antiga com mesmo `os_final` e `id` diferente

## Frontend

- Bundle alterado diretamente em `C:\Flexo-Sistema\public\assets\index-C3A8WvqB.js`
- Mudanca de `bootId` nao desloga mais o operador automaticamente.
- Queda do servidor coloca o sistema em tela bloqueada de indisponibilidade.
- A tela bloqueada impede uso enquanto o servidor estiver offline.
- Polling e SSE continuam tentando reconectar.
- Quando o servidor volta, a maquina libera novamente sem exigir novo login.

## Comportamento esperado

- Servidor caiu: clientes ficam bloqueados.
- Servidor voltou: clientes reconectam e seguem com o usuario lembrado.
- Duas maquinas tentando a mesma O.S.: uma grava, a outra recebe `409`.

## Pontos de atencao

- O frontend disponivel neste repo esta em arquivo gerado/bundle.
- Se o Lovable publicar nova build, `public\assets\index-C3A8WvqB.js` pode ser sobrescrito.
- Depois de qualquer rebuild do frontend, revisar novamente a logica de sessao, bloqueio offline e reconexao.
