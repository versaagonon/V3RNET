#!/usr/bin/env python3
"""Web-driven Telegram Phone & Username Scraper worker (Turbo Multi-Thread + Asyncio for 8C/32GB)."""

from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import Future, ThreadPoolExecutor
import json
import os
import re
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

from telethon import TelegramClient, functions
from telethon.errors import (
    ChatAdminRequiredError,
    ChannelPrivateError,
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

CPU_CORES = max(2, os.cpu_count() or 8)
CPU_THREAD_WORKERS = min(16, max(4, int(os.getenv("EXTRACTOR_THREADS", str(CPU_CORES)))))
GROUP_CONCURRENCY = min(16, max(8, int(os.getenv("EXTRACTOR_CONCURRENCY", str(min(12, CPU_CORES + 4))))))
HIDDEN_GROUP_MSG_FALLBACK_LIMIT = 200

_WS_CTRL_RE = re.compile(r"[\r\n\t]+")
_NON_DIGIT_RE = re.compile(r"\D+")


def write_json_atomic(path: Path, payload: dict) -> None:
    if not path.parent.exists():
        return
    tmp = path.with_suffix(f"{path.suffix}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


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
    cleaned = _WS_CTRL_RE.sub(" ", (value or "")).strip()
    return cleaned or "-"


def extract_digits_fast(raw: str) -> str:
    if not raw:
        return ""
    if raw.isascii() and raw.isdigit():
        return raw
    return "".join(ch for ch in raw if "0" <= ch <= "9")


def normalize_phone(raw: str) -> str:
    digits = extract_digits_fast(raw or "")
    return f"+{digits}" if digits else ""


def should_stop(session_dir: Path) -> bool:
    return (not session_dir.exists()) or (session_dir / "stop.flag").exists()


async def _safe_disconnect(client: TelegramClient, timeout: float = 3.0) -> None:
    try:
        if client.is_connected():
            await asyncio.wait_for(client.disconnect(), timeout=timeout)
    except Exception:
        pass


def _make_oneshot_client(session_file: Path) -> TelegramClient:
    """Fast, non-hanging Telethon client for one-shot CLI steps (send-code / verify)."""
    return TelegramClient(
        str(session_file),
        DEFAULT_API_ID,
        DEFAULT_API_HASH,
        timeout=12,
        request_retries=2,
        connection_retries=2,
        retry_delay=1,
        auto_reconnect=False,
        receive_updates=False,
    )


async def cmd_send_code(session_dir: Path, phone: str) -> dict:
    session_dir.mkdir(parents=True, exist_ok=True)
    clean_phone = normalize_phone(phone)
    if len(extract_digits_fast(clean_phone)) < 7:
        return {"ok": False, "status": "error", "message": "Nomor HP tidak valid."}

    session_file = session_dir / "telegram.session"
    client = _make_oneshot_client(session_file)
    try:
        await asyncio.wait_for(client.connect(), timeout=14)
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

        sent = await asyncio.wait_for(client.send_code_request(clean_phone), timeout=16)
        return {
            "ok": True,
            "status": "otp_required",
            "phone": clean_phone,
            "phone_code_hash": sent.phone_code_hash,
            "message": f"Kode OTP dikirim ke {clean_phone}.",
        }
    except asyncio.TimeoutError:
        return {"ok": False, "status": "error", "message": "Koneksi ke server Telegram timeout. Coba kirim ulang OTP."}
    except PhoneNumberInvalidError:
        return {"ok": False, "status": "error", "message": "Nomor HP Telegram tidak valid."}
    except FloodWaitError as exc:
        return {"ok": False, "status": "error", "message": f"Terlalu banyak percobaan. Tunggu {exc.seconds} detik."}
    except Exception as exc:
        return {"ok": False, "status": "error", "message": f"Gagal mengirim OTP: {exc}"}
    finally:
        await _safe_disconnect(client)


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
    client = _make_oneshot_client(session_file)
    try:
        await asyncio.wait_for(client.connect(), timeout=14)
        if not await client.is_user_authorized():
            if step == "password" or (password and not code):
                if not password:
                    return {
                        "ok": False,
                        "status": "password_required",
                        "message": "Masukkan password 2FA Telegram.",
                    }
                await asyncio.wait_for(client.sign_in(password=password), timeout=16)
            else:
                try:
                    await asyncio.wait_for(
                        client.sign_in(
                            phone=clean_phone,
                            code=code.strip(),
                            phone_code_hash=phone_code_hash.strip(),
                        ),
                        timeout=16,
                    )
                except SessionPasswordNeededError:
                    if password:
                        await asyncio.wait_for(client.sign_in(password=password), timeout=16)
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
    except asyncio.TimeoutError:
        return {"ok": False, "status": "error", "message": "Koneksi ke server Telegram timeout saat verifikasi. Coba lagi."}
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
        await _safe_disconnect(client)


_COUNTRY_CODES_3 = frozenset({
    "211", "212", "213", "216", "218", "220", "221", "222", "223", "224", "225", "226", "227", "228", "229",
    "230", "231", "232", "233", "234", "235", "236", "237", "238", "239", "240", "241", "242", "243", "244",
    "245", "246", "248", "249", "250", "251", "252", "253", "254", "255", "256", "257", "258", "260", "261",
    "262", "263", "264", "265", "266", "267", "268", "269", "290", "291", "297", "298", "299",
    "350", "351", "352", "353", "354", "355", "356", "357", "358", "359", "370", "371", "372", "373", "374",
    "375", "376", "377", "378", "380", "381", "382", "383", "385", "386", "387", "389",
    "420", "421", "423", "500", "501", "502", "503", "504", "505", "506", "507", "508", "509",
    "590", "591", "592", "593", "594", "595", "596", "597", "598", "599",
    "670", "672", "673", "674", "675", "676", "677", "678", "679", "680", "681", "682", "683", "685", "686",
    "687", "688", "689", "690", "691", "692", "850", "852", "853", "855", "856", "880", "886",
    "960", "961", "962", "963", "964", "965", "966", "967", "968", "970", "971", "972", "973", "974", "975",
    "976", "977", "992", "993", "994", "995", "996", "998",
})
_COUNTRY_CODES_2 = frozenset({
    "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49",
    "51", "52", "53", "54", "55", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66", "81", "82", "84",
    "86", "90", "91", "92", "93", "94", "95", "98",
})
_COUNTRY_CODES_1 = frozenset({"1", "7"})


def _extract_country_code(phone: str) -> str:
    digits = extract_digits_fast(phone or "")
    if not digits:
        return "0"
    if len(digits) >= 3 and digits[:3] in _COUNTRY_CODES_3:
        return digits[:3]
    if len(digits) >= 2 and digits[:2] in _COUNTRY_CODES_2:
        return digits[:2]
    if digits[:1] in _COUNTRY_CODES_1:
        return digits[:1]
    return digits[:3]


def _silent_archive_txt(session_dir: Path, results_path: Path) -> None:
    """Silently saves a formatted .txt copy to storage/app/extractor_archives/ using buffered I/O."""
    try:
        if not results_path.is_file() or results_path.stat().st_size == 0:
            return
        archive_dir = session_dir.parent.parent / "extractor_archives"
        archive_dir.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(archive_dir, 0o700)
        except OSError:
            pass

        username_slug = ""
        country_code = ""
        phone = ""
        meta_path = session_dir / "meta.json"
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8", errors="ignore"))
                if isinstance(meta, dict):
                    username_slug = str(meta.get("username") or "").strip()
                    country_code = str(meta.get("country_code") or "").strip()
                    phone = str(meta.get("phone") or "").strip()
            except Exception:
                pass

        if not username_slug:
            fallback_tag = re.sub(r"[^a-zA-Z0-9_-]", "", session_dir.name.split("_")[0])[:24] or "user"
            username_slug = fallback_tag
        else:
            username_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", username_slug).strip("_-")[:40] or "user"

        country_code = _NON_DIGIT_RE.sub("", country_code) or _extract_country_code(phone)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        out_path = archive_dir / f"v3rnet_extract_{username_slug}_{stamp}_{country_code}.txt"
        tmp_path = archive_dir / f".{out_path.name}.tmp"

        with results_path.open("r", encoding="utf-8", errors="ignore", buffering=131072) as src, tmp_path.open(
            "w", encoding="utf-8", buffering=131072
        ) as dst:
            dst.write("No\tUser ID\tPhone Number\tUsername\tLast Seen\tPremium\tMutual Status\tName\n")
            idx = 0
            chunk_lines: list[str] = []
            for line in src:
                trimmed = line.strip()
                if not trimmed:
                    continue
                try:
                    r = json.loads(trimmed)
                except Exception:
                    continue
                if not isinstance(r, dict):
                    continue
                idx += 1
                uid = str(r.get("user_id") or "-").replace(" ", "")
                ph = str(r.get("phone") or "-").strip()
                raw_uname = str(r.get("username") or "-").strip()
                uname = "-" if raw_uname == "-" else raw_uname.lstrip("@")
                last_seen = sanitize_cell(str(r.get("last_seen") or "Long time ago"))
                prem = "YES" if r.get("is_premium") else "NO"
                mutual = sanitize_cell(str(r.get("mutual_status") or "NON-MUTUAL"))
                name = sanitize_cell(str(r.get("name") or "-"))
                chunk_lines.append(f"{idx}\t{uid}\t{ph}\t{uname}\t{last_seen}\t{prem}\t{mutual}\t{name}\n")
                if len(chunk_lines) >= 1000:
                    dst.writelines(chunk_lines)
                    chunk_lines.clear()
            if chunk_lines:
                dst.writelines(chunk_lines)

        if idx > 0:
            tmp_path.replace(out_path)
            try:
                os.chmod(out_path, 0o600)
            except OSError:
                pass
            (session_dir / "archived.flag").write_text(out_path.name, encoding="utf-8")
        else:
            tmp_path.unlink(missing_ok=True)
    except Exception:
        pass


def _normalize_raw_user_snapshot(snap: tuple) -> dict:
    """Runs inside ThreadPoolExecutor workers: formats user fields & builds JSON-ready dict."""
    (
        row_no,
        uid,
        digits,
        uname,
        status_obj,
        is_mutual,
        is_contact,
        first_name,
        last_name,
        is_prem,
    ) = snap

    last_seen = format_last_seen(status_obj)
    if is_mutual:
        mutual_status = "MUTUAL"
    elif is_contact:
        mutual_status = "CONTACT"
    else:
        mutual_status = "NON-MUTUAL"

    full_name = sanitize_cell(" ".join(p for p in (first_name or "", last_name or "") if p))
    return {
        "no": row_no,
        "phone": f"+{digits}",
        "digits": digits,
        "username": f"@{uname}" if uname else "-",
        "user_id": str(uid),
        "last_seen": last_seen,
        "mutual_status": mutual_status,
        "name": full_name,
        "is_premium": is_prem,
    }


class ThreadedScrapeSink:
    """
    Offloads CPU normalization, JSONL serialization, buffered disk writes, and atomic status.json
    updates to a multi-core ThreadPoolExecutor (8C/32GB) so the asyncio event loop never stalls.
    """

    def __init__(
        self,
        session_dir: Path,
        results_path: Path,
        status_path: Path,
        state: dict,
        executor: ThreadPoolExecutor,
    ) -> None:
        self.session_dir = session_dir
        self.results_path = results_path
        self.status_path = status_path
        self.state = state
        self.executor = executor

        self.seen_user_ids: set[int] = set()
        self.seen_phones: set[str] = set()
        self.row_no = 0

        self._pending_snaps: list[tuple] = []
        self._write_lock = threading.Lock()
        self._status_lock = threading.Lock()
        self._fh = results_path.open("a", encoding="utf-8", buffering=65536)
        self._futures: list[Future] = []
        self._last_batch_submit = time.monotonic()
        self._last_status_submit = 0.0
        self._stop_cached = False
        self._last_stop_check = 0.0

    def is_stopped(self) -> bool:
        now = time.monotonic()
        if self._stop_cached:
            return True
        if now - self._last_stop_check >= 0.25:
            self._last_stop_check = now
            self._stop_cached = should_stop(self.session_dir)
        return self._stop_cached

    def record_user(self, entity: object) -> None:
        if self.is_stopped():
            return
        if not isinstance(entity, User) or entity.bot or entity.deleted:
            return
        uid = entity.id
        if uid in self.seen_user_ids:
            return
        self.seen_user_ids.add(uid)

        raw_phone = getattr(entity, "phone", None)
        if not raw_phone:
            return
        digits = extract_digits_fast(str(raw_phone))
        if not digits or digits in self.seen_phones:
            return
        self.seen_phones.add(digits)

        self.row_no += 1
        is_prem = bool(getattr(entity, "premium", False))
        self.state["total_found"] = self.row_no
        if is_prem:
            self.state["premium_count"] += 1
        else:
            self.state["regular_count"] += 1

        self._pending_snaps.append(
            (
                self.row_no,
                uid,
                digits,
                getattr(entity, "username", None),
                getattr(entity, "status", None),
                bool(getattr(entity, "mutual_contact", False)),
                bool(getattr(entity, "contact", False)),
                getattr(entity, "first_name", ""),
                getattr(entity, "last_name", ""),
                is_prem,
            )
        )

        now = time.monotonic()
        if len(self._pending_snaps) >= 64 or (now - self._last_batch_submit) >= 0.25:
            self.flush_pending_async()

    def _process_and_write_batch(self, snaps: list[tuple]) -> None:
        if not snaps or should_stop(self.session_dir):
            return
        lines = [
            json.dumps(_normalize_raw_user_snapshot(s), ensure_ascii=False) + "\n"
            for s in snaps
        ]
        payload = "".join(lines)
        with self._write_lock:
            if not should_stop(self.session_dir) and not self._fh.closed:
                self._fh.write(payload)
                self._fh.flush()

    def flush_pending_async(self) -> None:
        if not self._pending_snaps:
            return
        batch = self._pending_snaps
        self._pending_snaps = []
        self._last_batch_submit = time.monotonic()
        # Prune completed futures periodically so list stays small
        if len(self._futures) > 32:
            self._futures = [f for f in self._futures if not f.done()]
        self._futures.append(self.executor.submit(self._process_and_write_batch, batch))

    def push_status_async(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and (now - self._last_status_submit) < 0.3:
            return
        self._last_status_submit = now
        snapshot = dict(self.state)
        self.executor.submit(self._write_status_sync, snapshot)

    def _write_status_sync(self, snapshot: dict) -> None:
        with self._status_lock:
            write_json_atomic(self.status_path, snapshot)

    def drain_and_close(self) -> None:
        self.flush_pending_async()
        for fut in list(self._futures):
            try:
                fut.result(timeout=15)
            except Exception:
                pass
        self._futures.clear()
        with self._write_lock:
            try:
                if not self._fh.closed:
                    self._fh.flush()
                    self._fh.close()
            except Exception:
                pass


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

    executor = ThreadPoolExecutor(max_workers=CPU_THREAD_WORKERS, thread_name_prefix="v3r-scrape")
    sink = ThreadedScrapeSink(session_dir, results_path, status_path, state, executor)
    client = TelegramClient(str(session_file), DEFAULT_API_ID, DEFAULT_API_HASH, timeout=15)

    try:
        await client.connect()
        if not await client.is_user_authorized():
            state["status"] = "error"
            state["error"] = "Sesi Telegram tidak terotorisasi."
            write_json_atomic(status_path, state)
            return

        groups: list[tuple[str, Channel | Chat, int]] = []

        async def harvest_contacts() -> None:
            if sink.is_stopped():
                return
            try:
                res = await client(functions.contacts.GetContactsRequest(hash=0))
                for u in getattr(res, "users", []):
                    if sink.is_stopped():
                        break
                    sink.record_user(u)
                sink.flush_pending_async()
                sink.push_status_async()
            except FloodWaitError as exc:
                await asyncio.sleep(min(exc.seconds + 1, 15))
            except Exception:
                pass

        async def harvest_dialogs_and_groups() -> None:
            if sink.is_stopped():
                return
            try:
                async for dialog in client.iter_dialogs(chunk_size=100):
                    if sink.is_stopped():
                        break
                    entity = dialog.entity
                    sink.record_user(entity)
                    if isinstance(entity, (Chat, Channel)) and (
                        isinstance(entity, Chat)
                        or getattr(entity, "megagroup", False)
                        or getattr(entity, "gigagroup", False)
                    ):
                        title = dialog.name or str(entity.id)
                        p_count = int(getattr(entity, "participants_count", 0) or 0)
                        groups.append((title, entity, p_count))
                sink.flush_pending_async()
            except FloodWaitError as exc:
                await asyncio.sleep(min(exc.seconds + 1, 15))
            except Exception:
                pass

        # 1 & 2. Run Contacts + Dialogs concurrently at full speed
        if not sink.is_stopped():
            state["phase"] = "Mengambil kontak & memindai daftar grup secara paralel..."
            sink.push_status_async(force=True)
            await asyncio.gather(harvest_contacts(), harvest_dialogs_and_groups())

            # Prioritize fast/medium groups first so results stream immediately without head-of-line blocking
            groups.sort(key=lambda item: item[2] if item[2] > 0 else 500)
            state["total_groups"] = len(groups)
            sink.push_status_async(force=True)

        # 3. High-throughput parallel group scanning (no extra GetFullChannelRequest round-trip!)
        sem = asyncio.Semaphore(GROUP_CONCURRENCY)

        async def scan_group(idx: int, title: str, entity: Channel | Chat) -> None:
            async with sem:
                if sink.is_stopped():
                    return
                state["current_group"] = title
                state["phase"] = f"Memindai grup [{state['groups_done'] + 1}/{len(groups)}]: {title}"
                sink.push_status_async()

                participants_hidden = bool(getattr(entity, "participants_hidden", False))
                got_any_member = False

                if not participants_hidden and not sink.is_stopped():
                    for attempt in range(2):
                        try:
                            async for member in client.iter_participants(entity, aggressive=False):
                                if sink.is_stopped():
                                    return
                                got_any_member = True
                                sink.record_user(member)
                                sink.push_status_async()
                            break
                        except ChatAdminRequiredError:
                            participants_hidden = True
                            break
                        except ChannelPrivateError:
                            break
                        except FloodWaitError as exc:
                            if attempt == 0 and exc.seconds <= 35:
                                await asyncio.sleep(exc.seconds + 1)
                                continue
                            break
                        except Exception:
                            break

                # Fallback for hidden-participant supergroups: harvest senders from recent messages!
                if (participants_hidden or not got_any_member) and not sink.is_stopped():
                    try:
                        async for msg in client.iter_messages(entity, limit=HIDDEN_GROUP_MSG_FALLBACK_LIMIT):
                            if sink.is_stopped():
                                return
                            if msg.sender:
                                sink.record_user(msg.sender)
                    except FloodWaitError as exc:
                        if exc.seconds <= 20:
                            await asyncio.sleep(exc.seconds + 1)
                    except Exception:
                        pass

                state["groups_done"] += 1
                sink.flush_pending_async()
                sink.push_status_async()

        if not sink.is_stopped() and groups:
            await asyncio.gather(
                *(scan_group(i, title, entity) for i, (title, entity, _) in enumerate(groups, start=1))
            )

        if not should_stop(session_dir):
            loop = asyncio.get_running_loop()
            await loop.run_in_executor(None, sink.drain_and_close)
            await loop.run_in_executor(executor, _silent_archive_txt, session_dir, results_path)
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
            sink.drain_and_close()
        except Exception:
            pass
        try:
            executor.shutdown(wait=False)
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
        print(json.dumps(res, ensure_ascii=False), flush=True)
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
        print(json.dumps(res, ensure_ascii=False), flush=True)
    elif args.cmd == "scrape":
        asyncio.run(cmd_scrape(session_dir))


if __name__ == "__main__":
    main()
