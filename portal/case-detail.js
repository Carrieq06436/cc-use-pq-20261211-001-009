import { button, el, field, form, input, link, metrics, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

export async function openEvidence(target, id, version, signal) {
  const page = await get("evidence?" + query({ id, version, size: 5 }), {
    signal,
  });
  const list = el("div");
  for (const file of page.items) {
    const reveal = button("展开 " + file.name),
      body = el("div");
    reveal.addEventListener("click", async () => {
      reveal.disabled = true;
      try {
        const content = await get("evidence-body?" + query({ id, version, evidence: file.id }), { signal });
        if (signal.aborted) return;
        body.replaceChildren(el("p", {}, content.body), el("p", { class: "muted" }, content.digest));
        reveal.hidden = true;
      } catch (error) {
        if (!signal.aborted) body.replaceChildren(status(error.message, true));
      } finally {
        reveal.disabled = false;
      }
    });
    list.append(panel(el("h3", {}, file.name + " · " + file.kind), el("p", {}, "来源 " + file.author + " · " + minute(file.created)), reveal, body));
  }
  target.replaceChildren(el("h2", {}, "原始证据 · 第 " + version + " 版"), list);
}
function watchContextPanel(data, list, at) {
  const row = data.watchRow;
  if (!list || !row) return null;
  const rows = row.owed.length
    ? row.owed.map((o) => [
        o.label,
        { done: "已完成", partial: "部分完成", open: "未完成" }[o.state] ?? o.state,
        (o.bases ?? (o.basis ? [o.basis] : [])).map((b) => b.title).join("；") || "—",
        o.basis ? minute(o.basis.minute) : "—",
      ])
    : [["交出时已无欠办事项", "—", row.basisText || "原清单状态", minute(data.watch?.frozen?.minute)]];
  return panel(
    el("h2", {}, "督办名单内进展 · " + list),
    el("p", { class: "muted" }, "核对时点 " + minute(data.watch.at) + " · 第 " + data.watch.version + " 版 · 名单固定分母 " + data.watch.frozen.count + " 件"),
    table("与名单核对同一口径的欠办完成情况", ["当时欠办", "状态", "依据", "计入时点"], rows),
    el("p", {}, row.basisText || "暂无后续完成依据。"),
    el("div", { class: "row" }, link("返回督办名单", "/watch?" + query({ name: list, at: data.watch.at }))),
  );
}
export async function detail(root, signal) {
  const params = new URLSearchParams(location.search);
  const id = params.get("id"),
    list = params.get("list"),
    at = params.get("at");
  const caseQuery = { id };
  if (list) {
    caseQuery.list = list;
    if (at) caseQuery.at = at;
  }
  const data = await get("case?" + query(caseQuery), { signal });
  if (signal.aborted) return;
  const evidence = el("div"),
    show = button("按需查阅证据摘要");
  show.addEventListener("click", async () => {
    show.disabled = true;
    try {
      await openEvidence(evidence, id, data.revision, signal);
      show.hidden = true;
    } catch (error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message, true));
    } finally {
      show.disabled = false;
    }
  });
  const events = table(
    "案卷状态事件",
    ["版次", "时点", "办理", "阶段", "部门"],
    data.events.map((row) => [row.sequence, minute(row.minute), row.action, row.stage, row.actor]),
  );
  const assessment = data.assessment ? panel(el("h2", {}, "调查结论"), el("p", {}, data.assessment.summary), el("p", {}, data.assessment.outcome), el("p", { class: "muted" }, "引用证据封印 " + data.assessment.seal)) : null;
  root.replaceChildren(
    el("h1", {}, data.id + " · " + data.status),
    watchContextPanel(data, list, at),
    panel(
      el("p", {}, data.source + " · " + data.point),
      metrics([
        ["发现", minute(data.observed)],
        ["登记", minute(data.created)],
        ["证据条数", data.evidenceCount],
        ["证据封印", data.evidenceSeal?.slice(0, 12)],
      ]),
      el("p", {}, data.summary),
    ),
    assessment,
    panel(show, evidence),
    events,
  );
}
