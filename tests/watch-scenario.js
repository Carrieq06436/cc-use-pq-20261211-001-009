import { harness } from "./scenario.js";

export const LIST_A = "day-shift-0911";
export const LIST_B = "night-shift-0911";
export const FREEZE_A_MINUTE = 560;
export const CHECK_AT = 620;
export const FREEZE_B_MINUTE = 630;
export const FINAL_MINUTE = 650;

// 同一条时间线同时驱动 node:test 与真实浏览器验收：
// A 班在 560 冻结 C0001-C0004；605 C0002 部分追回救援费；608 C0004 补核救援；
// 610/620 C0001、C0003 完成整改复查；625 C0001 闭环；B 班 630 再冻同范围；
// 640 新案 C0005 进全站总览但不进任何名单；650 为当前时钟。
export const WATCH_SPECS = [
  { action: "observe", actor: "ranger", minute: 490, source: "synthetic-patrol", point: "M-A", observed: 480, summary: "雾松岭步道边界发现重复踩踏痕迹", evidence: { name: "巡护踏痕摘要", kind: "field-note", body: "合成记录：雾松岭北线入口重复踩踏，不含实地坐标" } },
  { action: "observe", actor: "ranger", minute: 492, source: "synthetic-patrol", point: "M-B", observed: 482, summary: "石门坳救援通道旁护栏缺损", evidence: { name: "通道巡检摘要", kind: "field-note", body: "合成记录：石门坳救援通道护栏缺损待修" } },
  { action: "observe", actor: "ranger", minute: 494, source: "synthetic-patrol", point: "M-C", observed: 484, summary: "冷杉坡警示标识倒伏", evidence: { name: "标识巡检摘要", kind: "photo-note", body: "合成记录：冷杉坡警示标识倒伏需扶正" } },
  { action: "observe", actor: "ranger", minute: 496, source: "synthetic-patrol", point: "M-A", observed: 486, summary: "雾松岭西侧林缘发现堆放线索", evidence: { name: "林缘巡查摘要", kind: "field-note", body: "合成记录：雾松岭西缘林下堆放物待核" } },
  { action: "assess", actor: "county", minute: 498, id: "C0001", outcome: "substantiated", summary: "核对巡护摘要与踏痕记录，合成风险属实", evidenceIds: ["E0001"] },
  { action: "assess", actor: "county", minute: 500, id: "C0002", outcome: "substantiated", summary: "核对通道巡检材料，护栏缺损属实", evidenceIds: ["E0002"] },
  { action: "assess", actor: "county", minute: 502, id: "C0003", outcome: "substantiated", summary: "核对标识照片摘要，倒伏事实属实", evidenceIds: ["E0003"] },
  { action: "assess", actor: "county", minute: 504, id: "C0004", outcome: "substantiated", summary: "核对林缘巡查记录，堆放线索属实", evidenceIds: ["E0004"] },
  { action: "fine", actor: "county", minute: 506, id: "C0001", amount: 800, reference: "SYN-FINE-C1" },
  { action: "cost", actor: "rescue", minute: 508, id: "C0001", amount: 9200, operationId: "RES-A-77", minutes: 120 },
  { action: "fine", actor: "county", minute: 510, id: "C0002", amount: 1200, reference: "SYN-FINE-C2" },
  { action: "cost", actor: "rescue", minute: 512, id: "C0002", amount: 5000, operationId: "RES-B-21", minutes: 90 },
  { action: "fine", actor: "county", minute: 514, id: "C0003", amount: 600, reference: "SYN-FINE-C3" },
  { action: "cost", actor: "rescue", minute: 516, id: "C0003", amount: 3000, operationId: "RES-C-33", minutes: 75 },
  { action: "fine", actor: "county", minute: 518, id: "C0004", amount: 400, reference: "SYN-FINE-C4" },
  { action: "collectFine", actor: "county", minute: 520, id: "C0001", amount: 800, reference: "FINE-PAY-C1-01" },
  { action: "collectFine", actor: "county", minute: 522, id: "C0002", amount: 1200, reference: "FINE-PAY-C2-01" },
  { action: "collectFine", actor: "county", minute: 524, id: "C0003", amount: 600, reference: "FINE-PAY-C3-01" },
  { action: "collectFine", actor: "county", minute: 526, id: "C0004", amount: 400, reference: "FINE-PAY-C4-01" },
  { action: "collectRescue", actor: "rescue", minute: 528, id: "C0001", amount: 9200, reference: "RES-PAY-C1-01" },
  { action: "collectRescue", actor: "rescue", minute: 530, id: "C0003", amount: 3000, reference: "RES-PAY-C3-01" },
  { action: "recommend", actor: "oversight", minute: 532, id: "C0001", deadline: 600, requirements: "补齐雾松岭警示标识并完成巡线复核" },
  { action: "recommend", actor: "oversight", minute: 534, id: "C0002", deadline: 610, requirements: "修复石门坳通道护栏并设置救援提示" },
  { action: "recommend", actor: "oversight", minute: 536, id: "C0003", deadline: 605, requirements: "扶正冷杉坡警示标识并清理堆放" },
  { action: "remedy", actor: "county", minute: 540, id: "C0001", percent: 100, note: "警示标识已补齐，重复踩踏段巡线复核完成" },
  { action: "remedy", actor: "county", minute: 542, id: "C0003", percent: 40, note: "整改物料到位，标识扶正进行中" },
  { action: "remedy", actor: "county", minute: 544, id: "C0002", percent: 60, note: "护栏修复六成，救援提示牌待安装" },
  { action: "tick", actor: "oversight", minute: FREEZE_A_MINUTE },
  { action: "publish", actor: "oversight", minute: FREEZE_A_MINUTE, name: LIST_A },
  { action: "collectRescue", actor: "rescue", minute: 605, id: "C0002", amount: 2000, reference: "RES-PAY-C2-01" },
  { action: "cost", actor: "rescue", minute: 608, id: "C0004", amount: 3000, operationId: "RES-C4-88", minutes: 60 },
  { action: "verify", actor: "oversight", minute: 610, id: "C0001", passed: true, summary: "雾松岭整改现场复核通过，复查依据 VER-C1-01", evidenceIds: [] },
  { action: "remedy", actor: "county", minute: 612, id: "C0003", percent: 100, note: "冷杉坡标识扶正、堆放清理完成，具备复查条件" },
  { action: "verify", actor: "oversight", minute: CHECK_AT, id: "C0003", passed: true, summary: "冷杉坡整改复查通过，依据 VER-C3-01", evidenceIds: [] },
  { action: "close", actor: "oversight", minute: 625, id: "C0001", summary: "监督闭环：双项责任、到账与整改复查依据齐备" },
  { action: "tick", actor: "oversight", minute: FREEZE_B_MINUTE },
  { action: "publish", actor: "oversight", minute: FREEZE_B_MINUTE, name: LIST_B },
  { action: "observe", actor: "ranger", minute: 640, source: "synthetic-intake", point: "M-B", observed: 638, summary: "石门坳东侧新接收雨后滑坠风险线索", evidence: { name: "新接线索摘要", kind: "field-note", body: "合成新案 C0005：石门坳东侧雨后步道湿滑，新接收，不进班次名单分母" } },
  { action: "tick", actor: "oversight", minute: FINAL_MINUTE },
];

export function payloadFor(spec, revision) {
  const body = { ...spec, revision };
  if (spec.action === "publish") body.version = revision;
  return body;
}

// 供 node:test 使用：在关键时点留下不可变快照。
export function buildWatch() {
  const app = harness();
  const snapshots = {};
  for (const spec of WATCH_SPECS) {
    app.step(spec.action, payloadFor(spec, app.state().revision));
    if (spec.action === "publish" && spec.name === LIST_A) snapshots.freezeA = structuredClone(app.state());
    if (spec.action === "verify" && spec.id === "C0003" && spec.minute === CHECK_AT) snapshots.check620 = structuredClone(app.state());
    if (spec.action === "publish" && spec.name === LIST_B) snapshots.freezeB = structuredClone(app.state());
  }
  snapshots.final = app.state();
  return { app, ...snapshots };
}

// 供浏览器验收通过真实 HTTP /api/action 播种（与单元测试同一条时间线）。
export async function seedWatchHttp(base, specs = WATCH_SPECS) {
  let revision = 0;
  for (let index = 0; index < specs.length; index += 1) {
    const spec = specs[index];
    const response = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Operation-Id": `watch-op-${String(index + 1).padStart(4, "0")}` },
      body: JSON.stringify(payloadFor(spec, revision)),
    });
    if (!response.ok) throw new Error(`播种步骤 ${index + 1} ${spec.action} 失败：${response.status} ${await response.text()}`);
    revision = (await response.json()).revision;
  }
  return revision;
}
