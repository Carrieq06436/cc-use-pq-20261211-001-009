import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../casework/server.js";
import { exportWatchCsv, watchLists, watchView } from "../casework/watch.js";
import { CHECK_AT, LIST_A, LIST_B, buildWatch, seedWatchHttp } from "./watch-scenario.js";

const rowOf = (view, id) => view.rows.find((row) => row.id === id);
const obligation = (row, key) => row.owed.find((item) => item.key === key);

test("两份冻结名单按版次列出，分母固定为各自交出的四个原号", () => {
  const { final } = buildWatch();
  const lists = watchLists(final);
  assert.deepEqual(lists.map((item) => item.name), [LIST_A, LIST_B]);
  assert.equal(lists[0].version, 28);
  assert.equal(lists[0].minute, 560);
  assert.deepEqual(lists[0].ids, ["C0001", "C0002", "C0003", "C0004"]);
  assert.equal(lists[1].version, 36);
  assert.ok(/^[a-f0-9]{64}$/.test(lists[0].fingerprint));
});

test("冻结时点的核对视图只承认当时已发生的办理，后续到账与复查不得回写", () => {
  const { final, freezeA } = buildWatch();
  const view = watchView(final, freezeA, LIST_A);
  assert.equal(view.at, 560);
  assert.deepEqual(view.rows.map((row) => row.id), ["C0001", "C0002", "C0003", "C0004"]);
  const c2 = rowOf(view, "C0002");
  assert.equal(obligation(c2, "rescue-collect").state, "open");
  assert.equal(obligation(c2, "rescue-collect").received, 0);
  assert.equal(obligation(c2, "rescue-collect").balance, 5000);
  assert.equal(c2.basisText.includes("RES-PAY-C2-01"), false);
  const c1 = rowOf(view, "C0001");
  const verify1AtFreeze = obligation(c1, "remedy-verify");
  assert.equal(verify1AtFreeze.state, "partial"); // 冻结前已登记 100%，但复查尚未通过
  assert.equal(verify1AtFreeze.progress, 100);
  assert.equal(verify1AtFreeze.basis, null);
  const c4 = rowOf(view, "C0004");
  assert.equal(obligation(c4, "rescue-assess").state, "open");
  const csv = exportWatchCsv(view);
  assert.ok(csv.startsWith("\ufeff"));
  assert.ok(csv.includes("day-shift-0911"));
  assert.equal(csv.includes("RES-PAY-C2-01"), false);
  assert.equal(csv.split("\r\n").length, 6); // 表头 + 4 行 + 末尾空行
});

test("选定 10:20 核对时点后，同一名单显示部分追回、整改完成与补核依据及计入时点", () => {
  const { final, check620 } = buildWatch();
  const view = watchView(final, check620, LIST_A, CHECK_AT);
  assert.equal(view.at, 620);
  assert.equal(view.version, 34);
  assert.equal(view.denominator, 4);
  assert.deepEqual(view.rows.map((row) => row.id), ["C0001", "C0002", "C0003", "C0004"]);

  const c1 = rowOf(view, "C0001");
  const verify1 = obligation(c1, "remedy-verify");
  assert.equal(verify1.state, "done");
  assert.equal(verify1.basis.minute, 610);
  assert.match(verify1.basis.title, /VER-C1-01/);
  assert.equal(c1.complete, true);

  const c2 = rowOf(view, "C0002");
  const collect2 = obligation(c2, "rescue-collect");
  assert.equal(collect2.state, "partial");
  assert.equal(collect2.received, 2000);
  assert.equal(collect2.balance, 3000);
  assert.equal(collect2.basis.reference, "RES-PAY-C2-01");
  assert.equal(collect2.basis.minute, 605);
  assert.equal(c2.complete, false);
  assert.match(c2.basisText, /RES-PAY-C2-01.*计入 10:05/);

  const c3 = rowOf(view, "C0003");
  const verify3 = obligation(c3, "remedy-verify");
  assert.equal(verify3.state, "done");
  assert.equal(verify3.basis.minute, 620);
  assert.match(verify3.basis.title, /VER-C3-01/);
  assert.equal(c3.complete, true);

  const c4 = rowOf(view, "C0004");
  const assess4 = obligation(c4, "rescue-assess");
  assert.equal(assess4.state, "done");
  assert.equal(assess4.basis.reference, "RES-C4-88");
  assert.equal(assess4.basis.minute, 608);
  assert.equal(c4.complete, true); // 冻结时唯一欠项（救援核定）已在 608 补齐
  assert.equal(obligation(c4, "rescue-collect"), undefined); // 冻结时救援尚未核定，不预设回收欠项

  assert.equal(view.summary.complete, 3); // C0001、C0003 整改复查完成；C0004 补核完成
  assert.equal(view.summary.partial, 1); // C0002 救援部分到账且整改仍在跟踪
  assert.equal(view.summary.rescueReceived, 9200 + 3000 + 2000); // C1/C3 冻结前已结清 + C2 部分

  const csv = exportWatchCsv(view);
  assert.ok(csv.includes("RES-PAY-C2-01"));
  assert.ok(csv.includes("VER-C3-01"));
  assert.ok(csv.includes('"10:20"'));
  for (const id of ["C0001", "C0002", "C0003", "C0004"]) assert.ok(csv.includes(id));
  assert.equal(csv.includes("C0005"), false);
});

test("后续新案只进全站总览，不进入任何旧名单；B 名单保留自己的交出基线", () => {
  const { final, freezeB } = buildWatch();
  assert.equal(final.cases.C0005.stage, "signal");
  assert.equal(Object.keys(final.cases).length, 5);
  const viewA = watchView(final, final, LIST_A);
  assert.deepEqual(viewA.rows.map((row) => row.id), ["C0001", "C0002", "C0003", "C0004"]);
  assert.equal(rowOf(viewA, "C0001").stage, "closed");
  assert.equal(obligation(rowOf(viewA, "C0001"), "close"), undefined); // A 交出时 C1 尚在整改阶段
  const viewB = watchView(final, freezeB, LIST_B);
  assert.equal(viewB.frozen.minute, 630);
  const c1b = rowOf(viewB, "C0001");
  assert.equal(c1b.handedComplete, true);
  assert.match(c1b.basisText, /原清单交出时已处于「已闭环」/);
  const c2b = rowOf(viewB, "C0002");
  assert.equal(obligation(c2b, "rescue-collect").received, 2000); // B 的原记录已含部分到账
});

test("HTTP 名单、时点视图、原号上下文与 CSV 同口径并拒绝非法时点", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mountain-watch-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = createApp(root);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  await seedWatchHttp(base);

  const lists = await (await fetch(base + "/api/watch-lists")).json();
  assert.deepEqual(lists.lists.map((item) => item.name), [LIST_A, LIST_B]);

  const at620 = await (await fetch(`${base}/api/watch?name=${LIST_A}&at=${CHECK_AT}`)).json();
  assert.equal(at620.denominator, 4);
  assert.deepEqual(at620.rows.map((row) => row.id), lists.lists[0].ids);

  const caseResponse = await fetch(`${base}/api/case?id=C0002&list=${LIST_A}&at=${CHECK_AT}`);
  assert.equal(caseResponse.status, 200);
  const caseData = await caseResponse.json();
  assert.equal(caseData.revision, 34);
  assert.equal(caseData.watch.at, 620);
  assert.deepEqual(caseData.watchRow, rowOf(at620, "C0002"));
  assert.equal(caseData.evidence[0].body, undefined);

  const csvResponse = await fetch(`${base}/api/watch.csv?name=${LIST_A}&at=${CHECK_AT}`);
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get("content-disposition"), /mountain-watch-day-shift-0911\.csv/);
  const csvBuffer = Buffer.from(await csvResponse.arrayBuffer());
  const csvBytes = [...csvBuffer.slice(0, 3)];
  const csvText = csvBuffer.toString("utf8");
  assert.ok(csvBytes[0] === 239 && csvBytes[1] === 187 && csvBytes[2] === 191);
  for (const id of ["C0001", "C0002", "C0003", "C0004"]) assert.ok(csvText.includes(id));
  assert.equal(csvText.includes("C0005"), false);

  const missing = await fetch(`${base}/api/watch?name=not-found&at=620`);
  assert.equal(missing.status, 404);
  const badAt = await fetch(`${base}/api/watch?name=${LIST_A}&at=9999`);
  assert.equal(badAt.status, 422);
  const badAtText = await fetch(`${base}/api/watch?name=${LIST_A}&at=abc`);
  assert.equal(badAtText.status, 422);
});
