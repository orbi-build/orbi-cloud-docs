// Regenerates the screenshots used by orbi-build/orbi-cloud-docs.
//
// They are captured against the local e2e worker and its fixture tenants, the
// same way the e2e suite runs, so no real customer data ever appears in them.
// Run `npm run dev:e2e` in another terminal first, then:
//
//   node docs-shots.mjs [--out DIR] [--locale zh|en] [--only NAME,NAME]
//
// The defaults write English shots into ../orbi-cloud-docs/images, which is
// Chinese pages use images/zh; pass --locale zh and --out for that directory.
import { chromium } from "playwright";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createDocsMock, docsSqlSetup, DOCS_SQL_CLEANUP, reportEngineTrack } from "./e2e-docs-mock-local.mjs";

// The session cookie must be minted by the product's own code rather than a
// second implementation that could drift from it. src/session.ts uses
// extensionless TypeScript imports that bare node cannot resolve, so it is
// bundled through the esbuild already in node_modules — no new dependency.
async function loadSession() {
	const dir = await mkdtemp(join(tmpdir(), "docs-shots-"));
	const out = join(dir, "session.mjs");
	execFileSync("node_modules/.bin/esbuild", [
		"src/session.ts", "--bundle", "--format=esm", "--platform=node", `--outfile=${out}`,
	], { stdio: "pipe" });
	return import(out);
}

const BASE = "http://127.0.0.1:8787";
const SESSION_SECRET = "e2e-session-secret";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? fallback : args[i + 1];
};
const OUT = resolve(flag("out", "../orbi-cloud-docs/images"));
const LOCALE = flag("locale", "en");
const ONLY = flag("only", null)?.split(",").map((s) => s.trim());

// Translate sample data in the mock API response, before the product reads it.
// Product HTML, text and styles are never rewritten for a screenshot.
const ISSUE_TITLES_EN = {
	"交付任务一：修复登录页崩溃": "Fix the crash on the sign-in page",
	"交付任务二：新增导出功能": "Add CSV export to the reports page",
	"交付任务三：重构计费模块": "Refactor the billing module",
	"交付任务四：已手动关闭（标签残留 ai-ready）": "Closed by hand (ai-ready label left behind)",
	"交付任务五：修复后重新排队（UAT 双标签形状）": "Re-queued after a fix",
	"未打标任务：补充 API 文档": "Document the public API",
	"未打标任务：修复构建警告": "Fix the build warnings",
	"免费交付任务：已合并": "Free delivery, merged",
	"Orbi: 交付任务一": "Orbi: Fix the crash on the sign-in page",
};

// Write-a-request page (Issue #1827/#1828 UI). There is no draft in e2e/seed.sql,
// so the "draft with a question" shot inserts one for partner-e2e/demo right before
// the capture and removes it right after. The text is a made-up demo request in
// the shot's own language, the way a real draft follows the language it was asked in.
const DRAFT_FIXTURE = {
	zh: {
		request: "任务列表支持按时间排序",
		title: "任务列表支持按创建时间排序",
		reply: "我按最小理解写了草稿：在任务列表页顶部加一个排序切换，默认最新在前。有一处拿不准，先替你选了推荐项，见下面。",
		draft: [
			"## 想要什么",
			"在任务列表页顶部加一个排序切换：「最新在前」和「最早在前」，默认最新在前。",
			"",
			"## 做完以后用户能看到什么",
			"打开任务列表，顶部有排序切换；切换后列表马上按创建时间重新排列，刷新页面后仍是上次的选择。",
			"",
			"## 不在这次范围",
			"- 按其他字段排序",
			"- 分页方式的改动",
			"",
			"## 验收",
			"- 两种顺序各有一条测试，排列正确",
			"- 刷新后保持上次的选择",
		].join("\n"),
		questions: [{
			question: "排序选择记在哪里？",
			header: "记住选择",
			options: [
				{ label: "记在浏览器里 (Recommended)", description: "不用改后端；换一台设备会回到默认。" },
				{ label: "记在账户设置里", description: "换设备也保持，但要加一个后端字段。" },
			],
		}],
	},
	en: {
		request: "Let me sort the task list by date",
		title: "Sort the task list by creation date",
		reply: "I drafted the smallest reading of this: a sort toggle at the top of the task list, newest first by default. One point was unclear, so I picked the recommended option for you below.",
		draft: [
			"## Request",
			"Add a sort toggle at the top of the task list: \"Newest first\" and \"Oldest first\", newest first by default.",
			"",
			"## What users will see",
			"The task list has a sort toggle at the top. Switching it reorders the list by creation date right away, and the choice survives a page reload.",
			"",
			"## Out of scope",
			"- Sorting by other fields",
			"- Changes to pagination",
			"",
			"## Acceptance",
			"- One test per order, each checking the result",
			"- The choice is kept after a reload",
		].join("\n"),
		questions: [{
			question: "Where should the sort choice be remembered?",
			header: "Remember choice",
			options: [
				{ label: "In the browser (Recommended)", description: "No backend change; another device starts from the default." },
				{ label: "In account settings", description: "Kept across devices, but needs a new backend field." },
			],
		}],
	},
};
const sqlText = (value) => "'" + String(value).replace(/'/g, "''") + "'";
const draftInsert = (locale) => {
	const d = DRAFT_FIXTURE[locale];
	return "INSERT INTO requirement_drafts (id, tenant_id, repository_id, status, round, request, title, reply, draft, questions) VALUES ("
		+ ["'docs-draft'", "'t-e2e'", "'r-e2e'", "'drafted'", "1", sqlText(d.request), sqlText(d.title), sqlText(d.reply), sqlText(d.draft), sqlText(JSON.stringify(d.questions))].join(", ")
		+ ")";
};
const DRAFT_CLEANUP = "DELETE FROM requirement_drafts WHERE id = 'docs-draft'";
function localSql(command) {
	execFileSync("node_modules/.bin/wrangler", ["d1", "execute", "orbi_control_plane_e2e", "--local", "-e", "e2e", "--command", command], { stdio: "pipe" });
}

// Documentation-only data: ordinary e2e fixtures stay unchanged. Batches and
// sample requests are authored in the capture language, as real model output is.
function suggestionSeed(locale) {
	const d = DRAFT_FIXTURE[locale];
	const title = locale === "zh" ? "任务列表支持按创建时间排序" : "Sort the task list by creation date";
	const why = locale === "zh" ? "列表已有创建时间字段，加排序切换就能更快找到新任务。" : "The list already has creation dates; a sort toggle makes new tasks easier to find.";
	const cleanup = "DELETE FROM requirement_drafts WHERE tenant_id IN ('t-e2e-ready', 't-e2e-free'); DELETE FROM suggestions WHERE run_id LIKE 'docs-%'; DELETE FROM suggestion_runs WHERE id LIKE 'docs-%'; DELETE FROM provisioning_requests WHERE id LIKE 'docs-%'; DELETE FROM repositories WHERE id LIKE 'docs-%';";
	const batch = (id, tenant, repo, full, first) =>
		`INSERT INTO suggestion_runs (id,tenant_id,repository_id,github_repo_full_name,trigger,status,base_sha,locale,completed_at) VALUES (${[id,tenant,repo,full,"auto","succeeded","db75bdfae1ce67a4aca9901964e1c0b70174519d",locale].map(sqlText).join(",")},datetime('now'));` +
		`INSERT INTO suggestions (id,run_id,seq,kind,issue_number,title,why,body) VALUES (${first},${sqlText(id)},1,'new',NULL,${sqlText(title)},${sqlText(why)},${sqlText(d.draft)}),(${first+1},${sqlText(id)},2,${sqlText(tenant === 't-e2e-ready' ? 'existing' : 'new')},${tenant === 't-e2e-ready' ? 9 : 'NULL'},${sqlText(locale === "zh" ? "补充 API 文档" : "Document the public API")},${sqlText(locale === "zh" ? "公开接口已有实现，补上调用示例方便使用。" : "The public API exists; a usage example would help readers.")},${tenant === "t-e2e-ready" ? "NULL" : sqlText(locale === "zh" ? "## 需求\n为公开 API 添加一个调用示例。\n\n## 验收\n示例包含请求、参数和响应。" : "## Request\nAdd a usage example for the public API.\n\n## Acceptance\nThe example includes the request, parameters and response.")});`;
	return cleanup +
		"INSERT INTO repositories (id,tenant_id,github_repo_full_name,base_branch,status) VALUES ('docs-free','t-e2e-free','free-e2e/demo','main','active');" +
		"INSERT INTO provisioning_requests (id,tenant_id,repository_id,status,attempts,completed_at) VALUES ('docs-free-prov','t-e2e-free','docs-free','succeeded',1,datetime('now'));" +
		batch("docs-ready","t-e2e-ready","r-e2e-ready","ready-e2e/demo",90001) +
		batch("docs-active","t-e2e","r-e2e","partner-e2e/demo",90011);
}
const MULTI_SETUP = "INSERT INTO repositories (id,tenant_id,github_repo_full_name,base_branch,status) VALUES ('docs-second','t-e2e','partner-e2e/second','trunk','active'); INSERT INTO provisioning_requests (id,tenant_id,repository_id,status,attempts,completed_at) VALUES ('docs-second-prov','t-e2e','docs-second','succeeded',1,datetime('now')); INSERT INTO suggestion_runs (id,tenant_id,repository_id,github_repo_full_name,trigger,status,locale,completed_at) SELECT 'docs-second-run','t-e2e','docs-second','partner-e2e/second','auto','succeeded',locale,datetime('now') FROM suggestion_runs WHERE id='docs-active'; INSERT INTO suggestions (id,run_id,seq,kind,title,why,body) SELECT 90021,'docs-second-run',1,kind,title,why,body FROM suggestions WHERE id=90011;";
const MULTI_CLEANUP = "DELETE FROM suggestions WHERE run_id='docs-second-run'; DELETE FROM suggestion_runs WHERE id='docs-second-run'; DELETE FROM provisioning_requests WHERE id='docs-second-prov'; DELETE FROM repositories WHERE id='docs-second';";

// The enhanced local mock (e2e-docs-mock-local.mjs) answers what the repository's own mock
// does not: the GraphQL status batch, the engine label table, and the demo tickets of each
// scenario. Fixture titles are translated in the mock's JSON, never in the page.
const DISCOVERY_DONE = "INSERT OR IGNORE INTO discovery_answers (github_login, source, detail) VALUES ('partner-e2e', 'neither', 'docs-shot')";
const DISCOVERY_CLEANUP = "DELETE FROM discovery_answers WHERE detail = 'docs-shot'";
// Task scenes: the one-time "how did you find Orbi" card is answered, so the shot shows tasks.
const tasks = (scenario, extraSetup = "", extraCleanup = "") => ({
	scenario,
	setup: () => `${DISCOVERY_DONE}; ${extraSetup}`,
	cleanup: `${DISCOVERY_CLEANUP}; ${extraCleanup}`,
});
const PHONE = { width: 390, height: 844 };
// Opens the whole task history through the page's own "Show all (N)" control.
const SHOW_ALL = { click: "button.record-expand", waitFor: 'button.record-expand[aria-expanded="true"]' };

// Each shot names the fixture tenant it is taken as, so a reader can find the
// seeded state in e2e/seed.sql rather than guessing what produced the picture.
const SHOTS = [
	{ name: "status-active", login: "partner-e2e", path: "/api/", full: true },
	{ name: "status-active-mobile", login: "partner-e2e", path: "/api/", full: true, viewport: { width: 390, height: 844 } },
	{ name: "status-new-tenant", login: "newpaid-e2e", path: "/api/", full: true },
	{ name: "status-provision-failed", login: "prov-failed-e2e", path: "/api/", full: true },
	{ name: "status-free-exhausted", login: "free-done-e2e", path: "/api/", full: true },
	{ name: "status-ready-issues", login: "ready-e2e", path: "/api/", full: true },
	// The folded "Usage and settings" section, opened through its own summary.
	{ name: "status-settings", login: "partner-e2e", path: "/api/", full: true,
		click: "details.reference-details > summary", waitFor: "details.reference-details[open]" },
	// v0.8.92: on a project with tasks the Versions block lives in the project card (collapsed).
	{ name: "status-versions", login: "release-e2e", path: "/api/", full: true,
		click: "details.release-entry > summary", waitFor: "details.release-entry[open]" },
	// The account menu under the avatar; the top of the page is enough.
	{ name: "account-menu", login: "partner-e2e", path: "/api/", viewport: { width: 960, height: 700 },
		click: "details.account-menu > summary", waitFor: "details.account-menu[open]" },
	{ name: "connect", login: "newpaid-e2e", path: "/api/connect", trim: true },
	{ name: "connect-degraded", login: "degraded-e2e", path: "/api/connect", trim: true },
	{ name: "settings", login: "newpaid-e2e", path: "/api/settings", full: true },
	{ name: "settings-set", login: "configured-e2e", path: "/api/settings", full: true },
	{ name: "connect-active", login: "partner-e2e", path: "/api/connect", full: true },
	{ name: "proof-index", login: null, path: "/proof/", full: true },
	// Short pages: a viewport capture would leave two thirds of the image
	// empty, so these are trimmed to where the content actually ends.
	{ name: "signin", login: null, path: "/api/", trim: true },
	{ name: "signed-out", login: null, path: "/api/logout", trim: true },
	// Write a request: the empty entry, then a draft with Orbi's question and its
	// pre-selected recommendation (opened through the page's own "Open draft" button).
	{ name: "draft-entry", login: "partner-e2e", path: "/api/draft", trim: true },
	{ name: "draft-question", login: "partner-e2e", path: "/api/draft", full: true,
		setup: (locale) => draftInsert(locale), cleanup: DRAFT_CLEANUP,
		click: "#draft-resume", waitFor: ".draft-questions" },
	{ name: "status-reading", login: "ready-e2e", path: "/api/", full: true,
		setup: () => "UPDATE suggestion_runs SET status='running',claimed_at=datetime('now'),progress_files='[\"README.md\",\"src/tasks.ts\",\"tests/tasks.test.ts\"]' WHERE id='docs-ready'",
		cleanup: "UPDATE suggestion_runs SET status='succeeded',progress_files=NULL WHERE id='docs-ready'" },
	{ name: "status-suggestions", login: "ready-e2e", path: "/api/", full: true },
	{ name: "status-suggestions-mobile", login: "ready-e2e", path: "/api/", full: true, viewport: {width:390,height:844} },
	{ name: "draft-suggestion", login: "ready-e2e", path: "/api/suggestions/90001?from=status", full: true, waitFor: "#draft-suggestion-card" },
	{ name: "status-free-versions", login: "free-e2e", path: "/api/", full: true,
		click: "details.reference-details > summary", clickAt: { x: 40, y: 18 }, waitFor: "details.reference-details[open]" },
	// Task scenes (scenario = the demo tickets the enhanced mock serves; see e2e-docs-mock-local.mjs).
	// Delivering: one ticket in progress, queued tickets (with "Prioritize"), merged history.
	{ name: "status-delivering", login: "partner-e2e", path: "/api/", full: true, ...tasks("delivering") },
	{ name: "status-delivering-mobile", login: "partner-e2e", path: "/api/", full: true, viewport: PHONE, ...tasks("delivering") },
	// Needs attention: retry, fix-then-continue, needs detail, awaiting your approval.
	{ name: "status-needs-attention", login: "partner-e2e", path: "/api/", full: true, ...tasks("attention") },
	{ name: "status-needs-attention-mobile", login: "partner-e2e", path: "/api/", full: true, viewport: PHONE, ...tasks("attention") },
	// Task history: every state at once, expanded through the page's own "Show all (N)".
	{ name: "status-task-history", login: "partner-e2e", path: "/api/", full: true, ...tasks("history"), ...SHOW_ALL },
	{ name: "status-task-history-mobile", login: "partner-e2e", path: "/api/", full: true, viewport: PHONE, ...tasks("history"), ...SHOW_ALL },
	{ name: "status-projects", login: "partner-e2e", path: "/api/", full: true, ...tasks("projects", MULTI_SETUP, MULTI_CLEANUP) },
	{ name: "status-projects-mobile", login: "partner-e2e", path: "/api/", full: true, viewport: PHONE, ...tasks("projects", MULTI_SETUP, MULTI_CLEANUP) },
	{ name: "status-project-detail", login: "partner-e2e", path: "/api/?repo=partner-e2e%2Fdemo", full: true, ...tasks("projects", MULTI_SETUP, MULTI_CLEANUP) },
	// Card-level shots embedded in the documentation pages (one card each, not the whole page).
	{ name: "doc-needs-attention", login: "partner-e2e", path: "/api/", element: "#next-step .card", ...tasks("attention") },
	{ name: "doc-project-card", login: "partner-e2e", path: "/api/", element: "section.repository-status-block .card", ...tasks("delivering") },
	{ name: "doc-setup-checklist", login: "ready-e2e", path: "/api/", element: "#next-step .card" },
	{ name: "doc-usage", login: "partner-e2e", path: "/api/", element: "details.reference-details", ...tasks("delivering"),
		click: "details.reference-details > summary", clickAt: { x: 40, y: 18 }, waitFor: "details.reference-details[open]" },
	{ name: "doc-versions", login: "release-e2e", path: "/api/", element: "details.release-entry", ...tasks("delivering"),
		click: "details.release-entry > summary", waitFor: "details.release-entry[open]" },
	{ name: "doc-suggestions", login: "partner-e2e", path: "/api/", element: "#suggestion-block", ...tasks("delivering") },
	{ name: "doc-install-app", login: "newuser-e2e", token: "gho_uninstalled", path: "/api/connect", element: "main .card" },
	{ name: "doc-connect", login: "newpaid-e2e", path: "/api/connect", element: "main .card" },
	{ name: "doc-draft-entry", login: "partner-e2e", path: "/api/draft", trim: true },
	{ name: "doc-draft-question", login: "partner-e2e", path: "/api/draft", trim: true,
		setup: (locale) => draftInsert(locale), cleanup: DRAFT_CLEANUP,
		click: "#draft-resume", waitFor: ".draft-questions" },
	{ name: "status-project-detail-mobile", login: "partner-e2e", path: "/api/?repo=partner-e2e%2Fdemo", full: true, viewport: PHONE, ...tasks("projects", MULTI_SETUP, MULTI_CLEANUP) },
];

async function main() {
	const { createSessionValue } = await loadSession();
	const docs = createDocsMock(LOCALE, ISSUE_TITLES_EN);
	const mock = docs.server;
	// The host reports the engine track once a minute in production; locally this one KV key
	// stands in for it, so the product can read the engine's label table (src/labels.ts).
	reportEngineTrack();
	localSql(MULTI_CLEANUP);
	localSql(DISCOVERY_CLEANUP);
	localSql(suggestionSeed(LOCALE));
	await new Promise((done) => mock.listen(8799, "127.0.0.1", done));

	await mkdir(OUT, { recursive: true });
	const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
	const results = [];

	for (const shot of SHOTS) {
		if (ONLY && !ONLY.includes(shot.name)) continue;

		// The demo tickets and their D1 rows (start times, usage, merges; ids start with docs-).
		const scenario = shot.scenario ?? "default";
		docs.setScenario(scenario);
		localSql(docsSqlSetup(scenario));
		if (shot.setup) {
			localSql(DRAFT_CLEANUP);
			localSql(shot.setup(LOCALE));
		}
		const context = await browser.newContext({
			viewport: shot.viewport ?? { width: 960, height: 900 },
			deviceScaleFactor: 2,
			// The page follows Accept-Language on a first visit; the cookie below
			// is what actually pins the locale, but keeping the header consistent
			// avoids a flash of the other language during load.
			locale: LOCALE === "zh" ? "zh-CN" : "en-US",
		});

		const cookies = [{ name: "orbi_locale", value: LOCALE, domain: "127.0.0.1", path: "/" }];
		if (shot.login) {
			const now = Math.floor(Date.now() / 1000);
			cookies.push({
				name: "orbi_session",
				value: await createSessionValue(SESSION_SECRET, { login: shot.login, token: shot.token ?? "gho_e2e" }, now, 3600),
				domain: "127.0.0.1",
				path: "/",
			});
		}
		await context.addCookies(cookies);

		// The account menu shows https://github.com/<login>.png. Fixture logins have no
		// GitHub avatar, so the image would come out broken; serve a letter badge instead.
		await context.route("https://github.com/*.png", (route) => {
			const login = decodeURIComponent(new URL(route.request().url()).pathname.slice(1, -4));
			const letter = (login[0] ?? "?").toUpperCase();
			route.fulfill({
				contentType: "image/svg+xml",
				body: `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><circle cx="28" cy="28" r="28" fill="#6f7fd6"/><text x="28" y="37" font-family="Noto Sans, sans-serif" font-size="26" fill="#fff" text-anchor="middle">${letter}</text></svg>`,
			});
		});
		// The local page relays analytics through /api/ph/ to the real service: never from a docs run.
		await context.route("**/api/ph/**", (route) => route.abort());
		const page = await context.newPage();
		await page.goto(BASE + shot.path, { waitUntil: "networkidle" });
		if (shot.click) {
			// clickAt: a point inside the control, for a summary that also holds a link (the free
			// plan's "Usage and settings" summary carries the subscribe link; in Chinese the centre
			// of the summary lands on that link and the click navigates away instead of opening).
			await page.click(shot.click, shot.clickAt ? { position: shot.clickAt } : {});
			await page.waitForSelector(shot.waitFor, { timeout: 15000 });
			await page.waitForLoadState("networkidle");
		}
		if (shot.waitFor) await page.waitForSelector(shot.waitFor, { timeout: 15000 });
		await page.evaluate(() => document.fonts.ready);
		const file = `${OUT}/${shot.name}.png`;
		if (shot.element) {
			// One card for a documentation page: grow the viewport to the whole document, then
			// clip to the element. The clip ends where the element's last visible content ends,
			// not at its padding (cards keep empty room at the bottom for the support bubble).
			const docHeight = await page.evaluate(() => document.documentElement.scrollHeight);
			await page.setViewportSize({ width: page.viewportSize().width, height: docHeight });
			await page.waitForTimeout(300);
			const box = await page.evaluate((selector) => {
				const el = document.querySelector(selector);
				if (!el) return null;
				const outer = el.getBoundingClientRect();
				let bottom = outer.top;
				for (const child of el.querySelectorAll("*")) {
					if (child.children.length > 0 && !(child.innerText || "").trim()) continue;
					const r = child.getBoundingClientRect();
					if (r.height > 0 && r.width > 0 && (child.innerText || "").trim()) bottom = Math.max(bottom, r.bottom);
				}
				return { x: outer.left, y: outer.top, width: outer.width, height: Math.min(outer.height, bottom - outer.top + 28) };
			}, shot.element);
			if (box === null) throw new Error(`${shot.name}: no element ${shot.element}`);
			const pad = 12;
			await page.screenshot({ path: file, clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2 } });
		} else if (shot.trim) {
			// Measure where the last visible element ends rather than naming a
			// selector, so the crop survives a change in the page's structure.
			const height = await page.evaluate(() => {
				let bottom = 0;
				for (const el of document.body.querySelectorAll("*")) {
					const box = el.getBoundingClientRect();
					if (box.height > 0 && box.width > 0) bottom = Math.max(bottom, box.bottom);
				}
				return Math.ceil(bottom + 24);
			});
			const width = page.viewportSize().width;
			await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height } });
		} else if (shot.full) {
			// fullPage keeps the viewport at 900px, so a sticky bottom bar (the write-a-request
			// chat box) is painted over the middle of the page. Grow the viewport to the
			// document height first so it sits where a reader scrolling to the end sees it.
			const height = await page.evaluate(() => document.documentElement.scrollHeight);
			await page.setViewportSize({ width: page.viewportSize().width, height });
			await page.waitForTimeout(300);
			await page.screenshot({ path: file });
		} else {
			await page.screenshot({ path: file });
		}
		await writeFile(`${OUT}/${shot.name}.txt`, await page.evaluate(() => document.body.innerText));
		results.push(`${shot.name.padEnd(26)} ${shot.login ?? "(signed out)"}`);
		await context.close();
		if (shot.cleanup) localSql(shot.cleanup);
	}

	await browser.close();
	localSql(DOCS_SQL_CLEANUP);
	await new Promise((done) => mock.close(done));
	console.log(results.join("\n"));
	console.log(`\n${results.length} shots -> ${OUT} (locale=${LOCALE})`);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
