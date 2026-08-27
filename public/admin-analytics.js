(() => {
  "use strict";

  const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const text = (value) => String(value ?? "").trim();
  const esc = (value) => text(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

  function dateValue(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function isoDate(date) {
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  }

  function dateLabel(value) {
    const date = dateValue(value);
    return date ? date.toLocaleDateString("pt-BR") : "Sem data";
  }

  function numericValue(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const raw = text(value).replace(/R\$\s*/g, "").replace(/\./g, "").replace(",", ".");
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function currentMonth() {
    const now = new Date();
    return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 0) };
  }

  function previousMonth() {
    const now = new Date();
    return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 0) };
  }

  function injectStyles() {
    if (document.getElementById("flexo-analytics-style")) return;
    const style = document.createElement("style");
    style.id = "flexo-analytics-style";
    style.textContent = `
      #flexo-analytics-button{position:fixed;right:24px;bottom:24px;z-index:9998;border:0;border-radius:14px;padding:13px 17px;background:#2563eb;color:#fff;font:700 14px system-ui;box-shadow:0 10px 30px #0f172a88;cursor:pointer}
      #flexo-analytics-modal{position:fixed;inset:0;z-index:9999;background:#020617b8;display:flex;align-items:center;justify-content:center;padding:18px;font-family:system-ui}
      #flexo-analytics-modal *{box-sizing:border-box} #flexo-analytics-card{width:min(1180px,100%);max-height:92vh;overflow:auto;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:18px;padding:22px;box-shadow:0 24px 80px #000}
      .fa-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.fa-head h2{margin:0;color:#fff;font-size:21px}.fa-head p{margin:5px 0 0;color:#94a3b8;font-size:13px}.fa-close{border:0;background:#334155;color:#fff;border-radius:8px;padding:8px 11px;font-weight:700;cursor:pointer}
      .fa-filters{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0 14px;align-items:end}.fa-field{display:flex;flex-direction:column;gap:5px;font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase}.fa-field select,.fa-field input{min-width:150px;border:1px solid #475569;background:#1e293b;color:#f8fafc;border-radius:8px;padding:9px;font:600 13px system-ui}.fa-quick{border:1px solid #475569;background:#1e293b;color:#cbd5e1;border-radius:8px;padding:9px 11px;font:700 12px system-ui;cursor:pointer}.fa-quick:hover{background:#2563eb;color:#fff}
      .fa-cards{display:grid;grid-template-columns:repeat(4,minmax(140px,1fr));gap:10px;margin:15px 0}.fa-metric{background:#172554;border:1px solid #1d4ed8;border-radius:12px;padding:14px}.fa-metric span{display:block;color:#93c5fd;text-transform:uppercase;font-size:10px;font-weight:800}.fa-metric strong{display:block;color:#fff;font-size:20px;margin-top:5px}.fa-table-wrap{overflow:auto;border:1px solid #334155;border-radius:12px}.fa-table{width:100%;border-collapse:collapse;font-size:13px}.fa-table th{background:#1e293b;color:#94a3b8;text-align:left;padding:10px;text-transform:uppercase;font-size:10px}.fa-table td{padding:10px;border-top:1px solid #334155}.fa-right{text-align:right!important}.fa-muted{color:#94a3b8}.fa-status{font-size:10px;font-weight:800;padding:3px 7px;border-radius:999px;background:#334155;color:#e2e8f0;white-space:nowrap}@media(max-width:700px){.fa-cards{grid-template-columns:repeat(2,1fr)}#flexo-analytics-button{right:12px;bottom:12px}.fa-field{width:100%}.fa-field select,.fa-field input{width:100%}}
    `;
    document.head.appendChild(style);
  }

  async function openPanel() {
    const modal = document.createElement("div");
    modal.id = "flexo-analytics-modal";
    modal.innerHTML = `<section id="flexo-analytics-card"><div class="fa-head"><div><h2>Análise geral de pedidos</h2><p>Visualização de todos os pedidos — faturados, pendentes, parciais e pagos. Nenhum dado é alterado.</p></div><button class="fa-close" type="button">Fechar</button></div><div id="fa-content" class="fa-muted" style="padding:32px 0">Carregando pedidos...</div></section>`;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector(".fa-close").onclick = close;
    modal.addEventListener("click", (event) => { if (event.target === modal) close(); });

    try {
      const [pedidosResponse, producaoResponse] = await Promise.all([
        fetch("/api/pedidos", { cache: "no-store" }),
        fetch("/api/producao", { cache: "no-store" })
      ]);
      const [pedidosPayload, producaoPayload] = await Promise.all([pedidosResponse.json(), producaoResponse.json()]);
      if (!pedidosResponse.ok || !pedidosPayload.success) throw new Error(pedidosPayload.error || "Não foi possível carregar os pedidos.");
      if (!producaoResponse.ok || !producaoPayload.success) throw new Error(producaoPayload.error || "Não foi possível carregar as OS.");
      render(modal.querySelector("#fa-content"), Array.isArray(pedidosPayload.data) ? pedidosPayload.data : [], Array.isArray(producaoPayload.data) ? producaoPayload.data : []);
    } catch (error) {
      modal.querySelector("#fa-content").textContent = `Erro ao carregar: ${error.message}`;
    }
  }

  function render(host, pedidos, producao) {
    host.innerHTML = `<div class="fa-filters"><label class="fa-field">De<input id="fa-from" type="date"></label><label class="fa-field">Até<input id="fa-to" type="date"></label><label class="fa-field">Cliente<select id="fa-client"><option value="">Todos os clientes</option></select></label><label class="fa-field">Operador<select id="fa-operator"><option value="">Todos os operadores</option></select></label><label class="fa-field">Classificar por<select id="fa-group"><option value="cliente">Cliente</option><option value="operador">Operador</option></select></label><button class="fa-quick" data-range="current">Este mês</button><button class="fa-quick" data-range="previous">Mês passado</button><button class="fa-quick" data-range="all">Todo período</button></div><div id="fa-results"></div>`;
    const from = host.querySelector("#fa-from"), to = host.querySelector("#fa-to"), client = host.querySelector("#fa-client"), operator = host.querySelector("#fa-operator"), group = host.querySelector("#fa-group"), results = host.querySelector("#fa-results");
    const osClient = (os) => text(os?.savedState?.billingClient) || text(os?.savedState?.sharedClient) || text(os?.sharedClient) || "Sem cliente";
    const osValue = (os) => numericValue(os?.savedState?.formData?.valorTotalRaw ?? os?.savedState?.formData?.calcSnapshot?.valorTotal ?? os?.savedState?.formData?.valorTotal);
    const clients = [...new Set([...pedidos.map((p) => text(p.clienteFaturamentoNome) || "Sem cliente"), ...producao.map(osClient)])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const operators = [...new Set([...pedidos.map((p) => text(p.criadoPor) || "Sem operador"), ...producao.map((os) => text(os.operator) || "Sem operador")])].sort((a, b) => a.localeCompare(b, "pt-BR"));
    client.insertAdjacentHTML("beforeend", clients.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join(""));
    operator.insertAdjacentHTML("beforeend", operators.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join(""));

    const update = () => {
      const start = from.value ? new Date(`${from.value}T00:00:00`) : null;
      const end = to.value ? new Date(`${to.value}T23:59:59.999`) : null;
      const filtered = pedidos.filter((pedido) => {
        const created = dateValue(pedido.criadoEm);
        const clientName = text(pedido.clienteFaturamentoNome) || "Sem cliente";
        const operatorName = text(pedido.criadoPor) || "Sem operador";
        return (!start || (created && created >= start)) && (!end || (created && created <= end)) && (!client.value || clientName === client.value) && (!operator.value || operatorName === operator.value);
      });
      const total = filtered.reduce((sum, p) => sum + Number(p.valorFinal || 0), 0);
      const paid = filtered.reduce((sum, p) => sum + Number(p.valorPago || 0), 0);
      const filteredOS = producao.filter((os) => {
        const created = dateValue(os.startTime || os.lastUpdate);
        const clientName = osClient(os);
        const operatorName = text(os.operator) || "Sem operador";
        return (!start || (created && created >= start)) && (!end || (created && created <= end)) && (!client.value || clientName === client.value) && (!operator.value || operatorName === operator.value);
      });
      const treatmentCount = filteredOS.filter((os) => text(os.status) === "TRATAMENTO").length;
      const totalOS = filteredOS.reduce((sum, os) => sum + osValue(os), 0);
      const groups = new Map();
      filtered.forEach((p) => {
        const name = group.value === "cliente" ? (text(p.clienteFaturamentoNome) || "Sem cliente") : (text(p.criadoPor) || "Sem operador");
        const item = groups.get(name) || { name, count: 0, total: 0, paid: 0 };
        item.count += 1; item.total += Number(p.valorFinal || 0); item.paid += Number(p.valorPago || 0); groups.set(name, item);
      });
      const rows = [...groups.values()].sort((a, b) => b.total - a.total);
      results.innerHTML = `<div class="fa-cards"><div class="fa-metric"><span>Pedidos</span><strong>${filtered.length}</strong></div><div class="fa-metric"><span>Valor dos pedidos</span><strong>${money.format(total)}</strong></div><div class="fa-metric"><span>Recebido</span><strong>${money.format(paid)}</strong></div><div class="fa-metric"><span>Em aberto</span><strong>${money.format(Math.max(0, total - paid))}</strong></div><div class="fa-metric"><span>Todas as OS</span><strong>${filteredOS.length}</strong></div><div class="fa-metric"><span>Valor das OS</span><strong>${money.format(totalOS)}</strong></div><div class="fa-metric"><span>OS em tratamento</span><strong>${treatmentCount}</strong></div></div><div class="fa-table-wrap"><table class="fa-table"><thead><tr><th>${group.value === "cliente" ? "Cliente" : "Operador"}</th><th class="fa-right">Pedidos</th><th class="fa-right">Valor</th><th class="fa-right">Recebido</th><th class="fa-right">Em aberto</th></tr></thead><tbody>${rows.length ? rows.map((row) => `<tr><td><strong>${esc(row.name)}</strong></td><td class="fa-right">${row.count}</td><td class="fa-right">${money.format(row.total)}</td><td class="fa-right">${money.format(row.paid)}</td><td class="fa-right">${money.format(Math.max(0, row.total - row.paid))}</td></tr>`).join("") : `<tr><td colspan="5" class="fa-muted">Nenhum pedido neste filtro.</td></tr>`}</tbody></table></div><h3 style="margin:20px 0 8px;color:#fff;font-size:15px">Todas as OS</h3><div class="fa-table-wrap"><table class="fa-table"><thead><tr><th>OS</th><th>Entrada</th><th>Cliente</th><th>Operador</th><th>Descrição</th><th>Status</th><th class="fa-right">Valor</th></tr></thead><tbody>${filteredOS.slice().sort((a,b) => (dateValue(b.startTime || b.lastUpdate)?.getTime() || 0) - (dateValue(a.startTime || a.lastUpdate)?.getTime() || 0)).map((os) => `<tr><td><strong>${esc(os.osFinal || os.id)}</strong></td><td>${dateLabel(os.startTime || os.lastUpdate)}</td><td>${esc(osClient(os))}</td><td>${esc(os.operator || "Sem operador")}</td><td>${esc(os.nomeBase || os.nomeFinal || "-")}</td><td><span class="fa-status">${esc(os.status || "SEM STATUS")}</span></td><td class="fa-right">${money.format(osValue(os))}</td></tr>`).join("") || `<tr><td colspan="7" class="fa-muted">Nenhuma OS neste filtro.</td></tr>`}</tbody></table></div>`;
    };
    [from, to, client, operator, group].forEach((element) => element.addEventListener("change", update));
    host.querySelectorAll("[data-range]").forEach((button) => button.addEventListener("click", () => {
      if (button.dataset.range === "all") { from.value = ""; to.value = ""; }
      else { const range = button.dataset.range === "previous" ? previousMonth() : currentMonth(); from.value = isoDate(range.from); to.value = isoDate(range.to); }
      update();
    }));
    update();
  }

  function installWhenAdminIsLoggedIn() {
    if (document.getElementById("flexo-analytics-button")) return;
    const pageText = document.body.innerText || "";
    if (!pageText.includes("Configurações") || pageText.includes("Acesso ao Sistema")) return;
    injectStyles();
    const button = document.createElement("button");
    button.id = "flexo-analytics-button";
    button.type = "button";
    button.textContent = "▦ Análise geral";
    button.onclick = openPanel;
    document.body.appendChild(button);
  }

  new MutationObserver(installWhenAdminIsLoggedIn).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("load", installWhenAdminIsLoggedIn);
})();
