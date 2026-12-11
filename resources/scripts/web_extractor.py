#!/usr/bin/env python3
"""Web-driven Telegram Phone & Username Scraper worker (hardened)."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path

from telethon import TelegramClient, functions
from telethon.errors import (
    ChatAdminRequiredError,
    FloodWaitError,
    PasswordHashInvalidError,
    PhoneCodeExpiredError,
    PhoneCodeInvalidError,
    PhoneNumberInvalidError,
    SessionPasswordNeededError,
)
from telethon.tl.types import (
    Channel,
    Chat,
    User,
    UserStatusEmpty,
    UserStatusLastMonth,
    UserStatusLastWeek,
    UserStatusOffline,
    UserStatusOnline,
    UserStatusRecently,
)

DEFAULT_API_ID = int(os.getenv("TELEGRAM_API_ID", os.getenv("API_ID", "39112645")))
DEFAULT_API_HASH = os.getenv("TELEGRAM_API_HASH", os.getenv("API_HASH", "8a59e28e2343d35ee1495b3e2c214be9")).strip()


def write_json_atomic(path: Path, payload: dict) -> None:
    if not path.parent.exists():
        return
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def format_last_seen(status: object) -> str:
    if isinstance(status, UserStatusOnline):
        return "Online"
    if isinstance(status, UserStatusOffline):
        was_online = getattr(status, "was_online", None)
        if was_online is not None:
            return was_online.strftime("%Y-%m-%d %H:%M:%S")
        return "Offline"
    if isinstance(status, UserStatusRecently):
        return "Recently"
    if isinstance(status, UserStatusLastWeek):
        return "Within a week"
    if isinstance(status, UserStatusLastMonth):
        return "Within a month"
    if isinstance(status, UserStatusEmpty) or status is None:
        return "Long time ago"
    return "Long time ago"


def sanitize_cell(value: str | None) -> str:
    cleaned = re.sub(r"[\r\n\t]+", " ", (value or "")).strip()
    return cleaned or "-"


def normalize_phone(raw: str) -> str:
    digits = re.sub(r"\D", "", raw or "")
    return f"+{digits}" if digits else ""


def should_stop(session_dir: Path) -> bool:
    return (not session_dir.exists()) or (session_dir / "stop.flag").exists()


async def cmd_send_code(session_dir: Path, phone: str) -> dict:
    session_dir.mkdir(parents=True, exist_ok=True)
    clean_phone = normalize_phone(phone)
    if len(re.sub(r"\D", "", clean_phone)) < 7:
        return {"ok": False, "status": "error", "message": "Nomor HP tidak valid."}

    session_file = session_dir / "telegram.session"
    client = TelegramClient(str(session_file), DEFAULT_API_ID, DEFAULT_API_HASH, timeout=15)
    try:
        await client.connect()
        if await client.is_user_authorized():
            me = await client.get_me()
            return {
                "ok": True,
                "status": "already_authorized",
                "phone": clean_phone,
                "account": {
                    "phone": f"+{me.phone}" if getattr(me, "phone", None) else clean_phone,
                    "username": f"@{me.username}" if getattr(me, "username", None) else "-",
                    "name": " ".join(p for p in (getattr(me, "first_name", ""), getattr(me, "last_name", "")) if p).strip() or "-",
                },
                "message": "Sesi sudah aktif, langsung memulai scrape.",
            }

        sent = await client.send_code_request(clean_phone)
        return {
            "ok": True,
            "status": "otp_required",
            "phone": clean_phone,
            "phone_code_hash": sent.phone_code_hash,
            "message": f"Kode OTP dikirim ke {clean_phone}.",
        }
    except PhoneNumberInvalidError:
        return {"ok": False, "status": "error", "message": "Nomor HP Telegram tidak valid."}
    except FloodWaitError as exc:
        return {"ok": False, "status": "error", "message": f"Terlalu banyak percobaan. Tunggu {exc.seconds} detik."}
    except Exception as exc:
        return {"ok": False, "status": "error", "message": f"Gagal mengirim OTP: {exc}"}
    finally:
        await client.disconnect()


async def cmd_verify(
    session_dir: Path,
    phone: str,
    code: str,
    phone_code_hash: str,
    password: str | None,
    step: str = "otp",
) -> dict:
    clean_phone = normalize_phone(phone)
    session_file = session_dir / "telegram.session"
    client = TelegramClient(str(session_file), DEFAULT_API_ID, DEFAULT_API_HASH, timeout=15)
    try:
        await client.connect()
        if not await client.is_user_authorized():
            if step == "password" or (password and not code):
                if not password:
                    return {
                        "ok": False,
                        "status": "password_required",
                        "message": "Masukkan password 2FA Telegram.",
                    }
                await client.sign_in(password=password)
            else:
                try:
                    await client.sign_in(
                        phone=clean_phone,
                        code=code.strip(),
                        phone_code_hash=phone_code_hash.strip(),
                    )
                except SessionPasswordNeededError:
                    if password:
                        await client.sign_in(password=password)
                    else:
                        return {
                            "ok": False,
                            "status": "password_required",
                            "message": "Akun ini mengaktifkan Verifikasi 2 Langkah (2FA). Masukkan password 2FA.",
                        }

        me = await client.get_me()
        return {
            "ok": True,
            "status": "authorized",
            "account": {
                "phone": f"+{me.phone}" if getattr(me, "phone", None) else clean_phone,
                "username": f"@{me.username}" if getattr(me, "username", None) else "-",
                "name": " ".join(p for p in (getattr(me, "first_name", ""), getattr(me, "last_name", "")) if p).strip() or "-",
            },
            "message": "Login berhasil! Memulai proses scrape...",
        }
    except PhoneCodeInvalidError:
        return {"ok": False, "status": "error", "message": "Kode OTP salah."}
    except PhoneCodeExpiredError:
        return {"ok": False, "status": "error", "message": "Kode OTP sudah kadaluarsa. Kirim ulang OTP."}
    except PasswordHashInvalidError:
        return {"ok": False, "status": "password_required", "message": "Password 2FA salah. Silakan coba lagi."}
    except SessionPasswordNeededError:
        return {
            "ok": False,
            "status": "password_required",
            "message": "Akun ini mengaktifkan Verifikasi 2 Langkah (2FA). Masukkan password 2FA.",
        }
    except FloodWaitError as exc:
        return {"ok": False, "status": "error", "message": f"Terkena FloodWait Telegram ({exc.seconds} detik)."}
    except Exception as exc:
        return {"ok": False, "status": "error", "message": f"Gagal verifikasi: {exc}"}
    finally:
        await client.disconnect()


async def _inspect_group_visibility(client: TelegramClient, entity: Channel | Chat) -> tuple[int | None, bool]:
    if isinstance(entity, Chat):
        return getattr(entity, "participants_count", None), False

    count = getattr(entity, "participants_count", None)
    try:
        full = await client(functions.channels.GetFullChannelRequest(entity))
        full_chat = getattr(full, "full_chat", None)
        if full_chat is not None:
            if getattr(full_chat, "participants_count", None) is not None:
                count = full_chat.participants_count
            is_hidden = bool(getattr(full_chat, "participants_hidden", False)) or (
                getattr(full_chat, "can_view_participants", True) is False
            )
            return count, is_hidden
    except FloodWaitError as exc:
        await asyncio.sleep(min(exc.seconds + 1, 15))
    except Exception:
        pass
    return count, False


async def cmd_scrape(session_dir: Path) -> None:
    if should_stop(session_dir):
        return

    pid_path = session_dir / "scraper.pid"
    pid_path.write_text(str(os.getpid()), encoding="utf-8")

    status_path = session_dir / "status.json"
    results_path = session_dir / "results.jsonl"
    session_file = session_dir / "telegram.session"

    state = {
        "status": "running",
        "phase": "Menghubungkan ke sesi Telegram...",
        "total_groups": 0,
        "groups_done": 0,
        "current_group": "",
        "total_found": 0,
        "premium_count": 0,
        "regular_count": 0,
        "error": None,
        "started_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "finished_at": None,
    }
    write_json_atomic(status_path, state)

    seen_user_ids: set[int] = set()
    seen_phones: set[str] = set()
    row_no = 0

    results_fh = results_path.open("a", encoding="utf-8")

    def record_user(entity: object) -> None:
        nonlocal row_no
        if should_stop(session_dir):
            return
        if not isinstance(entity, User) or entity.bot or entity.deleted:
            return
        if entity.id in seen_user_ids:
            return
        seen_user_ids.add(entity.id)

        raw_phone = getattr(entity, "phone", None)
        if not raw_phone:
            return
        digits = re.sub(r"\D", "", str(raw_phone))
        if not digits or digits in seen_phones:
            return
        seen_phones.add(digits)

        row_no += 1
        is_prem = bool(getattr(entity, "premium", False))
        uname = getattr(entity, "username", None)
        last_seen = format_last_seen(getattr(entity, "status", None))
        if getattr(entity, "mutual_contact", False):
            mutual_status = "MUTUAL"
        elif getattr(entity, "contact", False):
            mutual_status = "CONTACT"
        else:
            mutual_status = "NON-MUTUAL"
        full_name = sanitize_cell(
            " ".join(p for p in (getattr(entity, "first_name", ""), getattr(entity, "last_name", "")) if p)
        )
        row = {
            "no": row_no,
            "phone": f"+{digits}",
            "digits": digits,
            "username": f"@{uname}" if uname else "-",
            "user_id": str(entity.id),
            "last_seen": last_seen,
            "mutual_status": mutual_status,
            "name": full_name,
            "is_premium": is_prem,
        }
        if not should_stop(session_dir):
            results_fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            results_fh.flush()

        state["total_found"] = row_no
        if is_prem:
            state["premium_count"] += 1
        else:
            state["regular_count"] += 1

    client = TelegramClient(str(session_file), DEFAULT_API_ID, DEFAULT_API_HASH, timeout=15)
    try:
        await client.connect()
        if not await client.is_user_authorized():
            state["status"] = "error"
            state["error"] = "Sesi Telegram tidak terotorisasi."
            write_json_atomic(status_path, state)
            return

        # 1. Contacts
        if not should_stop(session_dir):
            state["phase"] = "Mengambil daftar kontak..."
            write_json_atomic(status_path, state)
            try:
                res = await client(functions.contacts.GetContactsRequest(hash=0))
                for u in getattr(res, "users", []):
                    if should_stop(session_dir):
                        break
                    record_user(u)
            except FloodWaitError as exc:
                await asyncio.sleep(min(exc.seconds + 1, 15))
            except Exception:
                pass
            write_json_atomic(status_path, state)

        # 2. Dialogs + Collect Groups
        groups: list[tuple[str, Channel | Chat]] = []
        if not should_stop(session_dir):
            state["phase"] = "Memindai percakapan & daftar grup..."
            write_json_atomic(status_path, state)
            async for dialog in client.iter_dialogs():
                if should_stop(session_dir):
                    break
                entity = dialog.entity
                record_user(entity)
                if isinstance(entity, (Chat, Channel)) and (
                    isinstance(entity, Chat)
                    or getattr(entity, "megagroup", False)
                    or getattr(entity, "gigagroup", False)
                ):
                    title = dialog.name or str(entity.id)
                    groups.append((title, entity))

            state["total_groups"] = len(groups)
            write_json_atomic(status_path, state)

        # 3. Scan visible groups (parallel 3x like extractor.py)
        sem = asyncio.Semaphore(3)
        last_flush = time.monotonic()

        async def scan_group(idx: int, title: str, entity: Channel | Chat) -> None:
            nonlocal last_flush
            async with sem:
                if should_stop(session_dir):
                    return
                state["current_group"] = title
                state["phase"] = f"Memindai grup [{idx}/{len(groups)}]: {title}"
                if time.monotonic() - last_flush >= 0.6:
                    write_json_atomic(status_path, state)
                    last_flush = time.monotonic()

                _, is_hidden = await _inspect_group_visibility(client, entity)
                if not is_hidden and not should_stop(session_dir):
                    try:
                        async for member in client.iter_participants(entity):
                            if should_stop(session_dir):
                                return
                            record_user(member)
                            if time.monotonic() - last_flush >= 0.8:
                                write_json_atomic(status_path, state)
                                last_flush = time.monotonic()
                    except ChatAdminRequiredError:
                        pass
                    except FloodWaitError as exc:
                        await asyncio.sleep(min(exc.seconds + 1, 30))
                    except Exception:
                        pass

                state["groups_done"] += 1
                write_json_atomic(status_path, state)

        if not should_stop(session_dir):
            await asyncio.gather(*(scan_group(i, t, e) for i, (t, e) in enumerate(groups, start=1)))

        if not should_stop(session_dir):
            state["status"] = "done"
            state["phase"] = "Scrape selesai!"
            state["current_group"] = ""
            state["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            write_json_atomic(status_path, state)
    except Exception as exc:
        if not should_stop(session_dir):
            state["status"] = "error"
            state["error"] = str(exc)
            state["phase"] = "Terjadi kesalahan saat scraping."
            write_json_atomic(status_path, state)
    finally:
        try:
            results_fh.close()
        except Exception:
            pass
        try:
            await client.disconnect()
        except Exception:
            pass


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_send = sub.add_parser("send-code")
    p_send.add_argument("--session-dir", required=True)
    p_send.add_argument("--phone", required=True)

    p_ver = sub.add_parser("verify")
    p_ver.add_argument("--session-dir", required=True)
    p_ver.add_argument("--stdin-json", action="store_true")
    p_ver.add_argument("--phone", default="")
    p_ver.add_argument("--code", default="")
    p_ver.add_argument("--phone-code-hash", default="")
    p_ver.add_argument("--password", default="")
    p_ver.add_argument("--step", default="otp")

    p_scr = sub.add_parser("scrape")
    p_scr.add_argument("--session-dir", required=True)

    args = parser.parse_args()
    session_dir = Path(args.session_dir)

    if args.cmd == "send-code":
        res = asyncio.run(cmd_send_code(session_dir, args.phone))
        print(json.dumps(res, ensure_ascii=False))
    elif args.cmd == "verify":
        phone = args.phone
        code = args.code
        phone_code_hash = args.phone_code_hash
        password = args.password
        step = args.step
        if args.stdin_json:
            raw = sys.stdin.read().strip()
            payload = json.loads(raw) if raw else {}
            phone = str(payload.get("phone", phone))
            code = str(payload.get("code", code))
            phone_code_hash = str(payload.get("phone_code_hash", phone_code_hash))
            password = str(payload.get("password", password))
            step = str(payload.get("step", step))

        res = asyncio.run(
            cmd_verify(
                session_dir,
                phone,
                code,
                phone_code_hash,
                password or None,
                step=step,
            )
        )
        print(json.dumps(res, ensure_ascii=False))
    elif args.cmd == "scrape":
        asyncio.run(cmd_scrape(session_dir))


if __name__ == "__main__":
    main()
