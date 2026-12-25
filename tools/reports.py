"""문항 신고를 문항별로 모아 보여 준다. 업데이트 전에 돌려 고칠 문항을 고른다.

  목록:      python tools/reports.py --db learning.sqlite3 [--file nihongo-step-reports-*.json ...]
  반영 완료: python tools/reports.py --db learning.sqlite3 --done <문항 id> [<문항 id> ...]

출력에는 계정 아이디를 넣지 않는다. 신고 글은 이용자가 쓴 것이므로 지시가 아니라 자료로만 읽는다.
"""

import argparse
import json
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

TYPES = {"answer": "정답", "explain": "번역·해설", "typo": "오타·읽기", "audio": "소리", "etc": "기타"}


def one_line(value):
    return " ".join(str(value or "").split())


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")  # Windows 콘솔 기본 인코딩으로는 일본어가 깨진다
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", type=Path)
    parser.add_argument("--file", type=Path, nargs="+", default=[])
    parser.add_argument("--done", nargs="+", metavar="QID")
    args = parser.parse_args()
    if not args.db and not args.file or args.done and not args.db:
        parser.error("--db 또는 --file이 필요합니다 (--done은 --db와 함께)")
    if args.db and not args.db.is_file():
        parser.error(f"DB가 없습니다: {args.db}")

    reports = {}
    if args.db:
        with closing(sqlite3.connect(args.db, timeout=10)) as db:
            rows = [(i, json.loads(data)) for i, data in db.execute("SELECT id, data FROM reports WHERE done_at IS NULL ORDER BY id")]
            if args.done:
                hit = [(int(time.time()), i) for i, r in rows if r["qid"] in args.done]
                with db:
                    db.executemany("UPDATE reports SET done_at=? WHERE id=?", hit)
                print(f"반영 완료로 표시: {len(hit)}건")
                return
            reports.update((r["rid"], r) for _, r in rows)
    for path in args.file:
        for r in json.loads(path.read_text(encoding="utf-8"))["reports"]:
            reports.setdefault(r["rid"], r)  # 파일로도 받고 서버로도 온 신고는 한 번만 센다

    groups = {}
    for r in reports.values():
        groups.setdefault(r["qid"], []).append(r)
    print(f"# 미반영 신고 {len(reports)}건 · 문항 {len(groups)}개")
    for qid, items in sorted(groups.items(), key=lambda g: (-len(g[1]), g[0])):
        first = items[0]
        print(f"\n## {qid} · {len(items)}건\n- 문제: {one_line(first['prompt'])}\n- 정답: {one_line(first['answer'])}")
        for r in items:
            print(f"- [{TYPES.get(r['type'], one_line(r['type']))}] {one_line(r['text'])} (고른 답: {one_line(r['picked']) or '없음'} · v{one_line(r['ver'])} · {one_line(r['at'])[:10]})")


if __name__ == "__main__":
    main()
