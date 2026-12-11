import { button, el, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

const STATE_TEXT = { done: "已完成", partial: "部分完成", open: "未完成" };
const RAW_STAGE_NAMES = {
  signal: "待核线索", investigating: "调查中", dual: "双项责任待核",
  remedy: "整改跟踪", review: "监督复核", closed: "已闭环",
};
const basisText = (item) =>
  (item.bases ?? (item.basis ? [item.basis] : [])).map((b) => `${b.title}（计入 ${minute(b.minute)}）`).join("；") || "—";

// 点击“查验原始交出清单”后才加载本模块并请求 /api/freeze；过期切换由 isStale 拦截落盘。
export async function loadOriginal(area, { name, expectedRecords, signal, isStale }) {
  area.replaceChildren(status("正在读取 /api/freeze 原始交出清单…"));
  const raw = await get("freeze?" + query({ name }), { signal });
  if (isStale() || signal.aborted) return;
  const same = expectedRecords && JSON.stringify(raw.records) === JSON.stringify(expectedRecords);
  area.replaceChildren(
    el("h2", {}, "原来交出的清单 · " + raw.name),
    el("p", { class: same ? "status" : "notice error" }, `冻结第 ${raw.version} 版 · ${minute(raw.minute)} · ${raw.records.length} 件 · 与核对视图原记录${same ? "逐字一致" : "不一致"}`),
    table(
      "原始冻结记录（查验用，不随后续办理变化）",
      ["案号", "冻结阶段", "调查结论", "行政核定", "救援核定", "整改截止", "复查结果"],
      raw.records.map((r) => [
        r.id,
        RAW_STAGE_NAMES[r.stage] ?? r.stage,
        r.outcome ?? "—",
        r.fine ? r.fine.amount : "—",
        r.rescue ? r.rescue.amount : "—",
        r.deadline == null ? "—" : minute(r.deadline),
        r.verified == null ? "—" : r.verified ? "通过" : "未通过",
      ]),
    ),
  );
}

function obligationTable(row) {
  return el(
    "div",
    { class: "scroll", role: "region", tabindex: "0", "aria-label": "当时欠办事项核对" },
    el(
      "table",
      {},
      el("caption", {}, "冻结时欠下的工作 · 按核对时点计"),
      el("thead", {}, el("tr", {}, ["事项", "核对状态", "依据", "计入时点"].map((h) => el("th", { scope: "col" }, h)))),
      el(
        "tbody",
        {},
        row.owed.length
          ? row.owed.map((o) =>
              el("tr", {}, [o.label, STATE_TEXT[o.state] ?? o.state, basisText(o), o.basis ? minute(o.basis.minute) : "—"].map((v) => el("td", {}, v))),
            )
          : el("tr", {}, el("td", { colspan: "4" }, "该名单案件在交出时已无欠办事项。")),
      ),
    ),
  );
}

function evidenceBlock(id, version, signal, isCancelled) {
  const wrap = el("div");
  get("evidence?" + query({ id, version, size: 20 }), { signal })
    .then((page) => {
      if (isCancelled() || signal.aborted) return;
      const list = el("div");
      if (!page.items.length) list.append(status("该核对时点前没有可读取的证据条目。"));
      for (const file of page.items) {
        const reveal = button("展开 " + file.name),
          body = el("div");
        reveal.addEventListener("click", async () => {
          reveal.disabled = true;
          try {
            const content = await get("evidence-body?" + query({ id, evidence: file.id, version }), { signal });
            if (isCancelled() || signal.aborted) return;
            body.replaceChildren(el("p", {}, content.body), el("p", { class: "muted" }, "摘要封印 " + content.digest));
            reveal.hidden = true;
          } catch (error) {
            if (!isCancelled() && !signal.aborted) body.replaceChildren(status(error.message, true));
          } finally {
            reveal.disabled = false;
          }
        });
        list.append(
          panel(
            el("h3", {}, file.name + " · " + file.kind),
            el("p", { class: "muted" }, "来源 " + file.author + " · 登记 " + minute(file.created) + " · " + file.id),
            reveal,
            body,
          ),
        );
      }
      wrap.replaceChildren(panel(el("h2", {}, "原号后续办理证据 · 第 " + page.version + " 版 · " + page.total + " 条"), list));
    })
    .catch((error) => {
      if (!isCancelled() && !signal.aborted) wrap.replaceChildren(status(error.message, true));
    });
  return wrap;
}

// 选定事项后才取原号投影与证据目录；cancel() 使等待中的旧请求结果无法落盘到新名单。
export function openDetail(area, { id, name, at, signal }) {
  let cancelled = false;
  area.replaceChildren(status("正在读取原号 " + id + " 的名单内进展…"));
  get("case?" + query({ id, list: name, at }), { signal })
    .then((data) => {
      if (cancelled || signal.aborted) return;
      const row = data.watchRow;
      if (!row) {
        area.replaceChildren(status("该案号不在当前名单范围内。", true));
        return;
      }
      const context = el("p", { class: "muted", "data-context": name + "@" + data.watch.at }, `名单 ${name} · 核对时点 ${minute(data.watch.at)} · 第 ${data.watch.version} 版 · 原号 ${id}`);
      const openOriginal = el("a", { href: "/case?" + query({ id, list: name, at }), class: "button-link" }, "在原号页面打开完整事件");
      area.replaceChildren(
        panel(
          el("h2", {}, id + " · " + row.point + " · " + row.stageName),
          context,
          el("p", {}, row.basisText || "暂无完成依据。"),
          obligationTable(row),
          el("div", { class: "row" }, openOriginal),
        ),
        evidenceBlock(id, data.watch.version, signal, () => cancelled),
      );
    })
    .catch((error) => {
      if (!cancelled && !signal.aborted) area.replaceChildren(status(error.message, true));
    });
  return { cancel: () => (cancelled = true) };
}
