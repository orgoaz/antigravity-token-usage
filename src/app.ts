import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

interface ModelStats {
  model: string;
  calls: number;
  conversations: number;
  inputTokens: number;
  cacheReadTokens: number;
  totalInputTokens: number;
  cacheHitPct: number;
  outputTokens: number;
  totalTokens: number;
  sharePct: number;
}

interface DayEntry {
  date: string;
  model: string;
  calls: number;
  conversations: number;
  inputTokens: number;
  cacheReadTokens: number;
  totalInputTokens: number;
  cacheHitPct: number;
  outputTokens: number;
  totalTokens: number;
}

interface ConvEntry {
  conversationId: string;
  title: string;
  parentConversationId: string;
  parentTitle: string;
  agentName: string;
  model: string;
  calls: number;
  inputTokens: number;
  cacheReadTokens: number;
  totalInputTokens: number;
  cacheHitPct: number;
  outputTokens: number;
  totalTokens: number;
  lastActivity: string;
}

interface UsagePayload {
  generatedAt: string;
  filters: {
    range: "all" | "today" | "7d" | "30d";
    since: string | null;
    until: string | null;
    excludeSubagents: boolean;
  };
  transcriptsScanned: number;
  parseErrors: number;
  total: Omit<ModelStats, "model" | "sharePct">;
  byModel: ModelStats[];
  byDay: DayEntry[];
  byConversation: ConvEntry[];
}

type RangeKey = "all" | "today" | "7d" | "30d";
type TabKey = "models" | "conversations" | "daily";
type SortCol =
  | "model"
  | "calls"
  | "inputTokens"
  | "cacheReadTokens"
  | "cacheHitPct"
  | "outputTokens"
  | "totalTokens";

const state: {
  data: UsagePayload | null;
  loading: boolean;
  error: string | null;
  range: RangeKey;
  excludeSubagents: boolean;
  activeTab: TabKey;
  selectedModel: string | null;
  sortCol: SortCol;
  sortDir: "asc" | "desc";
  connected: boolean;
} = {
  data: null,
  loading: true,
  error: null,
  range: "all",
  excludeSubagents: false,
  activeTab: "models",
  selectedModel: null,
  sortCol: "totalTokens",
  sortDir: "desc",
  connected: false,
};

const app = new App({ name: "Token Usage", version: "1.0.0" }, {});

function esc(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return n.toLocaleString();
}

function fmtExact(n: number): string {
  return Math.round(n).toLocaleString();
}

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function convDisplayTitle(c: ConvEntry): string {
  if (c.title) return c.title;
  if (c.parentConversationId) {
    const base = c.parentTitle || c.parentConversationId.slice(0, 8);
    return base;
  }
  return c.conversationId.slice(0, 8);
}

function applyPayload(sc: unknown): boolean {
  if (!sc || typeof sc !== "object") return false;
  const payload = sc as Partial<UsagePayload>;
  if (!payload.total || !Array.isArray(payload.byModel)) return false;
  state.data = payload as UsagePayload;
  if (payload.filters) {
    state.range = payload.filters.range ?? state.range;
    state.excludeSubagents = Boolean(payload.filters.excludeSubagents);
  }
  if (
    state.selectedModel &&
    !state.data.byModel.some((m) => m.model === state.selectedModel)
  ) {
    state.selectedModel = null;
  }
  state.loading = false;
  state.error = null;
  render();
  return true;
}

async function fetchUsage(range: RangeKey, excludeSubagents: boolean) {
  if (!state.connected) return;
  state.loading = true;
  state.error = null;
  state.range = range;
  state.excludeSubagents = excludeSubagents;
  render();
  try {
    const result = await app.callServerTool({
      name: "get_token_usage",
      arguments: { range, excludeSubagents },
    });
    if (result.isError) {
      const text =
        result.content
          ?.filter((c): c is { type: "text"; text: string } => c.type === "text")
          .map((c) => c.text)
          .join("\n") || "Failed to load token usage.";
      state.error = text;
      state.loading = false;
      render();
      return;
    }
    if (!applyPayload(result.structuredContent)) {
      state.error = "Received unexpected response format from server.";
      state.loading = false;
      render();
    }
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
    state.loading = false;
    render();
  }
}

function render(): void {
  const root = document.getElementById("root");
  if (!root) return;

  const d = state.data;
  const ranges: Array<{ key: RangeKey; label: string }> = [
    { key: "all", label: "All Time" },
    { key: "today", label: "Today" },
    { key: "7d", label: "7d" },
    { key: "30d", label: "30d" },
  ];

  const subtitle = d
    ? `${d.transcriptsScanned} transcript${d.transcriptsScanned === 1 ? "" : "s"} · updated ${fmtTime(d.generatedAt)}`
    : state.loading
      ? "Loading local transcripts…"
      : "No data loaded";

  const headerHtml = `
    <header class="header">
      <div class="header-top">
        <div class="title-group">
          <div class="title-row">
            <h1>Token Usage</h1>
            ${state.loading ? `<span class="badge badge-muted">Syncing…</span>` : ""}
          </div>
          <p class="subtitle">${esc(subtitle)}</p>
        </div>
        <button class="icon-btn" id="btn-refresh" title="Refresh token usage" ${state.loading ? "disabled" : ""}>
          <svg class="icon ${state.loading ? "spin" : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
            <polyline points="21 3 21 9 15 9"/>
          </svg>
          <span>Refresh</span>
        </button>
      </div>
      <div class="controls-row">
        <div class="segmented" role="group" aria-label="Time range">
          ${ranges
            .map(
              (r) => `
            <button class="seg-btn ${state.range === r.key ? "active" : ""}" data-range="${r.key}" ${state.loading ? "disabled" : ""}>
              ${r.label}
            </button>`
            )
            .join("")}
        </div>
        <label class="toggle-chip ${!state.excludeSubagents ? "active" : ""}" title="Include child/subagent conversations">
          <input type="checkbox" id="chk-subagents" ${!state.excludeSubagents ? "checked" : ""} ${state.loading ? "disabled" : ""} />
          <span>Subagents</span>
        </label>
      </div>
    </header>
  `;

  if (state.error) {
    root.innerHTML = `
      <div class="shell">
        ${headerHtml}
        <div class="alert-error">
          <strong>Could not load token usage</strong>
          <p>${esc(state.error)}</p>
        </div>
      </div>
    `;
    bindEvents();
    return;
  }

  if (!d) {
    root.innerHTML = `
      <div class="shell">
        ${headerHtml}
        <div class="skeleton-grid">
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
        </div>
        <div class="skeleton-panel"></div>
      </div>
    `;
    bindEvents();
    return;
  }

  if (d.byModel.length === 0) {
    root.innerHTML = `
      <div class="shell">
        ${headerHtml}
        <div class="empty-state">
          <div class="empty-title">No token usage found</div>
          <p class="empty-sub">No model responses match the selected time range or filters.</p>
        </div>
      </div>
    `;
    bindEvents();
    return;
  }

  const tot = d.total;
  const maxModelTokens = Math.max(...d.byModel.map((m) => m.totalTokens), 1);

  const kpiHtml = `
    <section class="kpi-grid">
      <div class="kpi-card" title="${fmtExact(tot.totalTokens)} total tokens">
        <div class="kpi-label">Total Tokens</div>
        <div class="kpi-value">${fmtCompact(tot.totalTokens)}</div>
        <div class="kpi-sub">${fmtExact(tot.totalTokens)}</div>
      </div>
      <div class="kpi-card" title="${fmtExact(tot.cacheReadTokens)} cached / ${fmtExact(tot.totalInputTokens)} total input">
        <div class="kpi-label">Cache Hit Rate</div>
        <div class="kpi-value accent-cache">${tot.cacheHitPct.toFixed(1)}%</div>
        <div class="kpi-sub">${fmtCompact(tot.cacheReadTokens)} cached</div>
      </div>
      <div class="kpi-card" title="${fmtExact(tot.calls)} model turns across ${tot.conversations} conversations">
        <div class="kpi-label">Model Calls</div>
        <div class="kpi-value">${fmtExact(tot.calls)}</div>
        <div class="kpi-sub">${tot.conversations} conversation${tot.conversations === 1 ? "" : "s"}</div>
      </div>
      <div class="kpi-card" title="${fmtExact(tot.outputTokens)} output · ${fmtExact(tot.inputTokens)} uncached input">
        <div class="kpi-label">Output Tokens</div>
        <div class="kpi-value accent-out">${fmtCompact(tot.outputTokens)}</div>
        <div class="kpi-sub">${fmtCompact(tot.inputTokens)} uncached in</div>
      </div>
    </section>
  `;

  const barsHtml = `
    <section class="card">
      <div class="card-header">
        <div>
          <h2>Usage by Model</h2>
          <p class="card-hint">Click a model to filter breakdowns</p>
        </div>
        <div class="legend">
          <span class="legend-item"><i class="dot dot-cache"></i>Cache Read</span>
          <span class="legend-item"><i class="dot dot-in"></i>Uncached In</span>
          <span class="legend-item"><i class="dot dot-out"></i>Output</span>
        </div>
      </div>
      <div class="model-bars">
        ${d.byModel
          .map((m) => {
            const barWidthPct = Math.max((m.totalTokens / maxModelTokens) * 100, 2);
            const cachePct = m.totalTokens > 0 ? (m.cacheReadTokens / m.totalTokens) * 100 : 0;
            const inPct = m.totalTokens > 0 ? (m.inputTokens / m.totalTokens) * 100 : 0;
            const outPct = m.totalTokens > 0 ? (m.outputTokens / m.totalTokens) * 100 : 0;
            const isSelected = state.selectedModel === m.model;
            const isDimmed = state.selectedModel !== null && !isSelected;
            return `
              <button class="model-bar-row ${isSelected ? "selected" : ""} ${isDimmed ? "dimmed" : ""}" data-select-model="${esc(m.model)}">
                <div class="model-bar-head">
                  <span class="model-name">${esc(m.model)}</span>
                  <span class="model-figures">
                    <span class="model-share">${m.sharePct.toFixed(1)}%</span>
                    <strong class="model-total" title="${fmtExact(m.totalTokens)} tokens">${fmtCompact(m.totalTokens)}</strong>
                  </span>
                </div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${barWidthPct.toFixed(2)}%">
                    <span class="seg seg-cache" style="width:${cachePct.toFixed(2)}%" title="Cache Read: ${fmtExact(m.cacheReadTokens)}"></span>
                    <span class="seg seg-in" style="width:${inPct.toFixed(2)}%" title="Uncached Input: ${fmtExact(m.inputTokens)}"></span>
                    <span class="seg seg-out" style="width:${outPct.toFixed(2)}%" title="Output: ${fmtExact(m.outputTokens)}"></span>
                  </div>
                </div>
                <div class="model-bar-meta">
                  <span>${fmtExact(m.calls)} call${m.calls === 1 ? "" : "s"} · ${m.conversations} conv${m.conversations === 1 ? "" : "s"}</span>
                  <span>${m.cacheHitPct.toFixed(1)}% cache · ${fmtCompact(m.inputTokens)} in · ${fmtCompact(m.outputTokens)} out</span>
                </div>
              </button>
            `;
          })
          .join("")}
      </div>
    </section>
  `;

  const filterChip = state.selectedModel
    ? `<button class="filter-chip" id="btn-clear-model">Filtered: <code>${esc(state.selectedModel)}</code> ×</button>`
    : "";

  const tabsHtml = `
    <section class="card">
      <div class="tabs-bar">
        <div class="tabs" role="tablist">
          <button class="tab ${state.activeTab === "models" ? "active" : ""}" data-tab="models">Models</button>
          <button class="tab ${state.activeTab === "conversations" ? "active" : ""}" data-tab="conversations">Conversations</button>
          <button class="tab ${state.activeTab === "daily" ? "active" : ""}" data-tab="daily">Daily</button>
        </div>
        ${filterChip}
      </div>
      <div class="tab-body">
        ${renderTabBody(d)}
      </div>
    </section>
  `;

  root.innerHTML = `
    <div class="shell">
      ${headerHtml}
      ${kpiHtml}
      ${barsHtml}
      ${tabsHtml}
    </div>
  `;
  bindEvents();
}

function renderTabBody(d: UsagePayload): string {
  if (state.activeTab === "models") {
    const rows = [...d.byModel].sort((a, b) => {
      const col = state.sortCol;
      const mult = state.sortDir === "asc" ? 1 : -1;
      if (col === "model") return a.model.localeCompare(b.model) * mult;
      return (a[col] - b[col]) * mult;
    });

    const th = (col: SortCol, label: string, align: "left" | "right" = "right") => {
      const arrow =
        state.sortCol === col ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
      return `<th class="sortable ${align}" data-sort="${col}">${label}${arrow}</th>`;
    };

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              ${th("model", "Model", "left")}
              ${th("calls", "Calls")}
              ${th("inputTokens", "Uncached")}
              ${th("cacheReadTokens", "Cache Read")}
              ${th("cacheHitPct", "Hit %")}
              ${th("outputTokens", "Output")}
              ${th("totalTokens", "Total")}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (m) => `
              <tr class="${state.selectedModel === m.model ? "row-selected" : ""}">
                <td class="left mono">${esc(m.model)}</td>
                <td class="right">${fmtExact(m.calls)}</td>
                <td class="right" title="${fmtExact(m.inputTokens)}">${fmtCompact(m.inputTokens)}</td>
                <td class="right" title="${fmtExact(m.cacheReadTokens)}">${fmtCompact(m.cacheReadTokens)}</td>
                <td class="right accent-cache">${m.cacheHitPct.toFixed(1)}%</td>
                <td class="right" title="${fmtExact(m.outputTokens)}">${fmtCompact(m.outputTokens)}</td>
                <td class="right bold" title="${fmtExact(m.totalTokens)}">${fmtCompact(m.totalTokens)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
          <tfoot>
            <tr>
              <td class="left bold">Total</td>
              <td class="right bold">${fmtExact(d.total.calls)}</td>
              <td class="right bold" title="${fmtExact(d.total.inputTokens)}">${fmtCompact(d.total.inputTokens)}</td>
              <td class="right bold" title="${fmtExact(d.total.cacheReadTokens)}">${fmtCompact(d.total.cacheReadTokens)}</td>
              <td class="right bold accent-cache">${d.total.cacheHitPct.toFixed(1)}%</td>
              <td class="right bold" title="${fmtExact(d.total.outputTokens)}">${fmtCompact(d.total.outputTokens)}</td>
              <td class="right bold" title="${fmtExact(d.total.totalTokens)}">${fmtCompact(d.total.totalTokens)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  }

  if (state.activeTab === "conversations") {
    const filtered = state.selectedModel
      ? d.byConversation.filter((c) => c.model === state.selectedModel)
      : d.byConversation;

    if (filtered.length === 0) {
      return `<div class="empty-inline">No conversations match this filter.</div>`;
    }

    return `
      <div class="list-rows">
        ${filtered
          .map((c) => {
            const subBadge = c.parentConversationId
              ? `<span class="badge badge-sub">${esc(c.agentName ? `subagent: ${c.agentName}` : "subagent")}</span>`
              : "";
            return `
              <div class="list-row">
                <div class="list-row-main">
                  <div class="list-row-title">
                    <span class="conv-title">${esc(convDisplayTitle(c))}</span>
                    ${subBadge}
                  </div>
                  <div class="list-row-sub">
                    <code class="model-pill">${esc(c.model)}</code>
                    <span>${fmtExact(c.calls)} call${c.calls === 1 ? "" : "s"}</span>
                    <span>${c.cacheHitPct.toFixed(1)}% cache</span>
                  </div>
                </div>
                <div class="list-row-val">
                  <strong title="${fmtExact(c.totalTokens)} total tokens">${fmtCompact(c.totalTokens)}</strong>
                  <span class="list-row-sub-right">${fmtCompact(c.outputTokens)} out</span>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  // Daily tab
  const filteredDays = state.selectedModel
    ? d.byDay.filter((x) => x.model === state.selectedModel)
    : d.byDay;

  if (filteredDays.length === 0) {
    return `<div class="empty-inline">No daily records match this filter.</div>`;
  }

  const maxDay = Math.max(...filteredDays.map((x) => x.totalTokens), 1);

  return `
    <div class="list-rows">
      ${filteredDays
        .map((row) => {
          const w = Math.max((row.totalTokens / maxDay) * 100, 2);
          const cPct = row.totalTokens > 0 ? (row.cacheReadTokens / row.totalTokens) * 100 : 0;
          const iPct = row.totalTokens > 0 ? (row.inputTokens / row.totalTokens) * 100 : 0;
          const oPct = row.totalTokens > 0 ? (row.outputTokens / row.totalTokens) * 100 : 0;
          return `
            <div class="day-row">
              <div class="day-row-head">
                <div class="day-row-left">
                  <span class="day-date">${esc(row.date)}</span>
                  <code class="model-pill">${esc(row.model)}</code>
                </div>
                <strong title="${fmtExact(row.totalTokens)} tokens">${fmtCompact(row.totalTokens)}</strong>
              </div>
              <div class="bar-track bar-track-sm">
                <div class="bar-fill" style="width:${w.toFixed(2)}%">
                  <span class="seg seg-cache" style="width:${cPct.toFixed(2)}%"></span>
                  <span class="seg seg-in" style="width:${iPct.toFixed(2)}%"></span>
                  <span class="seg seg-out" style="width:${oPct.toFixed(2)}%"></span>
                </div>
              </div>
              <div class="model-bar-meta">
                <span>${fmtExact(row.calls)} calls · ${row.conversations} conv${row.conversations === 1 ? "" : "s"}</span>
                <span>${row.cacheHitPct.toFixed(1)}% cache · ${fmtCompact(row.inputTokens)} in · ${fmtCompact(row.outputTokens)} out</span>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function bindEvents(): void {
  document.getElementById("btn-refresh")?.addEventListener("click", () => {
    void fetchUsage(state.range, state.excludeSubagents);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = btn.dataset.range as RangeKey;
      if (r && r !== state.range) {
        void fetchUsage(r, state.excludeSubagents);
      }
    });
  });

  document.getElementById("chk-subagents")?.addEventListener("change", (ev) => {
    const checked = (ev.target as HTMLInputElement).checked;
    void fetchUsage(state.range, !checked);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-select-model]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.selectModel || null;
      state.selectedModel = state.selectedModel === m ? null : m;
      render();
    });
  });

  document.getElementById("btn-clear-model")?.addEventListener("click", () => {
    state.selectedModel = null;
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.tab as TabKey;
      if (t) {
        state.activeTab = t;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLTableCellElement>("[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const col = th.dataset.sort as SortCol;
      if (!col) return;
      if (state.sortCol === col) {
        state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
      } else {
        state.sortCol = col;
        state.sortDir = col === "model" ? "asc" : "desc";
      }
      render();
    });
  });
}

function applyHostContext(ctx: ReturnType<App["getHostContext"]>): void {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

// Register handlers BEFORE connect() so no host notification is missed.
app.ontoolinput = ({ arguments: args }) => {
  if (args && typeof args === "object") {
    const a = args as { range?: RangeKey; excludeSubagents?: boolean };
    if (a.range) state.range = a.range;
    if (typeof a.excludeSubagents === "boolean") {
      state.excludeSubagents = a.excludeSubagents;
    }
  }
  state.loading = true;
  render();
};

app.ontoolresult = (result) => {
  if (result.isError) {
    state.error = "Tool returned an error.";
    state.loading = false;
    render();
    return;
  }
  applyPayload(result.structuredContent);
};

app.ontoolcancelled = () => {
  state.loading = false;
  render();
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

render();

(async () => {
  try {
    await app.connect();
    state.connected = true;
    applyHostContext(app.getHostContext());

    // Fallback fetch if the host opens the view without pushing a toolresult right away
    setTimeout(() => {
      if (!state.data && !state.error) {
        void fetchUsage(state.range, state.excludeSubagents);
      }
    }, 350);
  } catch (err) {
    state.error =
      err instanceof Error ? err.message : "Failed to connect to Antigravity host.";
    state.loading = false;
    render();
  }
})();
