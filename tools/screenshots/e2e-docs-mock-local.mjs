// 本地文档截图用的增强模拟 GitHub（不提交、不改 src/、不改仓库已有文件）。
//
// 仓库自带的 e2e/mock-github.mjs 落后于产品：没有 /graphql（状态页的四段批读、安装事实）、
// 没有引擎标签表（labels.toml）、没有里程碑 / tag / 仓库评论窗口。这里在它之上补应答：
//   - 引擎仓 orbi-build/orbi 的 releases/latest 与 contents/src/orbi/labels.toml（内容读自引擎仓工作树）
//   - POST /graphql：别名仓库查询的超集应答（openIssues / recentIssues / openPulls / recentPulls /
//     milestones / tags / policy / releaseIssues / hasIssuesEnabled / isPrivate / 票别名 iN）
//   - 演示仓库的 REST：issues 列表与单票、仓库评论窗口、单票评论、里程碑、tag、git tree、分支保护
// 只为「演示仓库」（下面 world 里的仓库）作答；别的仓库照旧交给仓库自带的模拟服务。
//
// 演示数据按场景切换（setScenario），票标题按界面语言取中文或英文；评论正文由引擎自己的写函数
// 渲染（e2e-docs-comments-local.py），隐藏标记与生产同形。页面内容只由这些应答和 D1 行驱动。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createMockGitHubServer } from "./e2e/mock-github.mjs";

export const ENGINE_CHECKOUT = process.env.ORBI_ENGINE_CHECKOUT ?? "../orbi";
const LABELS_TOML = readFileSync(`${ENGINE_CHECKOUT}/src/orbi/labels.toml`, "utf8");
export const ENGINE_VERSION = "v" + /^version = "([^"]+)"/m.exec(readFileSync(`${ENGINE_CHECKOUT}/pyproject.toml`, "utf8"))[1];
// 主机上报的引擎轨道（src/labels.ts 的 engine-track，KV）。本地没有主机，脚本用 wrangler 写这一个键。
export const ENGINE_TRACK = `tag:${ENGINE_VERSION}`;

const DEMO = "partner-e2e/demo";
const SECOND = "partner-e2e/second";
const RELEASE = "release-e2e/demo";
const APP = { id: 118, slug: "orbi-e2e-app" };
const BOT = { login: "orbi-e2e-app[bot]" };

// 演示票标题：中文界面给中文，英文界面给英文（数据本身分语言，不改页面）。
const T = {
	mobile: ["修复登录页在手机上的排版", "Fix the sign-in page layout on phones"],
	due: ["给任务加上截止日期", "Add due dates to tasks"],
	csv: ["导出任务为 CSV", "Export tasks to CSV"],
	filter: ["任务列表支持按标签筛选", "Filter the task list by tag"],
	search: ["搜索任务时忽略大小写", "Make task search case-insensitive"],
	history: ["任务详情页显示修改记录", "Show the change history on the task page"],
	archive: ["支持批量归档已完成的任务", "Archive completed tasks in bulk"],
	restore: ["归档后的任务可以恢复", "Restore an archived task"],
	calendar: ["同步任务到日历", "Sync tasks to the calendar"],
	reminder: ["到期前发送提醒邮件", "Send a reminder email before a task is due"],
	perf: ["优化一下性能", "Make it faster"],
	paging: ["任务列表加分页", "Paginate the task list"],
	// 第二个项目（partner-e2e/second）
	docs: ["补充公开 API 的调用示例", "Add usage examples for the public API"],
	rate: ["给公开 API 加访问频率限制", "Rate-limit the public API"],
	webhook: ["任务完成时发 Webhook", "Send a webhook when a task is done"],
	token: ["API 密钥支持设置过期时间", "Let API keys expire"],
	// 发版演示项目（release-e2e/demo）：一个开着的版本 v1.2.4，里面一张已合并、一张排队。
	darkmode: ["设置页增加深色模式开关", "Add a dark mode switch to settings"],
	shortcut: ["任务列表支持键盘快捷键", "Add keyboard shortcuts to the task list"],
};

const iso = (now, minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
const runId = (number) => (0x5a17c000 + number * 0x1f3).toString(16).slice(0, 8);
const branchOf = (repo, number) => `orbi/${repo.replace("/", "-")}-issue-${number}`;

// 一个仓库的演示数据。issues/pulls 是 REST 形状的源数据，GraphQL 节点从同一份映射出来，
// 所以批读、逐仓回退读和页面轮询看到的是同一批票。
function buildRepo(repo, locale, now, tickets, options = {}) {
	const title = (key) => T[key][locale === "zh" ? 0 : 1];
	const milestones = options.milestones ?? [];
	const issues = [];
	const pulls = [];
	const commentSpecs = [];
	const comments = [];
	for (const ticket of tickets) {
		const run = runId(ticket.number);
		const base = {
			number: ticket.number,
			title: title(ticket.key),
			html_url: `https://github.com/${repo}/issues/${ticket.number}`,
			updated_at: iso(now, ticket.updated),
			state: ticket.closed === undefined ? "open" : "closed",
			...(ticket.closed === undefined ? {} : { closed_at: iso(now, ticket.closed) }),
			labels: ticket.labels.map((name) => ({ name })),
			milestone: ticket.milestone === undefined ? null : { title: ticket.milestone, state: "open", number: milestones.find((entry) => entry.title === ticket.milestone).number },
			body: null,
			user: { login: "partner-e2e" },
			blockedBy: ticket.blockedBy ?? [],
		};
		issues.push(base);
		if (ticket.pr !== undefined) {
			pulls.push({
				number: ticket.pr.number,
				title: `Orbi: ${title(ticket.key)}`,
				html_url: `https://github.com/${repo}/pull/${ticket.pr.number}`,
				updated_at: iso(now, ticket.pr.merged ?? ticket.updated),
				state: ticket.pr.merged === undefined ? "open" : "closed",
				labels: [],
				// 引擎开的交付 PR：正文带 run 标记与关闭引用（github.ts 的 ORBI_RUN_MARKER / CLOSING_REFERENCE）。
				body: `<!-- orbi:run=${run} -->\nOrbi delivery.\n\nFixes #${ticket.number}`,
				pull_request: {
					html_url: `https://github.com/${repo}/pull/${ticket.pr.number}`,
					merged_at: ticket.pr.merged === undefined ? null : iso(now, ticket.pr.merged),
				},
			});
		}
		for (const [index, comment] of (ticket.comments ?? []).entries()) {
			const key = `${repo}#${ticket.number}#${index}`;
			commentSpecs.push({
				key,
				lang: locale,
				run,
				issue: ticket.number,
				title: title(ticket.key),
				repo,
				branch: branchOf(repo, ticket.number),
				author: "partner-e2e",
				...comment.spec,
				...(comment.spec.type === "progress"
					? {
						reported_at: iso(now, comment.at),
						activity: comment.spec.activity === undefined ? undefined : { ...comment.spec.activity, last_activity: iso(now, comment.at + 0.05) },
						pr: ticket.pr === undefined ? null : `https://github.com/${repo}/pull/${ticket.pr.number}`,
					}
					: { pr: ticket.pr === undefined ? null : `https://github.com/${repo}/pull/${ticket.pr.number}` }),
			});
			comments.push({
				key,
				issue: ticket.number,
				id: 880_000 + ticket.number * 10 + index,
				created_at: iso(now, comment.created ?? comment.at),
				updated_at: iso(now, comment.at),
			});
		}
	}
	return { repo, issues, pulls, commentSpecs, comments, milestones, protected: options.protected === true };
}

// 引擎自己的写函数渲染评论正文（一次 python 调用渲染一个场景的全部评论）。
function renderComments(specs) {
	if (specs.length === 0) return {};
	const out = execFileSync("python3", ["e2e-docs-comments-local.py", `${ENGINE_CHECKOUT}/src`], { input: JSON.stringify(specs), encoding: "utf8" });
	return JSON.parse(out);
}

const progress = (at, step, role, activity) => ({ at, spec: { type: "progress", role, step, activity } });
const failure = (at, reason_code, reason, action) => ({ at, spec: { type: "failure", reason_code, reason, action } });
const clarify = (at, missing) => ({ at, spec: { type: "clarify", missing } });

// 已完成的历史票（各场景共用）：三张已合并，分布在过去几天。
const HISTORY = [
	{ number: 3, key: "mobile", labels: ["ai-merged"], updated: 4 * 1440 + 40, closed: 4 * 1440 + 41, pr: { number: 4, merged: 4 * 1440 + 42 } },
	{ number: 5, key: "due", labels: ["ai-merged"], updated: 2 * 1440 + 15, closed: 2 * 1440 + 16, pr: { number: 6, merged: 2 * 1440 + 17 } },
	{ number: 7, key: "csv", labels: ["ai-merged"], updated: 1440 - 200, closed: 1440 - 199, pr: { number: 8, merged: 1440 - 198 } },
];
// 正在交付：一张写代码中（有最近进度）、一张检查中（已开 PR）。
const DELIVERING = [
	{ number: 12, key: "filter", labels: ["ai-in-progress"], updated: 1,
		comments: [progress(1, null, "implement", { kind: "edit", target: "src/tasks/list.ts" })] },
];
const REVIEWING = [
	{ number: 10, key: "search", labels: ["ai-pr-opened"], updated: 6, pr: { number: 11 },
		comments: [progress(6, "review", "review", { kind: "read", target: "src/tasks/search.ts" })] },
];
// 排队：两张普通排队，一张等前置票。
const QUEUED = [
	{ number: 13, key: "history", labels: ["ai-ready"], updated: 18 },
	{ number: 14, key: "archive", labels: ["ai-ready"], updated: 25 },
	{ number: 15, key: "restore", labels: ["ai-ready"], updated: 24, blockedBy: [14] },
];
// 需要处理：可一键重试、先改票再交回、待补充需求、等您批准合并。
const ATTENTION = [
	{ number: 16, key: "calendar", labels: ["ai-blocked"], updated: 35,
		comments: [failure(35, "github_transient", "GitHub API returned 502 while pushing the branch", "Re-queue the ticket")] },
	{ number: 17, key: "reminder", labels: ["ai-blocked"], updated: 95,
		comments: [failure(95, "tests_failed", "2 tests failed in tests/reminder.test.ts", "Fix the ticket, then hand it back")] },
	{ number: 18, key: "perf", labels: ["ai-needs-detail"], updated: 130,
		comments: [clarify(130, ["observable_result", "acceptance_condition"])] },
	{ number: 19, key: "paging", labels: ["ai-awaiting-merge"], updated: 50, pr: { number: 20 },
		comments: [progress(50, "merge", "review", null)] },
];
const SECOND_TICKETS = [
	{ number: 2, key: "docs", labels: ["ai-merged"], updated: 3 * 1440 + 5, closed: 3 * 1440 + 6, pr: { number: 3, merged: 3 * 1440 + 7 } },
	{ number: 4, key: "rate", labels: ["ai-in-progress"], updated: 3,
		comments: [progress(3, null, "implement", { kind: "edit", target: "api/limits.py" })] },
	{ number: 5, key: "webhook", labels: ["ai-ready"], updated: 40 },
	{ number: 6, key: "token", labels: ["ai-ready"], updated: 55 },
];

// 发版演示项目：开着的版本 v1.2.4（没有同名 tag = 还没发版），一张已合并、一张排队。
const RELEASE_TICKETS = [
	{ number: 11, key: "darkmode", labels: ["ai-merged"], milestone: "v1.2.4", updated: 2 * 1440 + 30, closed: 2 * 1440 + 31, pr: { number: 12, merged: 2 * 1440 + 32 } },
	// 刚排上队（没有票在做时，排队超过 10 分钟页面会报「有任务等了 10 分钟以上还没开始」）。
	{ number: 13, key: "shortcut", labels: ["ai-ready"], milestone: "v1.2.4", updated: 3 },
];
const RELEASE_MILESTONES = [{ number: 1, title: "v1.2.4" }];

// 场景 → 每个演示仓库的票（repos），外加哪些仓库要求合并前人工批准（protected）、各仓库开着的
// 版本（milestones）。default 是其余场景（原有截图）看到的那一份。
const scenarioOf = (repos, extra = {}) => ({ repos: { [RELEASE]: RELEASE_TICKETS, ...repos }, protected: [], ...extra, milestones: { [RELEASE]: RELEASE_MILESTONES } });
export const SCENARIOS = {
	delivering: scenarioOf({ [DEMO]: [...HISTORY, ...DELIVERING, ...QUEUED] }),
	attention: scenarioOf({ [DEMO]: [...HISTORY, ...ATTENTION, ...QUEUED.slice(0, 1)] }, { protected: [DEMO] }),
	history: scenarioOf({ [DEMO]: [...HISTORY, ...DELIVERING, ...REVIEWING, ...QUEUED, ...ATTENTION] }, { protected: [DEMO] }),
	projects: scenarioOf({ [DEMO]: [...HISTORY, ...DELIVERING, ...QUEUED.slice(0, 2), ...ATTENTION.slice(0, 1)], [SECOND]: SECOND_TICKETS }),
};
SCENARIOS.default = SCENARIOS.delivering;

// ---- 本地状态：KV 里的引擎轨道 + D1 里的演示行 ------------------------------------------------
const WRANGLER = "node_modules/.bin/wrangler";
export function localSql(command) {
	execFileSync(WRANGLER, ["d1", "execute", "orbi_control_plane_e2e", "--local", "-e", "e2e", "--command", command], { stdio: "pipe" });
}
// 主机每分钟上报一次引擎轨道（POST /api/internal/sandbox-status → KV engine-track）；本地没有主机，
// 直接写这一个键。标签表本身由产品按这个版本向（模拟的）引擎仓读。
export function reportEngineTrack() {
	execFileSync(WRANGLER, ["kv", "key", "put", "engine-track", ENGINE_TRACK, "--binding", "INSTALLATION_TOKENS", "-e", "e2e", "--local"], { stdio: "pipe" });
}
// 清理：node -e 'import("./e2e-docs-mock-local.mjs").then((m) => m.cleanupLocalState())'
export function cleanupLocalState() {
	localSql(DOCS_SQL_CLEANUP);
	for (const key of ["engine-track", `engine-labels:${ENGINE_VERSION}`]) {
		try {
			execFileSync(WRANGLER, ["kv", "key", "delete", key, "--binding", "INSTALLATION_TOKENS", "-e", "e2e", "--local"], { stdio: "pipe" });
		} catch { /* 键不存在也算清理完 */ }
	}
}

// 页面要的 D1 行（开工时间、交付用量、合并记录），id（标签事件表是 delivery_id）一律 docs- 前缀；清理语句见 DOCS_SQL_CLEANUP。
// 时间写成相对 SQLite 的 now，和模拟 GitHub 里的相对时间同一个基准。
export const DOCS_SQL_CLEANUP = [
	"DELETE FROM issue_label_events WHERE delivery_id LIKE 'docs-%'",
	"DELETE FROM delivery_usage WHERE id LIKE 'docs-%'",
	"DELETE FROM delivery_outcomes WHERE id LIKE 'docs-%'",
	"DELETE FROM usage_ledger WHERE id LIKE 'docs-%'",
].join("; ") + ";";

const TENANT_BY_OWNER = { "partner-e2e": "t-e2e", "release-e2e": "t-e2e-release" };

export function docsSqlSetup(scenarioName) {
	const scenario = SCENARIOS[scenarioName] ?? SCENARIOS.default;
	const statements = [DOCS_SQL_CLEANUP];
	for (const [repo, tickets] of Object.entries(scenario.repos)) {
		const tenant = TENANT_BY_OWNER[repo.split("/")[0]];
		const slug = repo.replace("/", "-");
		for (const ticket of tickets) {
			const id = `docs-${slug}-${ticket.number}`;
			const startedMinutes = Math.round(ticket.updated + (ticket.spent ?? 22));
			// 开工时间：ai-in-progress 最后一次打上的时刻（src/stall-alert.ts 的 withInProgressStart）。
			if (ticket.closed === undefined && ticket.labels.includes("ai-in-progress")) {
				statements.push(`INSERT INTO issue_label_events (delivery_id, repo, issue_number, label, by_bot, received_at) VALUES ('${id}', '${repo}', ${ticket.number}, 'ai-in-progress', 1, datetime('now', '-${startedMinutes} minutes'))`);
			}
			// 交付用量：引擎认领过的票都有一行（排队、待补充的票还没开工，没有）。
			if (!ticket.labels.includes("ai-ready") && !ticket.labels.includes("ai-needs-detail")) {
				const seed = ticket.number * 7919;
				statements.push(`INSERT INTO delivery_usage (id, tenant_id, github_repo_full_name, issue_number, branch, sessions, resumes, runtime_seconds, model_requests, input_tokens, output_tokens, cache_read_tokens, model, harvested_at) VALUES ('${id}', '${tenant}', '${repo}', ${ticket.number}, '${branchOf(repo, ticket.number)}', ${1 + (seed % 3)}, ${seed % 2}, ${900 + (seed % 2400)}, ${30 + (seed % 60)}, ${400000 + (seed % 900000)}, ${90000 + (seed % 200000)}, ${2000000 + (seed % 3000000)}, 'glm-5.3-flash', datetime('now', '-${Math.max(0, Math.round(ticket.updated) - 1)} minutes'))`);
			}
			if (ticket.pr?.merged !== undefined) {
				statements.push(`INSERT INTO delivery_outcomes (id, tenant_id, github_repo_full_name, issue_number, pr_number, merged_at, merge_commit_sha, run_id, external_commits, delivery_id, review_rounds) VALUES ('${id}', '${tenant}', '${repo}', ${ticket.number}, ${ticket.pr.number}, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${Math.round(ticket.pr.merged)} minutes'), '${(ticket.number * 0x9e3779b1 >>> 0).toString(16).padStart(8, "0").repeat(5)}', '${runId(ticket.number)}', 0, '${id}', ${1 + (ticket.number % 2)})`);
			}
		}
	}
	return statements.join("; ") + ";";
}

function gqlIssue(repo, issue, byNumber) {
	return {
		number: issue.number,
		title: issue.title,
		url: issue.html_url,
		state: issue.state === "open" ? "OPEN" : "CLOSED",
		updatedAt: issue.updated_at,
		closedAt: issue.closed_at ?? null,
		labels: { pageInfo: { hasNextPage: false }, nodes: issue.labels.map((label) => ({ name: label.name })) },
		milestone: issue.milestone === null ? null : { title: issue.milestone.title, state: "OPEN", number: issue.milestone.number },
		issueDependenciesSummary: { blockedBy: issue.blockedBy.filter((number) => byNumber.get(number)?.state === "open").length },
		blockedBy: {
			pageInfo: { hasNextPage: false },
			nodes: issue.blockedBy.map((number) => {
				const blocker = byNumber.get(number);
				return { number, state: blocker.state === "open" ? "OPEN" : "CLOSED", url: blocker.html_url, closedAt: blocker.closed_at ?? null, repository: { nameWithOwner: repo } };
			}),
		},
		comments: { totalCount: 0 },
	};
}

// 开着的版本（REST 的里程碑形状；open_issues 是这个版本里还开着的票数）。
function openMilestones(data) {
	return data.milestones.map((entry) => ({
		number: entry.number,
		title: entry.title,
		state: "open",
		html_url: `https://github.com/${data.repo}/milestone/${entry.number}`,
		open_issues: data.issues.filter((issue) => issue.state === "open" && issue.milestone?.number === entry.number).length,
		closed_issues: data.issues.filter((issue) => issue.state === "closed" && issue.milestone?.number === entry.number).length,
	}));
}

function restIssue(issue, byNumber) {
	const { blockedBy, ...rest } = issue;
	return { ...rest, issue_dependencies_summary: { blocked_by: blockedBy.filter((number) => byNumber.get(number)?.state === "open").length } };
}

// translate：仓库自带夹具里的中文票标题 → 英文（只在英文界面替换模拟应答的 JSON，不碰页面）。
export function createDocsMock(locale = "en", translate = {}) {
	const now = Date.now();
	const worlds = new Map();
	let scenario = "default";

	// 一个场景的世界：仓库名 → 数据（评论正文已渲染）。按场景缓存，python 只跑一次。
	const world = () => {
		let built = worlds.get(scenario);
		if (built === undefined) {
			const spec = SCENARIOS[scenario];
			built = new Map();
			const specs = [];
			for (const [repo, tickets] of Object.entries(spec.repos)) {
				const data = buildRepo(repo, locale, now, tickets, { protected: spec.protected.includes(repo), milestones: spec.milestones[repo] });
				built.set(repo, data);
				specs.push(...data.commentSpecs);
			}
			const bodies = renderComments(specs);
			for (const data of built.values()) {
				data.byNumber = new Map(data.issues.map((issue) => [issue.number, issue]));
				data.restComments = data.comments.map((comment) => ({
					id: comment.id,
					node_id: `IC_docs_${comment.id}`,
					body: bodies[comment.key],
					html_url: `https://github.com/${data.repo}/issues/${comment.issue}#issuecomment-${comment.id}`,
					issue_url: `https://api.github.com/repos/${data.repo}/issues/${comment.issue}`,
					created_at: comment.created_at,
					updated_at: comment.updated_at,
					user: BOT,
					performed_via_github_app: APP,
				}));
			}
			worlds.set(scenario, built);
		}
		return built;
	};

	const graphqlRepository = (data, query) => {
		const byUpdated = [...data.issues].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
		const open = byUpdated.filter((issue) => issue.state === "open");
		const pullNode = (pull) => ({ number: pull.number, url: pull.html_url, body: pull.body, mergedAt: pull.pull_request.merged_at });
		const pullsByUpdated = [...data.pulls].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
		const node = {
			openIssues: { pageInfo: { hasNextPage: false }, nodes: open.map((issue) => gqlIssue(data.repo, issue, data.byNumber)) },
			recentIssues: { nodes: byUpdated.slice(0, 50).map((issue) => gqlIssue(data.repo, issue, data.byNumber)) },
			openPulls: { pageInfo: { hasNextPage: false }, nodes: pullsByUpdated.filter((pull) => pull.state === "open").map(pullNode) },
			recentPulls: { nodes: pullsByUpdated.slice(0, 50).map(pullNode) },
			milestones: { pageInfo: { hasNextPage: false }, nodes: openMilestones(data).map((entry) => ({ number: entry.number, title: entry.title, issues: { totalCount: entry.open_issues } })) },
			tags: { pageInfo: { hasNextPage: false }, nodes: [] },
			// 演示仓库没有 .github/orbi.toml（GitHub 对不存在的文件回 null）。
			policy: null,
			// 开着的 release 票（标签表里的 release 角色）：演示数据里没有。
			releaseIssues: { nodes: [] },
			hasIssuesEnabled: true,
			isPrivate: true,
			templateRepository: null,
		};
		// 票别名（fetchIssueDisplays / withOpenPrerequisites 的 iN: issue(number: N)）。
		for (const match of query.matchAll(/i(\d+):\s*issue\(number:\s*(\d+)\)/g)) {
			const issue = data.byNumber.get(Number(match[2]));
			node[`i${match[1]}`] = issue === undefined ? null : gqlIssue(data.repo, issue, data.byNumber);
		}
		return node;
	};

	const graphql = (query) => {
		const repos = world();
		const aliased = [...query.matchAll(/(\w+):\s*repository\(owner:\s*"([^"]*)",\s*name:\s*"([^"]*)"\)/g)]
			.map((match) => ({ alias: match[1], repo: `${match[2]}/${match[3]}` }));
		const single = aliased.length === 0 ? /repository\(owner:\s*"([^"]*)",\s*name:\s*"([^"]*)"\)/.exec(query) : null;
		const entries = single === null ? aliased : [{ alias: "repository", repo: `${single[1]}/${single[2]}` }];
		// 一个演示仓库都不涉及的查询不归这里管（照旧交给仓库自带的模拟服务，它回 404）。
		if (!entries.some((entry) => repos.has(entry.repo))) return null;
		const data = {};
		const errors = [];
		for (const entry of entries) {
			const found = repos.get(entry.repo);
			if (found === undefined) {
				// 别名报错 = 这个仓库这次读不到：产品对它退回逐仓读（与真实 GitHub 的部分失败同形）。
				data[entry.alias] = null;
				errors.push({ type: "NOT_FOUND", path: [entry.alias], message: `mock: ${entry.repo} is not a docs demo repository` });
				continue;
			}
			data[entry.alias] = graphqlRepository(found, query);
		}
		return errors.length === 0 ? { data } : { data, errors };
	};

	const rest = (method, url) => {
		const path = url.pathname;
		// 引擎仓：当前轨道的版本与标签表（src/labels.ts 的 latestReleaseTag / contentsAt）。
		if (method === "GET" && path === "/repos/orbi-build/orbi/releases/latest") return [200, { tag_name: ENGINE_VERSION }];
		if (method === "GET" && path === "/repos/orbi-build/orbi/contents/src/orbi/labels.toml") {
			return [200, { content: Buffer.from(LABELS_TOML, "utf8").toString("base64"), encoding: "base64" }];
		}
		const match = /^\/repos\/([^/]+\/[^/]+)(\/.*)$/.exec(path);
		if (match === null || method !== "GET") return null;
		const data = world().get(match[1]);
		if (data === undefined) {
			// 文档脚本临时连上的两个仓库（docs-second / docs-free）：这个场景没给它们票时是空列表。
			if ((match[1] === SECOND || match[1] === "free-e2e/demo") && match[2] === "/issues") return [200, []];
			return null;
		}
		const tail = match[2];
		if (tail === "/issues") {
			const state = url.searchParams.get("state") ?? "open";
			const items = [...data.issues.map((issue) => restIssue(issue, data.byNumber)), ...data.pulls]
				.filter((item) => state === "all" || item.state === state)
				.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
			return [200, items];
		}
		if (tail === "/issues/comments") {
			return [200, [...data.restComments].sort((a, b) => b.created_at.localeCompare(a.created_at))];
		}
		const comments = /^\/issues\/(\d+)\/comments$/.exec(tail);
		if (comments !== null) {
			const issueUrl = `https://api.github.com/repos/${data.repo}/issues/${comments[1]}`;
			return [200, data.restComments.filter((comment) => comment.issue_url === issueUrl).sort((a, b) => a.created_at.localeCompare(b.created_at))];
		}
		const single = /^\/issues\/(\d+)$/.exec(tail);
		if (single !== null) {
			const issue = data.byNumber.get(Number(single[1]));
			return issue === undefined ? [404, { message: "Not Found" }] : [200, restIssue(issue, data.byNumber)];
		}
		const timeline = /^\/issues\/(\d+)\/timeline$/.exec(tail);
		if (timeline !== null) return [200, []];
		if (tail === "/pulls") {
			const state = url.searchParams.get("state") ?? "open";
			return [200, data.pulls.filter((pull) => state === "all" || pull.state === state)];
		}
		if (tail === "/milestones") return [200, openMilestones(data)];
		// 没有 tag、没有 Release：开着的版本都还没发版。
		if (tail === "/tags" || tail === "/releases") return [200, []];
		// 仓库里有代码（空仓库示例卡不该出现）。
		if (/^\/git\/trees\//.test(tail)) return [200, { tree: [{ type: "blob", path: "src/tasks/list.ts", size: 2048 }], truncated: false }];
		// 「合并前要一人批准」的分支保护：等您批准合并的那张卡读它（probeBranchReviewRequirement）。
		if (data.protected && /^\/branches\/[^/]+\/protection$/.test(tail)) {
			return [200, { required_pull_request_reviews: { required_approving_review_count: 1 }, enforce_admins: { enabled: false }, required_status_checks: null, restrictions: null }];
		}
		return null;
	};

	const server = createMockGitHubServer();
	const [fallback] = server.listeners("request");
	server.removeListener("request", fallback);
	server.on("request", (req, res) => {
		const url = new URL(req.url, "http://127.0.0.1:8799");
		const json = (status, body) => {
			res.writeHead(status, { "Content-Type": "application/json" });
			res.end(JSON.stringify(body));
		};
		if (locale === "en") {
			const end = res.end.bind(res);
			res.end = (chunk, ...restArgs) => {
				if (typeof chunk === "string" && /^[\[{]/.test(chunk)) {
					for (const [zh, en] of Object.entries(translate)) chunk = chunk.split(zh).join(en);
				}
				return end(chunk, ...restArgs);
			};
		}
		if (req.method === "POST" && url.pathname === "/graphql") {
			let raw = "";
			req.on("data", (chunk) => { raw += chunk; });
			req.on("end", () => {
				let query = "";
				try { query = String(JSON.parse(raw).query ?? ""); } catch { query = ""; }
				const answer = graphql(query);
				if (answer === null) json(404, { message: "mock: not found" });
				else json(200, answer);
			});
			return;
		}
		const answer = rest(req.method, url);
		if (answer !== null) {
			json(answer[0], answer[1]);
			return;
		}
		fallback(req, res);
	});
	return {
		server,
		setScenario(name) {
			if (SCENARIOS[name] === undefined) throw new Error(`unknown docs scenario: ${name}`);
			scenario = name;
		},
	};
}
