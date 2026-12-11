import { button, el, field, link, metrics, panel, select, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

export async function show(root, signal) {
  const params = new URLSearchParams(location.search);
  const page = el("div"),
    feedback = el("div", { "aria-live": "polite" });
  const listSel = select("watchList", [["", "正在读取名单…"]]);
  listSel.disabled = true;
  const atSel = select("watchAt", [["", "先选择名单"]]);
  atSel.disabled = true;
  const csvLink = link("导出名单 CSV", "/api/watch.csv");
  csvLink.hidden = true;
  const originalBtn = button("查验原始交出清单");
  const metricArea = el("div"),
    tableArea = el("div"),
    detailArea = el("div"),
    originalArea = el("div");
  detailArea.append(status("选定名单内案号后，再读取原号办理与证据。"));

  let name = params.get("name") || "",
    at = params.get("at") || "",
    currentMinute = 480,
    view = null,
    epoch = 0,
    detailHandle = null,
    selectRun = 0,
    originalGen = 0;

  function clearDetail() {
    selectRun++;
    detailHandle?.cancel();
    detailHandle = null;
    detailArea.replaceChildren(status("选定名单内案号后，再读取原号办理与证据。"));
    originalGen++;
    originalArea.replaceChildren();
  }
  async function selectRow(id, pointAt) {
    const run = ++selectRun;
    detailHandle?.cancel();
    detailHandle = null;
    detailArea.replaceChildren(status("正在读取 " + id + " 的原号与证据…"));
    const { openDetail } = await import("./watch-detail.js");
    if (run !== selectRun || signal.aborted) return;
    detailHandle = openDetail(detailArea, { id, name, at: pointAt, signal });
  }
  async function loadView() {
    const run = ++epoch;
    clearDetail();
    atSel.disabled = true;
    csvLink.hidden = true;
    tableArea.replaceChildren(status("正在按核对时点读取名单…"));
    const q = { name };
    if (at) q.at = at;
    try {
      const data = await get("watch?" + query(q), { signal });
      if (signal.aborted || run !== epoch) return;
      view = data;
      page.dataset.list = name;
      page.dataset.at = String(data.at);
      atSel.replaceChildren(...data.points.map((p) => el("option", { value: String(p.minute) }, minute(p.minute) + " " + p.label)));
      atSel.value = String(data.at);
      atSel.disabled = false;
      csvLink.href = "/api/watch.csv?" + query({ name, at: data.at });
      csvLink.hidden = false;
      metricArea.replaceChildren(
        metrics([
          ["名单分母", data.denominator],
          ["欠办项完成", data.summary.done + "/" + data.summary.obligations],
          ["整案完成", data.summary.complete],
          ["部分进展", data.summary.partial],
          ["救援已追回", data.summary.rescueReceived],
        ]),
      );
      tableArea.replaceChildren(
        table(
          "名单进展（固定分母 · 核对第 " + data.version + " 版）",
          ["案号", "风险点", "阶段 冻结→核对", "事项", "依据及计入时点", "救援追回", "事项操作"],
          data.rows.map((row) => {
            const pick = button("选定 " + row.id);
            pick.addEventListener("click", () => selectRow(row.id, data.at));
            return [
              row.id,
              row.point,
              row.frozenStageName + " → " + row.stageName,
              row.owedTotal ? row.doneCount + "/" + row.owedTotal + (row.partialCount ? "（部分" + row.partialCount + "）" : "") : "交出已齐",
              row.basisText || "—",
              row.rescue ? row.rescue.received + "/" + row.rescue.amount : "—",
              pick,
            ];
          }),
        ),
      );
    } catch (error) {
      if (!signal.aborted && run === epoch) {
        atSel.disabled = false;
        tableArea.replaceChildren(status(error.message, true));
      }
    }
  }
  listSel.addEventListener("change", () => {
    name = listSel.value;
    at = String(currentMinute);
    loadView();
  });
  atSel.addEventListener("change", () => {
    at = atSel.value;
    loadView();
  });
  originalBtn.addEventListener("click", async () => {
    const run = originalGen;
    originalBtn.disabled = true;
    try {
      const { loadOriginal } = await import("./watch-detail.js");
      if (run !== originalGen || signal.aborted) return;
      await loadOriginal(originalArea, {
        name,
        expectedRecords: view?.frozen.records ?? null,
        signal,
        isStale: () => run !== originalGen,
      });
    } catch (error) {
      if (run === originalGen) originalArea.replaceChildren(status(error.message, true));
    } finally {
      originalBtn.disabled = false;
    }
  });

  page.replaceChildren(
    panel(
      el("div", { class: "grid" }, field("督办名单", listSel), field("核对时点", atSel)),
      el("div", { class: "toolbar" }, originalBtn, csvLink, link("运营总览", "/"), link("公益监督冻结新名单", "/oversight")),
      feedback,
    ),
    metricArea,
    tableArea,
    panel(el("h2", {}, "选定案号的原号与证据"), detailArea),
    originalArea,
  );
  root.replaceChildren(el("h1", {}, "督办名单核对"), el("p", { class: "muted" }, "名单在班次冻结时固定案号分母；选定核对时点后，只计入该时点之前的办理依据与时点。新案不扩大分母，后续事项不改写原清单。"), page);

  try {
    const data = await get("watch-lists", { signal });
    if (signal.aborted) return;
    currentMinute = data.minute;
    listSel.replaceChildren(...data.lists.map((item) => el("option", { value: item.name }, `${item.name}｜${item.count} 件｜${minute(item.minute)} 冻结`)));
    listSel.disabled = data.lists.length === 0;
    if (!name || !data.lists.some((item) => item.name === name)) name = data.lists[0]?.name ?? "";
    listSel.value = name;
    if (!at) at = String(currentMinute);
    if (name) await loadView();
    else tableArea.replaceChildren(status("还没有已冻结的督办名单，请先在公益监督岗冻结当班名单。", true));
  } catch (error) {
    if (!signal.aborted) feedback.replaceChildren(status(error.message, true));
  }
}
