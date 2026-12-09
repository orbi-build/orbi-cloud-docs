#!/usr/bin/env python3
"""本地文档截图用（不提交）：用引擎自己的写法渲染演示评论正文。

读标准输入的一份 JSON 清单（每项一条评论的规格），输出 {key: body}。
进度评论、卡住评论、待补充评论全部调用引擎仓的真实写函数，所以隐藏标记
（orbi:run / orbi:progress:v1 / orbi:failure:v1 / orbi:comment=failure）与产品读到的
生产评论同形，不是手写的仿品。写法照抄 orbi-cloud vitest.config.ts 的
orbiProgressContract / orbiCommentContract。

用法：python3 e2e-docs-comments-local.py <引擎仓 src 目录> < specs.json
"""
import inspect
import json
import sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])

from orbi import clarify, language, progress  # noqa: E402
from orbi import failure as failure_module  # noqa: E402
from orbi import progress_summary as ps  # noqa: E402
from orbi.comment_kind import COMMENT_KIND_FAILURE, comment_kind_marker  # noqa: E402
from orbi.failure import DISPOSITIONS, Failure  # noqa: E402
from orbi.progress import RunContext, progress_body, progress_state  # noqa: E402

NL = chr(10)


def lang_kw(fn, code):
    return {"language_code": code} if "language_code" in inspect.signature(fn).parameters else {}


def render_progress(spec):
    code = spec.get("lang", language.DEFAULT_LANGUAGE)
    ps.utc_now_iso = lambda: spec["reported_at"]
    ctx = RunContext(
        run_id=spec["run"], issue=spec["issue"], branch=spec["branch"],
        worktree=Path.cwd(), source_repo=spec["repo"],
    )
    state = progress_state(
        ctx, title=spec["title"], role=spec["role"], started=0.0,
        pr_url=spec.get("pr"), review_round=spec.get("review_round", 1),
        priority="normal", step=spec.get("step"),
        activity=spec.get("activity"),
        **lang_kw(progress_state, code),
    )
    return progress_body(state)


def render_failure(spec):
    code = spec.get("lang", language.DEFAULT_LANGUAGE)
    action_code, retry_safe = DISPOSITIONS[spec["reason_code"]]
    record = Failure(
        reason_code=spec["reason_code"], action_code=action_code,
        retry_safe=retry_safe, outcome="blocked",
    )
    scene = NL.join([
        f"- run: {spec['run']}",
        f"- role: {spec.get('role', 'implement')}",
        f"- branch: {spec['branch']}",
    ])
    full = NL.join([
        progress.run_marker(spec["run"]),
        comment_kind_marker(COMMENT_KIND_FAILURE),
        failure_module.failure_comment_body(
            outcome="blocked", action=spec.get("action", ""),
            reason=spec["reason"], diagnosis="", scene=scene, evidence="",
            pr_url=spec.get("pr"), issue=f"{spec['repo']}#{spec['issue']}",
            run_id=spec["run"], failure_record=record,
            **lang_kw(failure_module.failure_comment_body, code),
        ),
    ])
    return progress.format_status_comment(full)


def render_clarify(spec):
    code = spec.get("lang", language.DEFAULT_LANGUAGE)
    verdict = clarify.ClarifyVerdict(passed=False, missing=tuple(spec["missing"]))
    issue = {"number": spec["issue"], "title": spec["title"], "user": {"login": spec["author"]}}
    return clarify.render_comment(issue, verdict, spec["run"], **lang_kw(clarify.render_comment, code))


RENDERERS = {"progress": render_progress, "failure": render_failure, "clarify": render_clarify}

specs = json.load(sys.stdin)
print(json.dumps({spec["key"]: RENDERERS[spec["type"]](spec) for spec in specs}))
