# 督办名单固定移动慢网核对报告

- 运行结果：全部通过（31 项断言）
- 生成时间：2026-12-11T02:15:00.846Z
- 网络画像：tests/browser-profile.js::session(browser,true) 固定移动慢网；视口 390×844，CPU×3，RTT 85ms，下行 230000 B/s
- 首次名单可选时脚本正文：**14.548 KiB / 上限 15 KiB**（14897 字节，case-d94542a7.js=8601B，watch-f80bc9ca.js=6296B）

## 三类实际请求对比

| 场景 | 实际请求 | 状态 | 范围结论 |
| --- | --- | --- | --- |
| 原始交出清单 | `/api/freeze?name=day-shift-0911` | 200 | 批次 v28 @560，分母 4：C0001、C0002、C0003、C0004；指纹 e89164fcb4fcf8e2… |
| 原名单@冻结时点 | `/api/watch?name=day-shift-0911&at=560` | 200 | v29，分母 4，救援已追回 12200（后续到账未计入） |
| 原名单@10:20 核对时点 | `/api/watch?name=day-shift-0911&at=620` | 200 | v34，分母 4；整案完成 3，部分进展 1 |
| 同日全站变化 | `/api/dashboard` + `/api/search?size=6&after=0` | 200/200 | 全站 5 件：C0005、C0004、C0003、C0002、C0001；新案 C0005 不在名单分母 |

## 范围不变量

- `freezeIds`：["C0001","C0002","C0003","C0004"]
- `checkIds`：["C0001","C0002","C0003","C0004"]
- `siteIds`：["C0005","C0004","C0003","C0002","C0001"]
- `denominatorConstant`：true
- `newCaseOnlyOnSite`：true
- `laterReceiptAbsentAtFreezePoint`：true
- `csvIds`：["C0001","C0002","C0003","C0004"]
- `csvMatchesWatch`：true

## 断言明细

| 结果 | 断言 |
| --- | --- |
| ✅ | 时间线播种到第 39 版 |
| ✅ | 首次可选名单时脚本正文不超过 15 KiB |
| ✅ | 关键路径仅含入口与名单壳两个脚本 |
| ✅ | 冷开步骤无横向溢出 |
| ✅ | 名单可选前未请求证据 |
| ✅ | 首屏名单固定四行 |
| ✅ | 默认选中 A 班名单 |
| ✅ | 冻结时点 C0002 救援追回仍为未发生 |
| ✅ | 冻结时点救援已追回仅含冻结前两笔 |
| ✅ | 原交出清单为 4 件且与核对视图原记录逐字一致 |
| ✅ | 核对时点表仍为原四个原号且不含新案 C0005 |
| ✅ | C0002 部分追回 2000/5000，依据凭据与计入时点齐备 |
| ✅ | C0001/C0003 整改复查在 610/620 计入完成 |
| ✅ | 分母在后续时点保持 4 |
| ✅ | A 名单 CSV 下载文件名与内容同口径 |
| ✅ | 已切换到 B 名单 |
| ✅ | A 名单在途明细未覆盖刚切换的 B 名单 |
| ✅ | 被放慢的旧明细请求确实发出且最终完成 |
| ✅ | B 名单保留自己的交出基线（C0001 交出时已闭环） |
| ✅ | 选定事项后才取原号，随后才取证据目录 |
| ✅ | 证据正文仅在主动展开后读取 |
| ✅ | 原号链接携带名单与时点 |
| ✅ | B@630 原号页口径与 B 名单一致（C3 整改已在交出前通过，余监督闭环未办） |
| ✅ | 原号页面提供返回名单链接且未主动泄露证据正文 |
| ✅ | A@620 原号页面与名单总览同口径呈现完成依据与计入时点 |
| ✅ | B 名单 CSV 导出且保持 B 自己的交出基线与固定四案 |
| ✅ | 同日全站总览总数为 5，含新接收 C0005 |
| ✅ | 全站总览移动视口无横向溢出 |
| ✅ | 移动会话无页面错误 |
| ✅ | 记录的冷开步骤无横向溢出 |
| ✅ | 三类请求的范围不变量全部成立 |

## 导出 CSV

- `lab/exports/day-shift-0911-at620.csv`（mountain-watch-day-shift-0911.csv，1330 字节，名单 day-shift-0911 @620）
- `lab/exports/night-shift-0911-at630.csv`（mountain-watch-night-shift-0911.csv，1164 字节，名单 night-shift-0911 @630）

## 浏览器实际 API 请求顺序（固定慢网）

| # | 方法 | 状态 | 请求 |
| --- | --- | --- | --- |
| 1 | GET | 200 | `/api/watch-lists` |
| 2 | GET | 200 | `/api/watch?name=day-shift-0911&at=650` |
| 3 | GET | 200 | `/api/watch?name=day-shift-0911&at=560` |
| 4 | GET | 200 | `/api/freeze?name=day-shift-0911` |
| 5 | GET | 200 | `/api/watch?name=day-shift-0911&at=620` |
| 6 | GET | 200（下载接管） | `/api/watch.csv?name=day-shift-0911&at=620` |
| 7 | GET | 200 | `/api/case?id=C0002&list=day-shift-0911&at=620` |
| 8 | GET | 200 | `/api/watch?name=night-shift-0911&at=650` |
| 9 | GET | 200 | `/api/watch?name=night-shift-0911&at=630` |
| 10 | GET | 200 | `/api/case?id=C0003&list=night-shift-0911&at=630` |
| 11 | GET | 200 | `/api/evidence?id=C0003&version=37&size=20` |
| 12 | GET | 200 | `/api/evidence-body?id=C0003&evidence=E0003&version=37` |
| 13 | GET | 200 | `/api/case?id=C0003&list=night-shift-0911&at=630` |
| 14 | GET | 200 | `/api/case?id=C0003&list=day-shift-0911&at=620` |
| 15 | GET | 200 | `/api/watch-lists` |
| 16 | GET | 200 | `/api/watch?name=night-shift-0911&at=630` |
| 17 | GET | 200（下载接管） | `/api/watch.csv?name=night-shift-0911&at=630` |
| 18 | GET | 200 | `/api/dashboard` |
| 19 | GET | 200 | `/api/search?size=6&after=0` |
