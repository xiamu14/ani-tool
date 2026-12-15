#!/usr/bin/env python3
"""Bridge cookies between RoxyBrowser (via CDP) or JSON snapshots and a gflow profile.

Run with gflow-cli's uv Python (which already bundles playwright):
  /Users/ben/.local/share/uv/tools/gflow-cli/bin/python scripts/gflow-cookie-bridge.py ...
"""

from __future__ import annotations

import argparse
import json
import os
import stat
import sys
from pathlib import Path
from typing import Any

GOOGLE_DOMAIN_SUFFIXES = (
    "google.com",
    "labs.google",
    "googleapis.com",
    "gstatic.com",
    "googleusercontent.com",
    "youtube.com",
)


def _is_google_domain(domain: str) -> bool:
    cleaned = domain.lstrip(".").lower()
    return any(cleaned == s or cleaned.endswith(f".{s}") for s in GOOGLE_DOMAIN_SUFFIXES)


def _sanitize_cookie(raw: dict[str, Any]) -> dict[str, Any]:
    cookie: dict[str, Any] = {
        "name": raw["name"],
        "value": raw["value"],
        "domain": raw["domain"],
        "path": raw.get("path", "/"),
    }
    if "expires" in raw and isinstance(raw["expires"], (int, float)) and raw["expires"] > 0:
        cookie["expires"] = raw["expires"]
    if "httpOnly" in raw:
        cookie["httpOnly"] = bool(raw["httpOnly"])
    if "secure" in raw:
        cookie["secure"] = bool(raw["secure"])
    same_site = raw.get("sameSite")
    if same_site in ("Strict", "Lax", "None"):
        cookie["sameSite"] = same_site
    return cookie


def _launch_profile_context(pw: Any, profile_dir: Path) -> tuple[Any, str]:
    profile_dir.mkdir(parents=True, exist_ok=True)
    common_args = [
        "--disable-blink-features=AutomationControlled",
        "--lang=en-US",
        "--password-store=basic",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--no-first-run",
        "--disable-default-apps",
        "--disable-component-update",
        "--metrics-recording-only",
        "--mute-audio",
        "--renderer-process-limit=1",
    ]
    try:
        ctx = pw.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir),
            channel="chrome",
            headless=True,
            args=common_args,
            ignore_default_args=["--enable-automation"],
        )
        return ctx, "chrome"
    except Exception:
        ctx = pw.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir),
            headless=True,
            args=common_args,
            ignore_default_args=["--enable-automation"],
        )
        return ctx, "internal"


def _write_cookies_to_profile(
    pw: Any,
    profile_dir: Path,
    cookies: list[dict[str, Any]],
    *,
    replace: bool,
) -> dict[str, Any]:
    ctx, strategy = _launch_profile_context(pw, profile_dir)
    try:
        if replace:
            ctx.clear_cookies()
        if cookies:
            ctx.add_cookies(cookies)
    finally:
        ctx.close()

    marker = profile_dir / ".gflow_browser_strategy"
    marker.write_text(strategy, encoding="utf-8")

    mismatch = profile_dir / ".gflow_account_mismatch"
    if mismatch.exists():
        mismatch.unlink()

    domains = sorted({c["domain"] for c in cookies})
    cookie_names = {c["name"] for c in cookies}
    has_google_session = bool(cookie_names & {"SID", "__Secure-1PSID", "__Secure-3PSID"})
    has_flow_cookies = any(
        "flow.google.com" in d or "labs.google" in d for d in domains
    )
    return {
        "ok": True,
        "profileDir": str(profile_dir),
        "cookieCount": len(cookies),
        "strategy": strategy,
        "hasGoogleSession": has_google_session,
        "hasFlowCookies": has_flow_cookies,
        "domains": domains,
    }


def _write_json_secure(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def cmd_export_cdp(args: argparse.Namespace) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.connect_over_cdp(args.ws)
        try:
            if not browser.contexts:
                raise RuntimeError("No browser contexts found on CDP endpoint")
            raw_cookies = browser.contexts[0].cookies()
        finally:
            browser.close()

    filtered = [
        _sanitize_cookie(c)
        for c in raw_cookies
        if args.all_domains or _is_google_domain(str(c.get("domain", "")))
    ]
    if not filtered:
        raise RuntimeError(
            "No matching cookies found in RoxyBrowser context. "
            "Please sign in to https://labs.google/fx/tools/flow first."
        )

    if args.dump:
        _write_json_secure(Path(args.dump).expanduser().resolve(), filtered)

    profile_dir = Path(args.profile_dir).expanduser().resolve()
    with sync_playwright() as pw:
        result = _write_cookies_to_profile(pw, profile_dir, filtered, replace=not args.merge)
    result["exportedFrom"] = "cdp"
    if args.dump:
        result["dumpFile"] = str(Path(args.dump).expanduser().resolve())
    return result


def cmd_import_json(args: argparse.Namespace) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    src = Path(args.input).expanduser().resolve()
    raw = json.loads(src.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise RuntimeError(f"Expected JSON array of cookies in {src}")
    cookies = [
        _sanitize_cookie(c)
        for c in raw
        if args.all_domains or _is_google_domain(str(c.get("domain", "")))
    ]
    with sync_playwright() as pw:
        profile_dir = Path(args.profile_dir).expanduser().resolve()
        result = _write_cookies_to_profile(pw, profile_dir, cookies, replace=not args.merge)
        result["importedFrom"] = str(src)
        return result


def cmd_export_json(args: argparse.Namespace) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    profile_dir = Path(args.profile_dir).expanduser().resolve()
    with sync_playwright() as pw:
        ctx, _ = _launch_profile_context(pw, profile_dir)
        try:
            raw_cookies = ctx.cookies()
        finally:
            ctx.close()

    cookies = [
        _sanitize_cookie(c)
        for c in raw_cookies
        if args.all_domains or _is_google_domain(str(c.get("domain", "")))
    ]
    out = Path(args.output).expanduser().resolve()
    _write_json_secure(out, cookies)
    return {
        "ok": True,
        "profileDir": str(profile_dir),
        "outputFile": str(out),
        "cookieCount": len(cookies),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Bridge cookies into a gflow Chromium profile.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_cdp = sub.add_parser("export-cdp", help="Export cookies from a CDP endpoint into a gflow profile")
    p_cdp.add_argument("--ws", required=True, help="CDP WebSocket URL (ws://...)")
    p_cdp.add_argument("--profile-dir", required=True, help="Target gflow profile_<name> directory")
    p_cdp.add_argument("--dump", help="Optional JSON file path to also save exported cookies")
    p_cdp.add_argument("--all-domains", action="store_true", help="Export all domains instead of Google/Flow only")
    p_cdp.add_argument("--merge", action="store_true", help="Merge into existing cookies instead of replacing")

    p_imp = sub.add_parser("import-json", help="Import cookies from a JSON file into a gflow profile")
    p_imp.add_argument("--input", required=True, help="Input JSON cookie file")
    p_imp.add_argument("--profile-dir", required=True, help="Target gflow profile_<name> directory")
    p_imp.add_argument("--all-domains", action="store_true", help="Import all domains instead of Google/Flow only")
    p_imp.add_argument("--merge", action="store_true", help="Merge into existing cookies instead of replacing")

    p_exp = sub.add_parser("export-json", help="Export cookies from a gflow profile to a JSON file")
    p_exp.add_argument("--profile-dir", required=True, help="Source gflow profile_<name> directory")
    p_exp.add_argument("--output", required=True, help="Output JSON cookie file")
    p_exp.add_argument("--all-domains", action="store_true", help="Export all domains instead of Google/Flow only")

    args = parser.parse_args()
    try:
        if args.command == "export-cdp":
            res = cmd_export_cdp(args)
        elif args.command == "import-json":
            res = cmd_import_json(args)
        else:
            res = cmd_export_json(args)
        sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
        return 0
    except Exception as exc:
        sys.stderr.write(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
