const STORAGE_KEY = "myfinance.transactions.v1";

const state = {
  transactions: loadTransactions(),
  charts: {
    balance: null,
    categories: null,
  },
};

const refs = {
  form: document.getElementById("transaction-form"),
  date: document.getElementById("date"),
  type: document.getElementById("type"),
  amount: document.getElementById("amount"),
  category: document.getElementById("category"),
  note: document.getElementById("note"),
  categoriesList: document.getElementById("categories-list"),
  table: document.getElementById("transactions-table"),
  incomeTotal: document.getElementById("income-total"),
  expenseTotal: document.getElementById("expense-total"),
  balanceTotal: document.getElementById("balance-total"),
  forecastExpense: document.getElementById("forecast-expense"),
  csvFile: document.getElementById("csv-file"),
  importBtn: document.getElementById("import-btn"),
  sankeySvg: document.getElementById("sankey-chart"),
};

init();

function init() {
  refs.date.value = toISODate(new Date());
  refs.form.addEventListener("submit", onAddTransaction);
  refs.importBtn.addEventListener("click", onImportCsv);
  renderAll();
}

function onAddTransaction(event) {
  event.preventDefault();

  const transaction = {
    id: crypto.randomUUID(),
    date: refs.date.value,
    type: refs.type.value,
    amount: Number(refs.amount.value),
    category: normalizeCategory(refs.category.value),
    note: refs.note.value.trim(),
  };

  if (!transaction.date || !transaction.category || transaction.amount <= 0) {
    return;
  }

  state.transactions.push(transaction);
  saveTransactions(state.transactions);
  refs.form.reset();
  refs.date.value = toISODate(new Date());
  renderAll();
}

async function onImportCsv() {
  const file = refs.csvFile.files?.[0];
  if (!file) {
    return;
  }

  const text = await file.text();
  const imported = parseCsv(text);
  if (!imported.length) {
    return;
  }

  state.transactions.push(...imported);
  saveTransactions(state.transactions);
  refs.csvFile.value = "";
  renderAll();
}

function parseCsv(rawCsv) {
  const rows = rawCsv
    .trim()
    .split(/\r?\n/)
    .map((line) => splitCsvLine(line));

  if (rows.length < 2) {
    return [];
  }

  const header = rows[0].map((h) => h.toLowerCase().trim());
  const getIndex = (names) => names.map((name) => header.indexOf(name)).find((i) => i >= 0) ?? -1;

  const idxDate = getIndex(["date", "дата", "transaction_date"]);
  const idxAmount = getIndex(["amount", "сумма", "value"]);
  const idxType = getIndex(["type", "тип"]);
  const idxCategory = getIndex(["category", "категория", "mcc_group"]);
  const idxNote = getIndex(["note", "comment", "описание"]);
  const idxIncome = getIndex(["income", "доход"]);
  const idxExpense = getIndex(["expense", "расход"]);

  return rows.slice(1).flatMap((row) => {
    const date = normalizeDate(row[idxDate] ?? "");
    const category = normalizeCategory(row[idxCategory] ?? "Прочее");
    const note = (row[idxNote] ?? "").trim();

    let type = "expense";
    let amount = Number.parseFloat((row[idxAmount] ?? "0").replace(",", "."));

    if (idxType >= 0) {
      const typeRaw = (row[idxType] ?? "").toLowerCase();
      if (typeRaw.includes("income") || typeRaw.includes("доход")) {
        type = "income";
      }
      if (typeRaw.includes("expense") || typeRaw.includes("расход")) {
        type = "expense";
      }
    }

    if (idxIncome >= 0 && row[idxIncome]) {
      type = "income";
      amount = Number.parseFloat((row[idxIncome] ?? "0").replace(",", "."));
    }
    if (idxExpense >= 0 && row[idxExpense]) {
      type = "expense";
      amount = Number.parseFloat((row[idxExpense] ?? "0").replace(",", "."));
    }

    if (!date || !Number.isFinite(amount) || amount <= 0) {
      return [];
    }

    return [
      {
        id: crypto.randomUUID(),
        date,
        type,
        amount,
        category,
        note,
      },
    ];
  });
}

function splitCsvLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      const next = line[i + 1];
      if (inQuotes && next === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }

  result.push(current.trim());
  return result;
}

function renderAll() {
  const sorted = [...state.transactions].sort((a, b) => a.date.localeCompare(b.date));
  renderTable(sorted);
  renderCategoryHints(sorted);
  renderTotals(sorted);
  renderForecast(sorted);
  renderBalanceChart(sorted);
  renderCategoriesChart(sorted);
  renderSankey(sorted);
}

function renderTable(transactions) {
  refs.table.innerHTML = transactions
    .slice()
    .reverse()
    .map((t) => {
      const typeLabel = t.type === "income" ? "Доход" : "Расход";
      return `
        <tr>
          <td>${escapeHtml(t.date)}</td>
          <td class="type-${escapeHtml(t.type)}">${typeLabel}</td>
          <td>${formatCurrency(t.amount)}</td>
          <td>${escapeHtml(t.category)}</td>
          <td>${escapeHtml(t.note || "")}</td>
        </tr>
      `;
    })
    .join("");
}

function renderCategoryHints(transactions) {
  const unique = [...new Set(transactions.map((t) => t.category))].sort((a, b) => a.localeCompare(b, "ru"));
  refs.categoriesList.innerHTML = unique.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");
}

function renderTotals(transactions) {
  const income = transactions.filter((t) => t.type === "income").reduce((sum, t) => sum + t.amount, 0);
  const expense = transactions.filter((t) => t.type === "expense").reduce((sum, t) => sum + t.amount, 0);
  const balance = income - expense;

  refs.incomeTotal.textContent = formatCurrency(income);
  refs.expenseTotal.textContent = formatCurrency(expense);
  refs.balanceTotal.textContent = formatCurrency(balance);
}

function renderForecast(transactions) {
  const monthlyExpenses = new Map();
  for (const t of transactions) {
    if (t.type !== "expense") continue;
    const month = t.date.slice(0, 7);
    monthlyExpenses.set(month, (monthlyExpenses.get(month) ?? 0) + t.amount);
  }

  const months = [...monthlyExpenses.keys()].sort();
  const values = months.map((m) => monthlyExpenses.get(m));
  const windowSize = 3;
  const lastValues = values.slice(-windowSize);
  const forecast = lastValues.length ? lastValues.reduce((sum, n) => sum + n, 0) / lastValues.length : 0;
  refs.forecastExpense.textContent = formatCurrency(forecast);
}

function renderBalanceChart(transactions) {
  const labels = [];
  const data = [];
  let balance = 0;

  for (const t of transactions) {
    balance += t.type === "income" ? t.amount : -t.amount;
    labels.push(t.date);
    data.push(round2(balance));
  }

  const cfg = {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Баланс",
          data,
          borderColor: "#3461ff",
          pointRadius: 2,
          fill: false,
          tension: 0.2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
      },
    },
  };

  if (state.charts.balance) {
    state.charts.balance.destroy();
  }
  state.charts.balance = new Chart(document.getElementById("balance-chart"), cfg);
}

function renderCategoriesChart(transactions) {
  const expenses = transactions.filter((t) => t.type === "expense");
  const byCategory = new Map();
  for (const t of expenses) {
    const top = t.category.split("/")[0]?.trim() || "Прочее";
    byCategory.set(top, (byCategory.get(top) ?? 0) + t.amount);
  }

  const entries = [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const labels = entries.map((e) => e[0]);
  const data = entries.map((e) => round2(e[1]));

  const cfg = {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Расходы",
          data,
          backgroundColor: "#7394ff",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
      },
    },
  };

  if (state.charts.categories) {
    state.charts.categories.destroy();
  }
  state.charts.categories = new Chart(document.getElementById("categories-chart"), cfg);
}

function renderSankey(transactions) {
  const svg = d3.select(refs.sankeySvg);
  svg.selectAll("*").remove();

  const width = 980;
  const height = 420;
  const middleNode = "Баланс";

  const incomeByTop = new Map();
  const expenseByTop = new Map();

  for (const t of transactions) {
    const top = t.category.split("/")[0]?.trim() || "Прочее";
    if (t.type === "income") {
      incomeByTop.set(top, (incomeByTop.get(top) ?? 0) + t.amount);
    } else {
      expenseByTop.set(top, (expenseByTop.get(top) ?? 0) + t.amount);
    }
  }

  const nodeNames = new Set([middleNode]);
  const links = [];

  for (const [category, value] of incomeByTop.entries()) {
    const source = `Доход: ${category}`;
    nodeNames.add(source);
    links.push({ source, target: middleNode, value });
  }
  for (const [category, value] of expenseByTop.entries()) {
    const target = `Расход: ${category}`;
    nodeNames.add(target);
    links.push({ source: middleNode, target, value });
  }

  const nodes = [...nodeNames].map((name) => ({ name }));
  if (!links.length) {
    return;
  }

  const sankey = d3
    .sankey()
    .nodeId((d) => d.name)
    .nodeWidth(16)
    .nodePadding(14)
    .extent([
      [8, 8],
      [width - 8, height - 8],
    ]);

  const graph = sankey({
    nodes: nodes.map((n) => ({ ...n })),
    links: links.map((l) => ({ ...l })),
  });

  svg
    .append("g")
    .attr("fill", "none")
    .selectAll("path")
    .data(graph.links)
    .join("path")
    .attr("d", d3.sankeyLinkHorizontal())
    .attr("stroke", (d) => (d.source.name.startsWith("Доход") ? "#1f9d7a" : "#de5c5c"))
    .attr("stroke-opacity", 0.4)
    .attr("stroke-width", (d) => Math.max(1, d.width))
    .append("title")
    .text((d) => `${d.source.name} -> ${d.target.name}: ${formatCurrency(d.value)}`);

  const node = svg.append("g").selectAll("g").data(graph.nodes).join("g");

  node
    .append("rect")
    .attr("x", (d) => d.x0)
    .attr("y", (d) => d.y0)
    .attr("height", (d) => d.y1 - d.y0)
    .attr("width", (d) => d.x1 - d.x0)
    .attr("fill", (d) => {
      if (d.name === middleNode) return "#3461ff";
      return d.name.startsWith("Доход") ? "#1f9d7a" : "#de5c5c";
    })
    .append("title")
    .text((d) => `${d.name}`);

  node
    .append("text")
    .attr("x", (d) => (d.x0 < width / 2 ? d.x1 + 6 : d.x0 - 6))
    .attr("y", (d) => (d.y0 + d.y1) / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", (d) => (d.x0 < width / 2 ? "start" : "end"))
    .style("font-size", "12px")
    .text((d) => d.name);
}

function loadTransactions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTransactions(transactions) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
}

function normalizeCategory(raw) {
  return raw
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("/");
}

function normalizeDate(raw) {
  const value = raw.trim();
  if (!value) return "";
  const asDate = new Date(value);
  if (!Number.isNaN(asDate.getTime())) {
    return toISODate(asDate);
  }
  const ruMatch = value.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!ruMatch) return "";
  const [, dd, mm, yyyy] = ruMatch;
  return `${yyyy}-${mm}-${dd}`;
}

function toISODate(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function formatCurrency(value) {
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 2 }).format(
    round2(value),
  );
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
