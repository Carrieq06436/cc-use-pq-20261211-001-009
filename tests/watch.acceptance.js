import assert from "node:assert/strict";
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build } from "../lab/build.js";
import { createApp } from "../casework/server.js";
import { session } from "./browser-profile.js";
import {
  LIST_A,
  LIST_B,
  CHECK_AT,
  FREEZE_A_MINUTE,
  FREEZE_B_MINUTE,
  seedWatchHttp,
} from "./watch-scenario.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const reportPath = resolve(root, "lab/watch-request-report.json");
const exportDir = resolve(root, "lab/exports");
const BUDGET_LIMIT = 15 * 1024;
const checks = [];
function verify(name, condition, detail = {}) {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail });
  if (!ok) throw new Error("验收断言失败：" + name + " " + JSON.stringify(detail).slice(0, 400));
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function renderReportMd(report) {
  const c = report.comparison ?? {};
  const lines = [
    "# 督办名单固定移动慢网核对报告",
    "",
    `- 运行结果：${report.ok ? "全部通过" : "失败"}（${report.checks?.length ?? 0} 项断言）`,
    `- 生成时间：${report.generatedAt}`,
    `- 网络画像：${report.network?.profile}；视口 ${report.network?.viewport?.width}×${report.network?.viewport?.height}，CPU×${report.network?.cpuThrottlingRate}，RTT ${report.network?.latencyMs}ms，下行 ${report.network?.downloadThroughputBytesPerSecond} B/s`,
    `- 首次名单可选时脚本正文：**${report.scriptBudget?.kiB} KiB / 上限 15 KiB**（${report.scriptBudget?.total} 字节，${report.scriptBudget?.files?.map((f) => f.path.split("/").pop() + "=" + f.bytes + "B").join("，")}）`,
    "",
    "## 三类实际请求对比",
    "",
    "| 场景 | 实际请求 | 状态 | 范围结论 |",
    "| --- | --- | --- | --- |",
    `| 原始交出清单 | \`${c.originalList?.request?.path}\` | ${c.originalList?.request?.status} | 批次 v${c.originalList?.response?.version} @${c.originalList?.response?.minute}，分母 ${c.originalList?.response?.count}：${(c.originalList?.response?.ids ?? []).join("、")}；指纹 ${(c.originalList?.response?.fingerprint ?? "").slice(0, 16)}… |`,
    `| 原名单@冻结时点 | \`${c.originalAtFreezeWatch?.request?.path}\` | ${c.originalAtFreezeWatch?.request?.status} | v${c.originalAtFreezeWatch?.summary?.version}，分母 ${c.originalAtFreezeWatch?.summary?.denominator}，救援已追回 ${c.originalAtFreezeWatch?.summary?.rescueReceived}（后续到账未计入） |`,
    `| 原名单@10:20 核对时点 | \`${c.progressToCheck?.request?.path}\` | ${c.progressToCheck?.request?.status} | v${c.progressToCheck?.response?.version}，分母 ${c.progressToCheck?.response?.denominator}；整案完成 ${c.progressToCheck?.response?.summary?.complete}，部分进展 ${c.progressToCheck?.response?.summary?.partial} |`,
    `| 同日全站变化 | \`${c.sameDaySiteWide?.dashboardRequest?.path}\` + \`${c.sameDaySiteWide?.searchRequest?.path}\` | ${c.sameDaySiteWide?.dashboardRequest?.status}/${c.sameDaySiteWide?.searchRequest?.status} | 全站 ${c.sameDaySiteWide?.dashboard?.total} 件：${(c.sameDaySiteWide?.casesIds ?? []).join("、")}；新案 C0005 不在名单分母 |`,
    "",
    "## 范围不变量",
    "",
    ...Object.entries(c.invariants ?? {}).map(([key, value]) => `- \`${key}\`：${JSON.stringify(value)}`),
    "",
    "## 断言明细",
    "",
    "| 结果 | 断言 |",
    "| --- | --- |",
    ...(report.checks ?? []).map((check) => `| ${check.ok ? "✅" : "❌"} | ${check.name} |`),
    "",
    "## 导出 CSV",
    "",
    ...(report.exports ?? []).map((file) => `- \`${file.file}\`（${file.suggested}，${file.bytes} 字节，名单 ${file.list} @${file.at}）`),
    "",
    "## 浏览器实际 API 请求顺序（固定慢网）",
    "",
    "| # | 方法 | 状态 | 请求 |",
    "| --- | --- | --- | --- |",
    ...(report.browserRequestLog ?? [])
      .filter((row) => row.path.startsWith("/api/"))
      .map((row, index) => `| ${index + 1} | ${row.method} | ${row.status}${row.download ? "（下载接管）" : row.failed ? " " + row.failed : ""} | \`${row.path}\` |`),
    "",
  ];
  return lines.join("\n");
}

async function startServer() {
  await build(resolve(root, "dist"));
  const server = createApp(resolve(root, "dist", "split"), ":memory:");
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, url: "http://127.0.0.1:" + server.address().port, port: server.address().port };
}

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const started = await startServer();
const { server, url, port } = started;
let mobile;
const requestLog = [];
const requestMap = new Map();
const exports_ = [];
const comparison = {};
let budget = null;
try {
  const seededRevision = await seedWatchHttp(url);
  verify("时间线播种到第 39 版", seededRevision === 39, { seededRevision });

  mobile = await session(browser, true); // 仓库固定移动慢网画像：390×844 触屏、CPU×3、85ms、230KB/s
  const page = mobile.page;
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.host !== `127.0.0.1:${port}`) return;
    const entry = { method: req.method(), path: u.pathname + u.search, type: req.resourceType(), status: null, failed: null };
    requestLog.push(entry);
    requestMap.set(req, entry);
  });
  page.on("response", (res) => {
    const entry = requestMap.get(res.request());
    if (entry) entry.status = res.status();
  });
  page.on("requestfailed", (req) => {
    const entry = requestMap.get(req);
    if (!entry) return;
    // 附件下载由浏览器下载管理器接管，文档式请求中止是 Playwright download 的正常表现。
    if (entry.path.startsWith("/api/watch.csv")) {
      entry.download = true;
      return;
    }
    entry.failed = req.failure()?.errorText ?? "failed";
  });

  // 阶段一：固定移动慢网实际冷开，到名单首次可选时计量脚本正文。
  await mobile.step(
    "移动慢网冷开督办名单到首次可选",
    async (p) => {
      await p.goto(url + "/watch", { waitUntil: "domcontentloaded" });
      const listSelect = p.getByLabel("督办名单");
      await listSelect.waitFor({ state: "visible" });
      await p.waitForFunction(() => {
        const s = document.querySelector('select[name="watchList"]');
        return s && !s.disabled && s.options.length === 2;
      }, null, { timeout: 20000 });
      budget = await p.evaluate((limit) => {
        const files = performance
          .getEntriesByType("resource")
          .filter((row) => new URL(row.name).pathname.startsWith("/js/"))
          .map((row) => ({ path: new URL(row.name).pathname, bytes: row.encodedBodySize, wire: row.transferSize }));
        const total = files.reduce((sum, row) => sum + row.bytes, 0);
        return { files, total, limit, kiB: Number((total / 1024).toFixed(3)), ok: total <= limit };
      }, BUDGET_LIMIT);
    },
    { navigation: true },
  );
  const openOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  verify("首次可选名单时脚本正文不超过 15 KiB", budget.ok, budget);
  verify("关键路径仅含入口与名单壳两个脚本", budget.files.length === 2, budget.files);
  verify("冷开步骤无横向溢出", openOverflow === false, { openOverflow });
  verify("名单可选前未请求证据", requestLog.every((row) => !row.path.startsWith("/api/evidence")), {
    evidenceBeforeSelect: requestLog.filter((row) => row.path.startsWith("/api/evidence")),
  });

  const listSelect = page.getByLabel("督办名单");
  const atSelect = page.getByLabel("核对时点");
  await page.getByRole("table", { name: /名单进展/ }).waitFor({ timeout: 20000 });
  const mainTable = page.getByRole("table", { name: /名单进展/ });
  verify("首屏名单固定四行", (await mainTable.locator("tbody tr").count()) === 4);
  verify("默认选中 A 班名单", await listSelect.inputValue() === LIST_A);

  // 阶段二：回到冻结时点 —— 原始名单口径；并打开 /api/freeze 查验原来交出的清单。
  const freezeWatchP = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/watch" && r.url().includes(`name=${LIST_A}`) && r.url().includes(`at=${FREEZE_A_MINUTE}`),
  );
  await atSelect.selectOption({ value: String(FREEZE_A_MINUTE) });
  const freezeWatch = await (await freezeWatchP).json();
  comparison.originalAtFreezeWatch = {
    request: requestLog.find((row) => row.path.includes("/api/watch?") && row.path.includes(`at=${FREEZE_A_MINUTE}`)),
    summary: { at: freezeWatch.at, version: freezeWatch.version, denominator: freezeWatch.denominator, ids: freezeWatch.rows.map((r) => r.id), rescueReceived: freezeWatch.summary.rescueReceived },
  };
  const c2Freeze = freezeWatch.rows.find((r) => r.id === "C0002");
  verify("冻结时点 C0002 救援追回仍为未发生", c2Freeze.owed.find((o) => o.key === "rescue-collect").state === "open"
    && c2Freeze.basisText.includes("RES-PAY-C2-01") === false);
  verify("冻结时点救援已追回仅含冻结前两笔", freezeWatch.summary.rescueReceived === 12200, { received: freezeWatch.summary.rescueReceived });

  const freezeArtifactP = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/freeze" && r.url().includes(LIST_A));
  await page.getByRole("button", { name: "查验原始交出清单" }).click();
  const freezeArtifact = await (await freezeArtifactP).json();
  await page.getByText("与核对视图原记录逐字一致").waitFor({ timeout: 15000 });
  comparison.originalList = {
    request: requestLog.find((row) => row.path.startsWith("/api/freeze?") && row.path.includes(LIST_A)),
    response: { name: freezeArtifact.name, version: freezeArtifact.version, minute: freezeArtifact.minute, count: freezeArtifact.records.length, ids: freezeArtifact.records.map((r) => r.id), fingerprint: freezeWatch.frozen.fingerprint },
  };
  verify("原交出清单为 4 件且与核对视图原记录逐字一致",
    freezeArtifact.records.length === 4
    && JSON.stringify(freezeArtifact.records) === JSON.stringify(freezeWatch.frozen.records)
    && freezeArtifact.version === 28 && freezeArtifact.minute === 560);

  // 阶段三：选定 10:20 核对时点 —— 原名单到后续时点的完成情况。
  const checkP = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/watch" && r.url().includes(`name=${LIST_A}`) && r.url().includes(`at=${CHECK_AT}`),
  );
  await atSelect.selectOption({ value: String(CHECK_AT) });
  const checkView = await (await checkP).json();
  await mainTable.getByText("RES-PAY-C2-01").first().waitFor({ timeout: 15000 });
  for (const text of ["VER-C1-01", "VER-C3-01", "RES-C4-88", "10:10", "10:20", "10:05"]) {
    await mainTable.getByText(text).first().waitFor({ timeout: 10000 });
  }
  const checkTableText = await mainTable.innerText();
  verify("核对时点表仍为原四个原号且不含新案 C0005",
    ["C0001", "C0002", "C0003", "C0004"].every((id) => checkTableText.includes(id)) && !checkTableText.includes("C0005"));
  const c2Check = checkView.rows.find((r) => r.id === "C0002");
  const collect = c2Check.owed.find((o) => o.key === "rescue-collect");
  verify("C0002 部分追回 2000/5000，依据凭据与计入时点齐备",
    collect.state === "partial" && collect.received === 2000 && collect.balance === 3000
    && collect.basis.reference === "RES-PAY-C2-01" && collect.basis.minute === 605);
  verify("C0001/C0003 整改复查在 610/620 计入完成",
    checkView.rows.find((r) => r.id === "C0001").owed.find((o) => o.key === "remedy-verify").basis.minute === 610
    && checkView.rows.find((r) => r.id === "C0003").owed.find((o) => o.key === "remedy-verify").basis.minute === 620);
  verify("分母在后续时点保持 4", checkView.denominator === 4 && checkView.rows.length === 4);
  comparison.progressToCheck = {
    request: requestLog.find((row) => row.path.includes("/api/watch?") && row.path.includes(`at=${CHECK_AT}`) && row.path.includes(LIST_A)),
    response: {
      at: checkView.at, version: checkView.version, denominator: checkView.denominator,
      rows: checkView.rows.map((r) => ({ id: r.id, stage: r.stage, complete: r.complete, states: r.owed.map((o) => ({ key: o.key, state: o.state })), bases: r.bases.map((b) => ({ title: b.title, minute: b.minute })) })),
      summary: checkView.summary,
    },
  };

  // 阶段四：通过真实下载链接导出 A@620 CSV，并落盘留证。
  const downloadA = page.waitForEvent("download");
  await page.getByRole("link", { name: "导出名单 CSV" }).click();
  const dlA = await downloadA;
  const suggestedA = dlA.suggestedFilename();
  const csvABuf = await readFile(await dlA.path());
  await mkdir(exportDir, { recursive: true });
  await writeFile(resolve(exportDir, `${LIST_A}-at${CHECK_AT}.csv`), csvABuf);
  const csvAText = csvABuf.toString("utf8");
  exports_.push({ list: LIST_A, at: CHECK_AT, suggested: suggestedA, file: `lab/exports/${LIST_A}-at${CHECK_AT}.csv`, bytes: csvABuf.length });
  verify("A 名单 CSV 下载文件名与内容同口径",
    /mountain-watch-day-shift-0911\.csv/.test(suggestedA)
    && csvABuf[0] === 0xef && csvABuf[1] === 0xbb && csvABuf[2] === 0xbf
    && ["C0001", "C0002", "C0003", "C0004", "RES-PAY-C2-01", "VER-C3-01"].every((token) => csvAText.includes(token))
    && !csvAText.includes("C0005"));

  // 阶段五：旧名单 A 的 C0002 明细请求被人为放慢；等待在途时立刻切换到 B 名单，
  // 验证旧请求返回后不能覆盖新名单面板（代次守卫 + cancel）。
  let raceSeen;
  const raceRequestArrived = new Promise((resolve) => { raceSeen = resolve; });
  await page.route(/\/api\/case\?/, async (route) => {
    const u = new URL(route.request().url());
    if (u.search.includes(`list=${LIST_A}`) && u.search.includes("id=C0002")) {
      raceSeen(route.request());
      await sleep(1700);
      try { await route.continue(); } catch { /* 客户端已代次作废 */ }
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "选定 C0002" }).click();
  await raceRequestArrived;
  await listSelect.selectOption({ value: LIST_B });
  const bViewP = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/watch" && r.url().includes(`name=${LIST_B}`),
  );
  const bDefault = await (await bViewP).json();
  verify("已切换到 B 名单", await listSelect.inputValue() === LIST_B && bDefault.name === LIST_B);
  await sleep(2600); // 超过被放慢的明细响应时间，确保旧结果有机会落盘
  const staleContexts = await page.locator("[data-context^='day-shift-0911']").count();
  const detailPanelText = await page.locator("section", { has: page.getByRole("heading", { name: "选定案号的原号与证据" }) }).innerText();
  verify("A 名单在途明细未覆盖刚切换的 B 名单",
    staleContexts === 0 && detailPanelText.includes("选定名单内案号后") && !detailPanelText.includes("原号 C0002 · 名单内进展"),
    { staleContexts, detailPanelHead: detailPanelText.slice(0, 120) });
  const racedEntry = requestLog.filter((row) => row.path.startsWith("/api/case?") && row.path.includes("C0002")).at(-1);
  verify("被放慢的旧明细请求确实发出且最终完成", Boolean(racedEntry) && racedEntry.status === 200, { racedEntry });
  await page.unroute(/\/api\/case\?/).catch(() => page.unroute());

  // 阶段六：在 B 名单选定冻结时点 630，再选定 C0003 —— 原号与证据目录均在选定后才请求。
  const bFreezeP = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/watch" && r.url().includes(`name=${LIST_B}`) && r.url().includes(`at=${FREEZE_B_MINUTE}`),
  );
  await atSelect.selectOption({ value: String(FREEZE_B_MINUTE) });
  const bFreezeView = await (await bFreezeP).json();
  await page.getByRole("table", { name: /名单进展/ }).waitFor();
  const c1b = bFreezeView.rows.find((r) => r.id === "C0001");
  verify("B 名单保留自己的交出基线（C0001 交出时已闭环）", c1b.handedComplete === true && c1b.basisText.includes("已闭环") && bFreezeView.frozen.version === 36);

  const evidenceBeforePick = requestLog.filter((row) => row.path.startsWith("/api/evidence")).length;
  await page.getByRole("button", { name: "选定 C0003" }).click();
  await page.getByRole("heading", { name: /^C0003 · / }).waitFor({ timeout: 15000 });
  await page.getByRole("heading", { name: /原号后续办理证据/ }).waitFor({ timeout: 15000 });
  const caseBEntry = requestLog.find((row) => row.path.startsWith("/api/case?") && row.path.includes(`id=C0003`) && row.path.includes(LIST_B));
  const evidenceBEntry = requestLog.find((row) => row.path.startsWith("/api/evidence?") && row.path.includes("id=C0003"));
  verify("选定事项后才取原号，随后才取证据目录",
    Boolean(caseBEntry) && Boolean(evidenceBEntry)
    && requestLog.indexOf(caseBEntry) < requestLog.indexOf(evidenceBEntry)
    && evidenceBeforePick === 0,
    { casePath: caseBEntry?.path, evidencePath: evidenceBEntry?.path, evidenceBeforePick });
  const bodyP = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/evidence-body");
  await page.getByRole("button", { name: "展开 标识巡检摘要" }).click();
  await (await bodyP).json();
  await page.getByText("冷杉坡警示标识倒伏需扶正").waitFor({ timeout: 15000 });
  verify("证据正文仅在主动展开后读取", requestLog.some((row) => row.path.startsWith("/api/evidence-body")));

  // 原号页面携带同一名单与时点上下文，口径一致。
  const caseLink = page.getByRole("link", { name: "在原号页面打开完整事件" });
  const expectedCaseHref = `/case?id=C0003&list=${LIST_B}&at=${FREEZE_B_MINUTE}`;
  verify("原号链接携带名单与时点", (await caseLink.getAttribute("href")) === expectedCaseHref);
  await Promise.all([page.waitForURL(/\/case\?/), caseLink.click()]);
  await page.getByRole("heading", { name: "C0003 · 监督复核" }).waitFor({ timeout: 15000 });
  await page.getByText("督办名单内进展 · night-shift-0911").waitFor();
  await page.getByText("核对时点 10:30 · 第 37 版").waitFor();
  const bCasePanel = await page.locator("section", { has: page.getByRole("heading", { name: "督办名单内进展 · night-shift-0911" }) }).innerText();
  verify("B@630 原号页口径与 B 名单一致（C3 整改已在交出前通过，余监督闭环未办）",
    bCasePanel.includes("监督闭环") && bCasePanel.includes("未完成") && !bCasePanel.includes("VER-C3-01"));
  verify("原号页面提供返回名单链接且未主动泄露证据正文",
    await page.getByText("返回督办名单").count() === 1
    && (await page.getByText("冷杉坡警示标识倒伏需扶正").count()) === 0);

  // 主核对时点 A@620 的原号页面必须与总览表、CSV 同一进展口径（含 VER-C3-01 依据）。
  await page.goto(url + `/case?id=C0003&list=${LIST_A}&at=${CHECK_AT}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "C0003 · 监督复核" }).waitFor({ timeout: 15000 });
  await page.getByText("督办名单内进展 · day-shift-0911").waitFor();
  await page.getByText("核对时点 10:20 · 第 34 版").waitFor();
  await page.getByText("冷杉坡整改复查通过，依据 VER-C3-01").first().waitFor({ timeout: 15000 });
  verify("A@620 原号页面与名单总览同口径呈现完成依据与计入时点", true);

  // 回到 B@630 并真实导出第二份 CSV。
  await page.goto(url + `/watch?name=${LIST_B}&at=${FREEZE_B_MINUTE}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("table", { name: /名单进展/ }).waitFor({ timeout: 20000 });
  const downloadB = page.waitForEvent("download");
  await page.getByRole("link", { name: "导出名单 CSV" }).click();
  const dlB = await downloadB;
  const suggestedB = dlB.suggestedFilename();
  const csvBBuf = await readFile(await dlB.path());
  await writeFile(resolve(exportDir, `${LIST_B}-at${FREEZE_B_MINUTE}.csv`), csvBBuf);
  const csvBText = csvBBuf.toString("utf8");
  exports_.push({ list: LIST_B, at: FREEZE_B_MINUTE, suggested: suggestedB, file: `lab/exports/${LIST_B}-at${FREEZE_B_MINUTE}.csv`, bytes: csvBBuf.length });
  verify("B 名单 CSV 导出且保持 B 自己的交出基线与固定四案",
    /mountain-watch-night-shift-0911\.csv/.test(suggestedB)
    && csvBText.includes("原清单交出时已处于「已闭环」")
    && csvBText.includes('"2000"') // C0002 在 B 冻结前已部分追回 2000
    && csvBText.includes("监督复核") && csvBText.includes("已闭环")
    && ["C0001", "C0002", "C0003", "C0004"].every((id) => csvBText.includes(id))
    && !csvBText.includes("C0005"));

  // 阶段七：同日全站变化 —— 运营总览与筛选检索都应看到新接收的 C0005，且它不在名单分母。
  const dashP = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/dashboard");
  await page.goto(url + "/", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "运营总览" }).waitFor({ timeout: 20000 });
  const dashboard = await (await dashP).json();
  comparison.sameDaySiteWide = {
    dashboardRequest: requestLog.find((row) => row.path === "/api/dashboard"),
    dashboard: { total: dashboard.total, minute: dashboard.minute, revision: dashboard.revision, byStage: dashboard.byStage },
    searchRequest: null,
    casesIds: (await (await fetch(url + "/api/cases")).json()).cases.map((c) => c.id),
  };
  verify("同日全站总览总数为 5，含新接收 C0005", dashboard.total === 5 && comparison.sameDaySiteWide.casesIds.includes("C0005"), { total: dashboard.total });
  await page.getByRole("button", { name: "按条件筛选案卷" }).click();
  await page.getByRole("table", { name: "筛选结果" }).waitFor({ timeout: 15000 });
  await page.getByText("C0005").first().waitFor({ timeout: 15000 });
  comparison.sameDaySiteWide.searchRequest = requestLog.filter((row) => row.path.startsWith("/api/search")).at(-1);

  const overflowNow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  verify("全站总览移动视口无横向溢出", overflowNow);

  const profile = await mobile.finish();
  verify("移动会话无页面错误", profile.errors.length === 0, { errors: profile.errors });
  verify("记录的冷开步骤无横向溢出", profile.steps.every((step) => !step.overflow), {
    steps: profile.steps.map((step) => ({ title: step.title, overflow: step.overflow, ms: step.ms })),
  });

  // Node 侧再取三份口径做静态同口径比对，形成“实际请求对比”结论。
  const nodeGet = async (path) => (await fetch(url + "/api/" + path)).json();
  const nodeFreeze = await nodeGet(`freeze?name=${LIST_A}`);
  const nodeCheck = await nodeGet(`watch?name=${LIST_A}&at=${CHECK_AT}`);
  const nodeCases = await nodeGet("cases");
  comparison.invariants = {
    freezeIds: nodeFreeze.records.map((r) => r.id),
    checkIds: nodeCheck.rows.map((r) => r.id),
    siteIds: nodeCases.cases.map((c) => c.id),
    denominatorConstant: JSON.stringify(nodeFreeze.records.map((r) => r.id)) === JSON.stringify(nodeCheck.rows.map((r) => r.id)),
    newCaseOnlyOnSite: nodeCases.cases.some((c) => c.id === "C0005") && !nodeCheck.rows.some((r) => r.id === "C0005"),
    laterReceiptAbsentAtFreezePoint: !(await nodeGet(`watch?name=${LIST_A}&at=${FREEZE_A_MINUTE}`)).rows
      .find((r) => r.id === "C0002").basisText.includes("RES-PAY-C2-01"),
  };
  // CSV 口径用原始文本解析案号列（第 7 列）再比对。
  const csvNode = await (await fetch(`${url}/api/watch.csv?name=${LIST_A}&at=${CHECK_AT}`)).text();
  const csvIds = [...csvNode.split("\r\n").slice(1, 5)].map((line) => line.split(",")[6].replaceAll('"', ""));
  comparison.invariants.csvIds = csvIds;
  comparison.invariants.csvMatchesWatch = JSON.stringify(csvIds) === JSON.stringify(nodeCheck.rows.map((r) => r.id));
  verify("三类请求的范围不变量全部成立",
    comparison.invariants.denominatorConstant
    && comparison.invariants.newCaseOnlyOnSite
    && comparison.invariants.laterReceiptAbsentAtFreezePoint
    && comparison.invariants.csvMatchesWatch,
    comparison.invariants);

  const report = {
    ok: true,
    title: "督办名单固定移动慢网核对验收报告",
    generatedAt: new Date().toISOString(),
    network: {
      profile: "tests/browser-profile.js::session(browser,true) 固定移动慢网",
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
      cpuThrottlingRate: 3, latencyMs: 85, downloadThroughputBytesPerSecond: 230000, uploadThroughputBytesPerSecond: 90000,
    },
    scriptBudget: budget,
    checks,
    exports: exports_,
    comparison,
    browserRequestLog: requestLog,
    profileSteps: profile.steps.map((step) => ({
      title: step.title,
      ms: step.ms,
      overflow: step.overflow,
      cls: step.cls,
      scripts: { count: step.scripts.count, bytes: step.scripts.bytes, wire: step.scripts.wire, rows: step.scripts.rows },
      api: { count: step.api.count, bytes: step.api.bytes },
    })),
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  const mdPath = reportPath.replace(/\.json$/, ".md");
  await writeFile(mdPath, renderReportMd(report));
  console.log(JSON.stringify({
    ok: true,
    report: reportPath,
    markdown: mdPath,
    scriptBudgetKiB: budget.kiB,
    budgetLimitKiB: 15,
    checks: checks.length,
    requests: requestLog.length,
    exports: exports_,
    invariants: comparison.invariants,
  }, null, 2));
} catch (error) {
  const report = {
    ok: false,
    generatedAt: new Date().toISOString(),
    error: String(error?.stack || error),
    scriptBudget: budget,
    checks,
    exports: exports_,
    comparison,
    browserRequestLog: requestLog,
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n").catch(() => {});
  console.error("WATCH ACCEPTANCE FAILED\n", error?.stack || error);
  process.exitCode = 1;
} finally {
  await mobile?.close().catch(() => {});
  await browser.close().catch(() => {});
  await new Promise((done) => server.close(done));
}
