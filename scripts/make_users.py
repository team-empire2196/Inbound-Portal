#!/usr/bin/env python3
"""
make_users.py - create/update config/users.json with SHA-256 password hashes.

Usage examples:
  python scripts/make_users.py --init --admin-user admin --admin-password 'SECRET' --agent-common-password 'SECRET'
  python scripts/make_users.py --set-agent-password genex.name 'PersonalPass'
  python scripts/make_users.py --remove-agent-password genex.name
  python scripts/make_users.py --set-tl tl.login 'Pass' --tl-id 878 --tl-name "Soyed Jannat"
  python scripts/make_users.py --list

Notes:
- Admin user is stored lowercased (case-insensitive login). Passwords are case-sensitive.
- Agent login is Genex ID (case-insensitive). Common password applies unless an individual password exists.
- NEVER store plain passwords in users.json. This script prints hashes only when needed.
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
USERS_PATH = ROOT / "config" / "users.json"


def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def load_users() -> dict:
    if USERS_PATH.exists():
        return json.loads(USERS_PATH.read_text(encoding="utf-8"))
    return {
        "_warning": "Store ONLY SHA-256 hashes. Never plain passwords.",
        "admin": {"user": "admin", "passwordHash": ""},
        "agentCommonPasswordHash": "",
        "individualPasswords": {},
        "teamLeaders": {}
    }


def save_users(data: dict) -> None:
    USERS_PATH.parent.mkdir(parents=True, exist_ok=True)
    USERS_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Saved: {USERS_PATH}")
    # Also update deployed root users.json if this repo is used as a flat site
    root_users = ROOT / "users.json"
    if root_users.exists() or (ROOT / "index.html").exists():
        root_users.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Saved: {root_users}")


def prompt_secret(label: str) -> str:
    v = getpass.getpass(label)
    if not v:
        raise SystemExit("Empty password is not allowed.")
    return v


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--init", action="store_true", help="Create users.json if missing")
    ap.add_argument("--admin-user")
    ap.add_argument("--admin-password")
    ap.add_argument("--agent-common-password")
    ap.add_argument("--set-agent-password", nargs=2, metavar=("GENEX_ID", "PASSWORD"))
    ap.add_argument("--remove-agent-password", metavar="GENEX_ID")
    ap.add_argument("--set-tl", nargs=2, metavar=("TL_LOGIN", "PASSWORD"))
    ap.add_argument("--tl-id")
    ap.add_argument("--tl-name")
    ap.add_argument("--remove-tl", metavar="TL_LOGIN")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    users = load_users()
    changed = False

    if args.init:
        changed = True
        print("Initialized users config (or loaded existing).")

    if args.admin_user:
        users.setdefault("admin", {})["user"] = args.admin_user.strip().lower()
        changed = True
    if args.admin_password:
        users.setdefault("admin", {})["passwordHash"] = sha256_hex(args.admin_password)
        changed = True
    if args.agent_common_password:
        users["agentCommonPasswordHash"] = sha256_hex(args.agent_common_password)
        changed = True

    if args.set_agent_password:
        genex, pw = args.set_agent_password
        users.setdefault("individualPasswords", {})[genex.strip().lower()] = sha256_hex(pw)
        changed = True
        print(f"Set individual password hash for agent: {genex.strip().lower()}")

    if args.remove_agent_password:
        key = args.remove_agent_password.strip().lower()
        users.setdefault("individualPasswords", {}).pop(key, None)
        changed = True
        print(f"Removed individual password for agent: {key}")

    if args.set_tl:
        login, pw = args.set_tl
        entry = users.setdefault("teamLeaders", {}).setdefault(login.strip().lower(), {})
        entry["passwordHash"] = sha256_hex(pw)
        if args.tl_id:
            entry["tlId"] = str(args.tl_id).strip()
        if args.tl_name:
            entry["name"] = args.tl_name.strip()
        changed = True
        print(f"Set team leader: {login.strip().lower()}")

    if args.remove_tl:
        key = args.remove_tl.strip().lower()
        users.setdefault("teamLeaders", {}).pop(key, None)
        changed = True
        print(f"Removed team leader: {key}")

    if args.list:
        safe = json.loads(json.dumps(users))
        # redact hashes
        if safe.get("admin", {}).get("passwordHash"):
            safe["admin"]["passwordHash"] = "***set***"
        if safe.get("agentCommonPasswordHash"):
            safe["agentCommonPasswordHash"] = "***set***"
        for k in list(safe.get("individualPasswords", {}).keys()):
            safe["individualPasswords"][k] = "***set***"
        for k, v in safe.get("teamLeaders", {}).items():
            if isinstance(v, dict) and v.get("passwordHash"):
                v["passwordHash"] = "***set***"
        print(json.dumps(safe, indent=2, ensure_ascii=False))

    if changed:
        save_users(users)
    elif not args.list:
        ap.print_help()


if __name__ == "__main__":
    main()
