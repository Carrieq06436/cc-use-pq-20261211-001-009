import { createHash } from "node:crypto";
import { choose } from "../intake/guards.js";
import { stages } from "../intake/catalog.js";

const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
      : value;
export const batchFingerprint = (batch) =>
  createHash("sha256").update(JSON.stringify(canonical(batch.records))).digest("hex");

export const clockText = (minute) =>
  minute == null ? "—" : String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");

const ACTION_LABELS = {
  observe: "线索登记",
  evidence: "证据补充",
  investigate: "启动调查",
  assess: "调查结论",
  fine: "行政核定",
  cost: "救援核算",
  recommend: "整改要求",
  remedy: "整改进度",
  verify: "整改复查",
  close: "监督闭环",
  collectFine: "行政到账",
  collectRescue: "救援到账",
  publish: "冻结批次",
};

export function watchLists(state) {
  return Object.values(state.published)
    .map((batch) => ({
      name: batch.name,
      version: batch.version,
      minute: batch.minute,
      count: batch.records.length,
      ids: batch.records.map((row) => row.id),
      fingerprint: batchFingerprint(batch),
    }))
    .sort((a, b) => a.version - b.version || a.name.localeCompare(b.name));
}

function money(item) {
  if (!item) return null;
  const received = item.receipts.reduce((sum, row) => sum + row.amount, 0);
  return { amount: item.amount, received, balance: item.amount - received, receipts: item.receipts };
}

function basisEntry(type, title, minute, actor, sequence, extra = {}) {
  return { type, title, minute, actor: actor ?? null, sequence: sequence ?? null, ...extra };
}

function eventSequence(events, id, action) {
  return events.filter((row) => row.id === id && row.action === action).at(-1)?.sequence ?? null;
}

// 冻结时仍欠着的资金回收事项：以交出清单里的分项到账为基准，只把此后新增凭据计为进展。
function collectionObligation(key, label, frozenItem, currentItem, stream) {
  const frozen = money(frozenItem);
  if (!frozen || frozen.balance <= 0) return null;
  const current = money(currentItem) ?? { amount: frozen.amount, received: 0, balance: frozen.balance, receipts: [] };
  const frozenRefs = new Set(frozen.receipts.map((row) => row.reference));
  const later = current.receipts.filter((row) => !frozenRefs.has(row.reference));
  const state = current.balance <= 0 ? "done" : later.length ? "partial" : "open";
  const bases = later.map((row) =>
    basisEntry(key, `${stream}费用到账凭据 ${row.reference} · ${row.amount}`, row.minute, row.department, null, {
      reference: row.reference,
      amount: row.amount,
    }),
  );
  return {
    key,
    label: `${label}（交出时欠 ${frozen.balance}）`,
    state,
    freezeBalance: frozen.balance,
    assessed: current.amount,
    received: current.received,
    balance: current.balance,
    bases,
    basis: bases.at(-1) ?? null,
  };
}

function assessmentObligation(key, label, frozenMissing, currentItem, buildBasis) {
  if (!frozenMissing) return null;
  if (!currentItem) return { key, label, state: "open", bases: [], basis: null };
  return {
    key,
    label,
    state: "done",
    bases: [buildBasis(currentItem)],
    basis: buildBasis(currentItem),
  };
}

function watchRow(frozen, current, events, batch) {
  const owed = [];
  const add = (item) => item && owed.push(item);
  if (frozen.outcome == null) {
    add(
      assessmentObligation(
        "investigate",
        "调查结论",
        true,
        current?.assessment,
        (a) => basisEntry("investigate", `调查结论：${a.summary}`, a.minute, a.department, eventSequence(events, frozen.id, "assess")),
      ),
    );
  }
  if (frozen.outcome === "substantiated") {
    add(
      assessmentObligation(
        "fine-assess",
        "行政处理核定",
        !frozen.fine,
        current?.fine,
        (f) => basisEntry("fine-assess", `行政处理核定 ${f.amount} · 依据 ${f.reference}`, f.minute, f.department, eventSequence(events, frozen.id, "fine"), { reference: f.reference, amount: f.amount }),
      ),
    );
    add(
      assessmentObligation(
        "rescue-assess",
        "救援费用核定",
        !frozen.rescue,
        current?.rescue,
        (r) => basisEntry("rescue-assess", `救援费用核定 ${r.amount} · 行动编号 ${r.operationId}`, r.minute, r.department, eventSequence(events, frozen.id, "cost"), { reference: r.operationId, amount: r.amount }),
      ),
    );
    add(collectionObligation("fine-collect", "行政费用回收", frozen.fine, current?.fine, "行政"));
    add(collectionObligation("rescue-collect", "救援费用追回", frozen.rescue, current?.rescue, "救援"));
    if (frozen.deadline != null && frozen.verified !== true) {
      const verified = current?.remedy?.verified,
        lastProgress = current?.remedy?.progress?.at(-1);
      const passed = verified?.passed === true;
      const verifySeq = eventSequence(events, frozen.id, "verify");
      add({
        key: "remedy-verify",
        label: "整改完成并复查通过",
        state: passed ? "done" : lastProgress && lastProgress.percent > 0 ? "partial" : "open",
        progress: lastProgress?.percent ?? 0,
        note: lastProgress ? `最新整改进度 ${lastProgress.percent}%：${lastProgress.note}` : null,
        bases: passed
          ? [basisEntry("remedy-verify", `复查通过：${verified.summary}`, verified.minute, verified.department, verifySeq, { evidenceIds: verified.evidenceIds ?? [] })]
          : [],
        basis: passed ? basisEntry("remedy-verify", `复查通过：${verified.summary}`, verified.minute, verified.department, verifySeq) : null,
      });
    }
  }
  if (frozen.stage === "review") {
    const closed = current?.stage === "closed";
    add({
      key: "close",
      label: "监督闭环",
      state: closed ? "done" : "open",
      bases: closed
        ? [basisEntry("close", `监督闭环：${current.review.summary}`, current.review.minute, current.review.department, eventSequence(events, frozen.id, "close"))]
        : [],
      basis: closed
        ? basisEntry("close", `监督闭环：${current.review.summary}`, current.review.minute, current.review.department, eventSequence(events, frozen.id, "close"))
        : null,
    });
  }
  const items = owed.filter(Boolean);
  const bases = items.flatMap((item) => item.bases ?? (item.basis ? [item.basis] : []));
  bases.sort((a, b) => a.minute - b.minute || (a.sequence ?? 0) - (b.sequence ?? 0));
  const doneCount = items.filter((item) => item.state === "done").length;
  const partialCount = items.filter((item) => item.state === "partial").length;
  const handedComplete = items.length === 0;
  if (handedComplete)
    bases.push(basisEntry("handover", `原清单交出时已处于「${stages[frozen.stage] ?? frozen.stage}」`, batch.minute, null, null));
  return {
    id: frozen.id,
    point: frozen.point,
    outcome: frozen.outcome ?? null,
    frozenStage: frozen.stage,
    frozenStageName: stages[frozen.stage] ?? frozen.stage,
    stage: current?.stage ?? frozen.stage,
    stageName: stages[current?.stage] ?? stages[frozen.stage] ?? frozen.stage,
    denominatorMember: true,
    owed: items,
    owedTotal: items.length,
    doneCount,
    partialCount,
    complete: handedComplete || items.every((item) => item.state === "done"),
    handedComplete,
    bases,
    basisText: bases.map((entry) => `${entry.title}（计入 ${clockText(entry.minute)}）`).join("；"),
    rescue: money(current?.rescue),
    fine: money(current?.fine),
    followUps: events
      .filter((event) => event.id === frozen.id && event.sequence > batch.version)
      .map((event) => ({ sequence: event.sequence, action: event.action, label: ACTION_LABELS[event.action] ?? event.action, minute: event.minute, actor: event.actor, stage: event.stage })),
  };
}

function timePoints(latest, batch) {
  const points = new Map();
  const add = (minute, label, kind) => {
    if (minute == null || !Number.isFinite(minute)) return;
    if (!points.has(minute)) points.set(minute, { minute, label, kind });
  };
  add(batch.minute, "冻结时点 · 原清单范围", "freeze");
  const scope = new Set(batch.records.map((row) => row.id));
  for (const event of latest.events) {
    if (event.sequence <= batch.version || !scope.has(event.id) || event.minute <= batch.minute) continue;
    add(event.minute, `${ACTION_LABELS[event.action] ?? event.action} · ${event.id}`, "event");
  }
  add(latest.minute, `当前时点 · 全站第 ${latest.revision} 版`, "now");
  return [...points.values()].sort((a, b) => a.minute - b.minute);
}

// latest 提供不可变的交出批次与全量事件；view 是核对时点解析出的历史快照，只用于该时点的进展事实。
export function watchView(latest, view, name, requestedAt = null) {
  const batch = choose(latest.published, name, "督办名单");
  const at = requestedAt ?? view.minute;
  const rows = batch.records.map((frozen) => watchRow(frozen, view.cases[frozen.id], view.events, batch));
  const obligations = rows.flatMap((row) => row.owed);
  return {
    name: batch.name,
    at,
    clock: view.minute,
    version: view.revision,
    points: timePoints(latest, batch),
    frozen: {
      name: batch.name,
      version: batch.version,
      minute: batch.minute,
      count: batch.records.length,
      records: batch.records,
      fingerprint: batchFingerprint(batch),
    },
    denominator: batch.records.length,
    summary: {
      complete: rows.filter((row) => row.complete).length,
      handedComplete: rows.filter((row) => row.handedComplete).length,
      partial: rows.filter((row) => row.partialCount > 0 && !row.complete).length,
      open: rows.filter((row) => !row.complete).length,
      obligations: obligations.length,
      done: obligations.filter((item) => item.state === "done").length,
      rescueAssessed: rows.reduce((sum, row) => sum + (row.rescue?.amount ?? 0), 0),
      rescueReceived: rows.reduce((sum, row) => sum + (row.rescue?.received ?? 0), 0),
      fineReceived: rows.reduce((sum, row) => sum + (row.fine?.received ?? 0), 0),
    },
    rows,
  };
}

const csvCell = (value) => '"' + String(value ?? "").replaceAll('"', '""') + '"';
export function exportWatchCsv(view) {
  const head = [
    "督办名单", "冻结版次", "冻结时点", "核对时点", "核对版次", "序号", "案号", "风险点",
    "冻结阶段", "核对阶段", "固定分母", "欠办事项", "已完成", "部分完成", "未完成事项",
    "核对结论", "依据及计入时点", "救援核定", "救援已追回", "救援待追回", "行政核定", "行政已到账",
  ];
  const rows = view.rows.map((row, index) => [
    view.name,
    view.frozen.version,
    clockText(view.frozen.minute),
    clockText(view.at),
    view.version,
    index + 1,
    row.id,
    row.point,
    row.frozenStageName,
    row.stageName,
    view.denominator,
    row.owedTotal,
    row.doneCount,
    row.partialCount,
    row.owed.filter((item) => item.state === "open").map((item) => item.label).join("；") || "—",
    row.complete ? (row.handedComplete ? "交出时已齐备" : "当时欠办已完成") : row.partialCount ? "部分完成" : "仍在办理",
    row.basisText || "—",
    row.rescue?.amount ?? "",
    row.rescue?.received ?? "",
    row.rescue?.balance ?? "",
    row.fine?.amount ?? "",
    row.fine?.received ?? "",
  ]);
  return "\ufeff" + [head, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
