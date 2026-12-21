#!/usr/bin/env python3
"""Telegram Phone & Username Scraper filtered by prefixontraffic.txt and Premium status."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
import threading
from typing import Iterable

from telethon import TelegramClient, functions
from telethon.errors import (
    AuthKeyDuplicatedError,
    AuthKeyUnregisteredError,
    ChatAdminRequiredError,
    FloodWaitError,
    SessionExpiredError,
    SessionPasswordNeededError,
    SessionRevokedError,
    UserDeactivatedBanError,
    UserDeactivatedError,
)
from telethon.tl.types import Channel, Chat, User

try:
    import zenex_core as zc

    R = zc.R
    GRN = zc.GRN
    RED = zc.RED
    YEL = zc.YEL
    CYN = zc.CYN
    MAG = zc.MAG
    WHT = zc.WHT
    GRY = zc.GRY
    AMB = zc.AMB
    GLD = zc.GLD
    BG_GRN = zc.BG_GRN
    BG_GLD = zc.BG_GLD
    BG_CYN = zc.BG_CYN
    LINE_DBL = zc.LINE_DBL
    LINE_SGL = zc.LINE_SGL
except Exception:
    os.system("")
    R = "\033[0m"
    GRN = "\033[92;1m"
    RED = "\033[91;1m"
    YEL = "\033[93;1m"
    CYN = "\033[96;1m"
    MAG = "\033[95;1m"
    WHT = "\033[97;1m"
    GRY = "\033[90m"
    AMB = "\033[38;5;214;1m"
    GLD = "\033[38;5;220;1m"
    BG_GRN = "\033[42;97;1m"
    BG_GLD = "\033[43;30;1m"
    BG_CYN = "\033[46;30;1m"
    LINE_DBL = f"{CYN}{'═' * 88}{R}"
    LINE_SGL = f"{GRY}{'─' * 88}{R}"

DEFAULT_API_ID = int(os.getenv("API_ID", "39112645"))
DEFAULT_API_HASH = os.getenv("API_HASH", "8a59e28e2343d35ee1495b3e2c214be9").strip()

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_SESSIONS_DIR = BASE_DIR / "sessions"
DEFAULT_PREFIX_FILE = BASE_DIR / "prefixontraffic.txt"
DEFAULT_TARGET_PREMIUM_FILE = BASE_DIR / "targetpremium.txt"
DEFAULT_PREMIUM_OUT = BASE_DIR / "scppremium.txt"
DEFAULT_REGULAR_OUT = BASE_DIR / "scpbiasa.txt"
DEFAULT_SCANNED_STATE_FILE = BASE_DIR / "scanned_sessions.json"


def load_prefixes(prefix_file: Path) -> tuple[list[str], dict[int, set[str]], list[int]]:
    """Parse prefixes from prefixontraffic.txt into normalized digit strings."""
    if not prefix_file.exists():
        raise FileNotFoundError(f"File prefix tidak ditemukan: {prefix_file}")

    prefixes: set[str] = set()
    token_pattern = re.compile(r"^\+?[0-9]+(?:[xX]+)?$")

    for raw_line in prefix_file.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue

        parts = line.split()
        if not all(token_pattern.match(part) for part in parts):
            continue

        cleaned_parts = [re.sub(r"[xX]+$", "", part.lstrip("+")) for part in parts]
        cleaned_parts = [p for p in cleaned_parts if p]
        if not cleaned_parts:
            continue

        if len(cleaned_parts) > 1 and all(len(p) >= 4 for p in cleaned_parts):
            # Line containing multiple standalone prefixes (e.g. "85511 85512 85577")
            prefixes.update(cleaned_parts)
        else:
            # Single prefix split by space (e.g. "+263 77" or "227 71")
            prefixes.add("".join(cleaned_parts))

    sorted_prefixes = sorted(prefixes)
    by_length: dict[int, set[str]] = {}
    for p in sorted_prefixes:
        by_length.setdefault(len(p), set()).add(p)
    lengths_desc = sorted(by_length.keys(), reverse=True)
    return sorted_prefixes, by_length, lengths_desc


def match_prefix(phone_digits: str, by_length: dict[int, set[str]], lengths_desc: list[int]) -> str | None:
    """Return matching prefix if phone_digits starts with any configured prefix."""
    for length in lengths_desc:
        if len(phone_digits) >= length and phone_digits[:length] in by_length[length]:
            return phone_digits[:length]
    return None


def load_existing_numbers(out_file: Path) -> set[str]:
    """Read already-saved phone numbers from an output file to prevent duplicates."""
    seen: set[str] = set()
    if not out_file.exists():
        return seen
    for line in out_file.read_text(encoding="utf-8", errors="ignore").splitlines():
        first_col = line.split("|", 1)[0].strip()
        digits = re.sub(r"\D", "", first_col)
        if digits:
            seen.add(digits)
    return seen


def format_entry(phone_digits: str, username: str | None) -> str:
    uname = f"@{username}" if username else "-"
    return f"+{phone_digits} | {uname}"


async def ensure_client_authorized(client: TelegramClient) -> None:
    """Connect and ensure session is authorized (supports interactive login if needed)."""
    await client.connect()
    if await client.is_user_authorized():
        return

    print("\n[!] Session belum login / tidak valid. Memulai login interaktif...")
    phone = input("Masukkan nomor HP (contoh +62812xxxx): ").strip()
    await client.send_code_request(phone)
    code = input("Masukkan kode OTP Telegram: ").strip()
    try:
        await client.sign_in(phone, code)
    except SessionPasswordNeededError:
        password = input("Masukkan password 2FA: ").strip()
        await client.sign_in(password=password)


async def fetch_contacts(client: TelegramClient) -> list[User]:
    """Fetch saved Telegram contacts."""
    try:
        result = await client(functions.contacts.GetContactsRequest(hash=0))
        return [u for u in getattr(result, "users", []) if isinstance(u, User)]
    except FloodWaitError as exc:
        print(f"[FloodWait] Menunggu {exc.seconds + 1}s saat ambil kontak...")
        await asyncio.sleep(exc.seconds + 1)
        return await fetch_contacts(client)
    except Exception as exc:
        print(f"[!] Gagal ambil kontak: {exc}")
        return []


class LiveScraperTracker:
    """Filter, deduplicate, log in real time, and flush matching users to disk."""

    def __init__(
        self,
        by_length: dict[int, set[str]],
        lengths_desc: list[int],
        premium_out: Path,
        regular_out: Path,
        exclude_file: Path,
        overwrite: bool,
    ) -> None:
        self.by_length = by_length
        self.lengths_desc = lengths_desc
        self.premium_out = premium_out
        self.regular_out = regular_out
        self.exclude_file = exclude_file

        self.excluded_numbers = load_existing_numbers(exclude_file)
        self.seen_premium = set() if overwrite else load_existing_numbers(premium_out)
        self.seen_regular = set() if overwrite else load_existing_numbers(regular_out)
        self.seen_user_ids: set[int] = set()

        write_mode = "w" if overwrite else "a"
        self._prem_fh = premium_out.open(write_mode, encoding="utf-8", buffering=65536)
        self._reg_fh = regular_out.open(write_mode, encoding="utf-8", buffering=65536)
        self._io_lock = threading.Lock()
        self._pool = ThreadPoolExecutor(
            max_workers=min(12, max(4, os.cpu_count() or 8)),
            thread_name_prefix="v3r-cli-io",
        )
        self._last_flush = time.monotonic()

        self.added_prem = 0
        self.added_reg = 0
        self.skipped_no_phone = 0
        self.skipped_excluded = 0

    def _write_line(self, is_prem: bool, text: str, force_flush: bool) -> None:
        with self._io_lock:
            fh = self._prem_fh if is_prem else self._reg_fh
            if not fh.closed:
                fh.write(text)
                if force_flush:
                    fh.flush()

    def close(self) -> None:
        try:
            self._pool.shutdown(wait=True)
        except Exception:
            pass
        with self._io_lock:
            try:
                self._prem_fh.flush()
                self._prem_fh.close()
            except Exception:
                pass
            try:
                self._reg_fh.flush()
                self._reg_fh.close()
            except Exception:
                pass

    def process_user(self, entity: object) -> None:
        if not isinstance(entity, User) or entity.bot or entity.deleted:
            return
        if entity.id in self.seen_user_ids:
            return
        self.seen_user_ids.add(entity.id)

        raw_phone = getattr(entity, "phone", None)
        if not raw_phone:
            self.skipped_no_phone += 1
            return

        phone_digits = re.sub(r"\D", "", raw_phone)
        if not phone_digits:
            return

        matched_prefix = match_prefix(phone_digits, self.by_length, self.lengths_desc)
        if not matched_prefix:
            return

        if phone_digits in self.excluded_numbers:
            self.skipped_excluded += 1
            print(
                f"      {GRY}[-] [SKIP DUPLIKAT] +{phone_digits} (sudah ada di {self.exclude_file.name}){R}"
            )
            return

        username = getattr(entity, "username", None)
        entry = format_entry(phone_digits, username)
        uname_disp = f"{CYN}@{username}{R}" if username else f"{GRY}-{R}"

        if getattr(entity, "premium", False):
            if phone_digits not in self.seen_premium:
                self.seen_premium.add(phone_digits)
                self.added_prem += 1
                now_m = time.monotonic()
                do_flush = (self.added_prem % 32 == 0) or (now_m - self._last_flush >= 0.35)
                if do_flush:
                    self._last_flush = now_m
                self._pool.submit(self._write_line, True, entry + "\n", do_flush)
                print(
                    f"      {BG_GRN} ✦ PREMIUM {R} {GRN}+{phone_digits:<15}{R} │ {uname_disp:<22} "
                    f"{GRY}(prefix: {matched_prefix} -> {self.premium_out.name}){R}"
                )
        else:
            if phone_digits not in self.seen_regular:
                self.seen_regular.add(phone_digits)
                self.added_reg += 1
                now_m = time.monotonic()
                do_flush = (self.added_reg % 32 == 0) or (now_m - self._last_flush >= 0.35)
                if do_flush:
                    self._last_flush = now_m
                self._pool.submit(self._write_line, False, entry + "\n", do_flush)
                print(
                    f"      {BG_CYN} • BIASA   {R} {GLD}+{phone_digits:<15}{R} │ {uname_disp:<22} "
                    f"{GRY}(prefix: {matched_prefix} -> {self.regular_out.name}){R}"
                )


async def _inspect_group_visibility(
    client: TelegramClient,
    entity: Channel | Chat,
) -> tuple[int | None, bool]:
    """Return (participants_count, is_hidden) for a group/supergroup."""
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
        print(f"      {RED}⏳ [FloodWait] Tidur {exc.seconds + 1}s...{R}")
        await asyncio.sleep(exc.seconds + 1)
    except Exception:
        pass
    return count, False


async def _scan_one_group(
    client: TelegramClient,
    idx: int,
    total: int,
    title: str,
    entity: Channel | Chat,
    mode: str,
    msg_limit: int,
    tracker: LiveScraperTracker,
    semaphore: asyncio.Semaphore,
) -> None:
    """Inspect group visibility, skip hidden groups (in groups/all mode), and scan fast."""
    async with semaphore:
        if mode in ("all", "groups"):
            count = getattr(entity, "participants_count", None)
            is_hidden = bool(getattr(entity, "participants_hidden", False))
            count_str = f"{count:,}" if isinstance(count, int) else "?"
            if is_hidden:
                print(
                    f"  {CYN}[{idx}/{total}]{R} {WHT}{title}{R} │ "
                    f"Members: {GLD}{count_str}{R} │ Status: {RED}HIDDEN (skip){R}"
                )
                return

            print(
                f"  {CYN}[{idx}/{total}]{R} {WHT}{title}{R} │ "
                f"Members: {GLD}{count_str}{R} │ Status: {GRN}SHOWN{R} "
                f"{GRY}(Prem: {tracker.added_prem} | Biasa: {tracker.added_reg}){R}"
            )
            try:
                async for member in client.iter_participants(entity, aggressive=False):
                    tracker.process_user(member)
            except ChatAdminRequiredError:
                print(f"      {AMB}⚠ Member list disembunyikan admin (fallback pesan terbaru).{R}")
                if msg_limit > 0:
                    try:
                        async for msg in client.iter_messages(entity, limit=min(msg_limit, 200)):
                            if msg.sender:
                                tracker.process_user(msg.sender)
                    except Exception:
                        pass
            except FloodWaitError as exc:
                print(f"      {RED}⏳ [FloodWait] Tidur {exc.seconds + 1}s...{R}")
                await asyncio.sleep(min(exc.seconds + 1, 35))
            except Exception as exc:
                print(f"      {RED}✘ Gagal scan member: {exc}{R}")
            return

        if mode == "messages" and msg_limit > 0:
            count = getattr(entity, "participants_count", None)
            count_str = f"{count:,}" if isinstance(count, int) else "?"
            print(
                f"  {CYN}[{idx}/{total}]{R} {WHT}{title}{R} │ "
                f"Members: {GLD}{count_str}{R} │ Mode: {CYN}MESSAGES ({msg_limit}){R} "
                f"{GRY}(Prem: {tracker.added_prem} | Biasa: {tracker.added_reg}){R}"
            )
            try:
                async for msg in client.iter_messages(entity, limit=msg_limit):
                    if msg.sender:
                        tracker.process_user(msg.sender)
            except FloodWaitError as exc:
                print(f"      {RED}⏳ [FloodWait] Tidur {exc.seconds + 1}s...{R}")
                await asyncio.sleep(exc.seconds + 1)
            except Exception as exc:
                print(f"      {RED}✘ Gagal scan pesan: {exc}{R}")


async def collect_and_stream_users(
    client: TelegramClient,
    mode: str,
    msg_limit: int,
    group_filter: str | None,
    tracker: LiveScraperTracker,
) -> None:
    """Stream unique User objects from contacts, dialogs, and visible group members."""
    if mode in ("all", "dialogs"):
        print(f"{CYN}[*]{R} {WHT}Mengambil daftar kontak...{R}")
        for u in await fetch_contacts(client):
            tracker.process_user(u)

    need_dialogs = mode in ("all", "dialogs", "groups", "messages")
    groups: list[tuple[str, Channel | Chat]] = []

    if need_dialogs:
        print(f"{CYN}[*]{R} {WHT}Memindai list percakapan & daftar grup...{R}")
        async for dialog in client.iter_dialogs():
            entity = dialog.entity
            if mode in ("all", "dialogs"):
                tracker.process_user(entity)
            if mode in ("all", "groups", "messages") and isinstance(entity, (Chat, Channel)) and (
                isinstance(entity, Chat) or getattr(entity, "megagroup", False) or getattr(entity, "gigagroup", False)
            ):
                title = dialog.name or str(entity.id)
                if group_filter and group_filter.lower() not in title.lower():
                    continue
                groups.append((title, entity))

    if mode in ("all", "groups", "messages"):
        parallel_workers = min(14, max(8, (os.cpu_count() or 8) + 2))
        groups.sort(key=lambda g: int(getattr(g[1], "participants_count", 0) or 500))
        print(
            f"{GRN}[+]{R} Ditemukan {GLD}{len(groups)}{R} grup untuk dipindai (paralel {parallel_workers}x + multi-thread I/O).\n{LINE_SGL}"
        )
        semaphore = asyncio.Semaphore(parallel_workers)
        await asyncio.gather(
            *(
                _scan_one_group(
                    client=client,
                    idx=idx,
                    total=len(groups),
                    title=title,
                    entity=entity,
                    mode=mode,
                    msg_limit=msg_limit,
                    tracker=tracker,
                    semaphore=semaphore,
                )
                for idx, (title, entity) in enumerate(groups, start=1)
            )
        )


DEAD_SESSION_ERRORS = (
    AuthKeyUnregisteredError,
    SessionRevokedError,
    SessionExpiredError,
    UserDeactivatedError,
    UserDeactivatedBanError,
    AuthKeyDuplicatedError,
    ValueError,
    sqlite3.DatabaseError,
)


def _delete_dead_session(session_path: Path) -> bool:
    """Remove a dead/revoked .session file and its SQLite sidecar files."""
    deleted = False
    for suffix in ("", "-journal", "-wal", "-shm"):
        target = Path(f"{session_path}{suffix}")
        if target.exists():
            try:
                target.unlink()
                if suffix == "":
                    deleted = True
            except Exception:
                pass
    return deleted


async def probe_single_session(
    session_path: Path,
    api_id: int,
    api_hash: str,
    semaphore: asyncio.Semaphore,
) -> tuple[Path, str | None, str | None]:
    """Check whether a .session file is authorized and return its account label."""
    async with semaphore:
        client: TelegramClient | None = None
        try:
            client = TelegramClient(
                str(session_path),
                api_id,
                api_hash,
                connection_retries=1,
                retry_delay=1,
                timeout=10,
            )
            await asyncio.wait_for(client.connect(), timeout=12)
            if not await client.is_user_authorized():
                return session_path, None, "dead:unauthorized"
            me = await client.get_me()
            if not me:
                return session_path, None, "dead:unauthorized"
            phone = f"+{me.phone}" if getattr(me, "phone", None) else "-"
            uname = f"@{me.username}" if getattr(me, "username", None) else "-"
            name = " ".join(part for part in (getattr(me, "first_name", ""), getattr(me, "last_name", "")) if part).strip() or "-"
            return session_path, f"{phone} | {uname} | {name}", None
        except DEAD_SESSION_ERRORS as exc:
            if isinstance(exc, sqlite3.OperationalError) and "locked" in str(exc).lower():
                return session_path, None, "transient:sqlite_locked"
            return session_path, None, f"dead:{type(exc).__name__}"
        except Exception as exc:
            return session_path, None, f"transient:{type(exc).__name__}"
        finally:
            if client is not None:
                try:
                    await client.disconnect()
                except Exception:
                    pass


async def discover_active_sessions(
    sessions_dir: Path,
    api_id: int,
    api_hash: str,
) -> tuple[list[tuple[Path, str]], int]:
    """Scan sessions_dir for *.session files, delete dead/revoked ones, and return active ones."""
    if not sessions_dir.exists() or not sessions_dir.is_dir():
        return [], 0

    session_files = sorted(p for p in sessions_dir.glob("*.session") if p.is_file())
    if not session_files:
        return [], 0

    print(f"{CYN}[*]{R} Mengecek {GLD}{len(session_files)}{R} file session di {WHT}{sessions_dir}{R} ...")
    semaphore = asyncio.Semaphore(8)
    results = await asyncio.gather(
        *(probe_single_session(path, api_id, api_hash, semaphore) for path in session_files)
    )

    active: list[tuple[Path, str]] = []
    inactive_count = 0
    deleted_count = 0
    for path, label, err in results:
        if label:
            active.append((path, label))
        else:
            inactive_count += 1
            if err and err.startswith("dead:"):
                reason = err.split(":", 1)[1]
                if _delete_dead_session(path):
                    deleted_count += 1
                    print(f"  {RED}🗑 [HAPUS]{R} {GRY}{path.name} ({reason}){R}")

    if deleted_count:
        print(f"{YEL}[!]{R} {WHT}{deleted_count}{R} session mati/revoked otomatis dihapus.")
    return active, inactive_count


def load_scanned_sessions(state_file: Path) -> dict[str, dict]:
    """Load map of already-scanned session filenames from JSON state file."""
    if not state_file.exists():
        return {}
    try:
        data = json.loads(state_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def mark_session_scanned(
    state_file: Path,
    session_path: str,
    added_prem: int,
    added_reg: int,
) -> None:
    """Record a session as scanned in scanned_sessions.json."""
    state = load_scanned_sessions(state_file)
    key = Path(session_path).name
    if not key.endswith(".session"):
        key = f"{key}.session"
    state[key] = {
        "last_scanned": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "added_premium": added_prem,
        "added_regular": added_reg,
    }
    state_file.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def prompt_scan_mode(default_mode: str | None) -> str:
    """Prompt user for scan mode unless provided via CLI."""
    if default_mode:
        return default_mode
    print(f"\n{CYN}Pilih sumber scan:{R}")
    print(f"  {GLD}1.{R} Semua (Kontak + List Percakapan + Member Grup + Pengirim Pesan Grup)")
    print(f"  {GLD}2.{R} Kontak & List Percakapan (DM) saja")
    print(f"  {GLD}3.{R} Member Grup saja")
    print(f"  {GLD}4.{R} Pengirim Pesan di Grup saja")
    choice = input(f"{WHT}Pilihan [1-4, default 1]:{R} ").strip() or "1"
    mode_map = {"1": "all", "2": "dialogs", "3": "groups", "4": "messages"}
    return mode_map.get(choice, "all")


def select_session_from_menu(
    active_sessions: list[tuple[Path, str]],
    inactive_count: int,
    sessions_dir: Path,
    scanned_map: dict[str, dict],
) -> str | None:
    """Display active sessions with [sudah pernah di scan] tag and return choice or 'REFRESH'/None."""
    total_active = len(active_sessions)
    if total_active > 0:
        print(
            f"\n{GRN}[+]{R} Ditemukan {GLD}{total_active}{R} session aktif"
            + (f" {GRY}({inactive_count} tidak aktif/mati).{R}" if inactive_count else ".")
        )
        for idx, (path, label) in enumerate(active_sessions, start=1):
            scanned_tag = f" {AMB}[sudah pernah di scan]{R}" if path.name in scanned_map else ""
            print(f"  {CYN}{idx}.{R} {WHT}{path.name}{R} {GRY}->{R} {GRN}{label}{R}{scanned_tag}")
        print(f"  {GRY}0. Tambah session baru (Nomor HP OTP / Scan QR) atau input path manual{R}")
        print(f"  {GRY}r. Refresh ulang daftar session{R}")
        print(f"  {GRY}q. Keluar{R}")

        while True:
            raw_choice = input(
                f"\n{WHT}Pilih session [1-{total_active}, 0 tambah/manual, r refresh, q keluar]:{R} "
            ).strip()
            lowered = raw_choice.lower()
            if lowered in ("q", "quit", "exit"):
                return None
            if lowered == "r":
                return "__REFRESH__"
            if raw_choice == "0":
                break
            if raw_choice.isdigit():
                picked = int(raw_choice)
                if 1 <= picked <= total_active:
                    return str(active_sessions[picked - 1][0])
            print(f"{RED}[!] Masukkan angka 1-{total_active}, 0, r, atau q.{R}")
    else:
        print(f"\n{YEL}[!] Tidak ada session aktif ditemukan di {sessions_dir}.{R}")

    print(f"\n{CYN}Tambah / Pilih Session:{R}")
    print(f"  {GLD}1.{R} Login Nomor HP + OTP {GRY}(simpan otomatis ke {sessions_dir.name}/){R}")
    print(f"  {GLD}2.{R} Login Scan QR Code   {GRY}(simpan otomatis ke {sessions_dir.name}/){R}")
    print(f"  {GLD}3.{R} Input path file .session manual")
    print(f"  {GRY}0. {'Kembali ke daftar' if total_active > 0 else 'Keluar'}{R}")

    sub = input(f"{WHT}Pilihan [1/2/3/0]:{R} ").strip()
    if sub == "1":
        return "__ADD_OTP__"
    if sub == "2":
        return "__ADD_QR__"
    if sub == "3":
        manual_path = input(
            f"{WHT}Masukkan path file .session (atau 'q' untuk batal):{R} "
        ).strip().strip('"').strip("'")
        if not manual_path or manual_path.lower() in ("q", "quit", "exit"):
            return "__BACK__" if total_active > 0 else None
        return manual_path
    return "__BACK__" if total_active > 0 else None


def _format_user_label(me: User, fallback_phone: str = "-") -> str:
    phone = f"+{me.phone}" if getattr(me, "phone", None) else fallback_phone
    uname = f"@{me.username}" if getattr(me, "username", None) else "-"
    name = " ".join(part for part in (getattr(me, "first_name", ""), getattr(me, "last_name", "")) if part).strip() or "-"
    return f"{phone} | {uname} | {name}"


async def add_session_by_otp(
    sessions_dir: Path,
    api_id: int,
    api_hash: str,
) -> tuple[Path, str] | None:
    """Interactive Phone + OTP login that saves the session into sessions_dir."""
    sessions_dir.mkdir(parents=True, exist_ok=True)
    raw_phone = input(f"\n{WHT}Masukkan Nomor HP (contoh +62812xxxx):{R} ").strip()
    digits = re.sub(r"\D", "", raw_phone)
    if len(digits) < 7:
        print(f"{RED}[!] Nomor HP tidak valid.{R}")
        return None

    phone_plus = f"+{digits}"
    session_path = sessions_dir / f"{digits}.session"
    client = TelegramClient(str(session_path), api_id, api_hash)
    try:
        await client.connect()
        if not await client.is_user_authorized():
            print(f"{CYN}[*]{R} Mengirim kode OTP ke {GLD}{phone_plus}{R}...")
            await client.send_code_request(phone_plus)
            code = input(f"{WHT}Masukkan kode OTP Telegram:{R} ").strip()
            try:
                await client.sign_in(phone_plus, code)
            except SessionPasswordNeededError:
                pwd = input(f"{WHT}Masukkan password 2FA:{R} ").strip()
                await client.sign_in(password=pwd)

        me = await client.get_me()
        label = _format_user_label(me, phone_plus)
        print(f"{GRN}[✔] Session berhasil ditambahkan:{R} {WHT}{session_path.name}{R} ({GRN}{label}{R})")
        return session_path, label
    except Exception as exc:
        print(f"{RED}[✘] Gagal login OTP: {exc}{R}")
        _delete_dead_session(session_path)
        return None
    finally:
        try:
            await client.disconnect()
        except Exception:
            pass


async def add_session_by_qr(
    sessions_dir: Path,
    api_id: int,
    api_hash: str,
) -> tuple[Path, str] | None:
    """Interactive QR Code login that saves the session into sessions_dir."""
    try:
        import qrcode
    except ModuleNotFoundError:
        print(f"{YEL}[!] Module 'qrcode' belum terpasang. Install dulu: pip install qrcode pillow{R}")
        qrcode = None

    sessions_dir.mkdir(parents=True, exist_ok=True)
    tmp_session = sessions_dir / f"_qr_tmp_{int(time.time())}.session"
    qr_png_path = sessions_dir / "_qr_login.png"
    client = TelegramClient(str(tmp_session), api_id, api_hash)
    final_path: Path | None = None
    label: str | None = None

    try:
        await client.connect()
        if not await client.is_user_authorized():
            for attempt in range(1, 4):
                qr_login = await client.qr_login()
                print(f"\n{LINE_SGL}")
                print(f"  {GLD}Scan QR Code di Telegram HP: Settings -> Devices -> Link Desktop Device{R}")
                if qrcode is not None:
                    qr = qrcode.QRCode(border=2, box_size=10)
                    qr.add_data(qr_login.url)
                    qr.make(fit=True)
                    try:
                        qr.make_image(fill_color="black", back_color="white").save(qr_png_path)
                        print(f"  {GRY}(Percobaan {attempt}/3, juga disimpan ke: {qr_png_path}){R}\n")
                    except Exception:
                        print(f"  {GRY}(Percobaan {attempt}/3){R}\n")
                    qr.print_ascii(invert=True)
                else:
                    print(f"  {CYN}URL Login QR (percobaan {attempt}/3):{R} {WHT}{qr_login.url}{R}")
                print(f"\n{CYN}[*]{R} Menunggu scan QR (30 detik, tekan Ctrl+C untuk batal)...")
                try:
                    await qr_login.wait(timeout=30)
                    break
                except asyncio.TimeoutError:
                    if attempt == 3:
                        print(f"{RED}[!] QR Code kedaluwarsa setelah 3 kali refresh.{R}")
                        return None
                    print(f"{YEL}[!] QR kedaluwarsa, membuat QR baru...{R}")
                except SessionPasswordNeededError:
                    pwd = input(f"{WHT}Akun memakai 2FA. Masukkan password 2FA:{R} ").strip()
                    await client.sign_in(password=pwd)
                    break

        me = await client.get_me()
        file_stem = re.sub(r"\D", "", getattr(me, "phone", "") or "") or str(me.id)
        final_path = sessions_dir / f"{file_stem}.session"
        label = _format_user_label(me)
    except (KeyboardInterrupt, asyncio.CancelledError):
        print(f"\n{YEL}[!] Login QR dibatalkan.{R}")
        return None
    except Exception as exc:
        print(f"{RED}[✘] Gagal login QR: {exc}{R}")
        return None
    finally:
        try:
            await client.disconnect()
        except Exception:
            pass
        if qr_png_path.exists():
            try:
                qr_png_path.unlink()
            except Exception:
                pass

    if final_path is None or label is None:
        _delete_dead_session(tmp_session)
        return None

    if tmp_session != final_path:
        if final_path.exists():
            _delete_dead_session(final_path)
        tmp_session.rename(final_path)
        for suffix in ("-journal", "-wal", "-shm"):
            sidecar = Path(f"{tmp_session}{suffix}")
            if sidecar.exists():
                try:
                    sidecar.unlink()
                except Exception:
                    pass

    print(f"{GRN}[✔] Session QR berhasil ditambahkan:{R} {WHT}{final_path.name}{R} ({GRN}{label}{R})")
    return final_path, label


def upsert_active_session(
    active_sessions: list[tuple[Path, str]],
    new_item: tuple[Path, str],
) -> None:
    """Insert or replace a newly added session in the in-memory active_sessions list."""
    new_path, _ = new_item
    for idx, (existing_path, _) in enumerate(active_sessions):
        if existing_path.name == new_path.name:
            active_sessions[idx] = new_item
            return
    active_sessions.append(new_item)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Scraper nomor HP & username Telegram berdasarkan prefixontraffic.txt dan status Premium."
    )
    parser.add_argument("--session", help="Path ke file .session Telethon (atau nama session baru).")
    parser.add_argument(
        "--sessions-dir",
        type=Path,
        default=DEFAULT_SESSIONS_DIR,
        help=f"Folder berisi file .session (default: {DEFAULT_SESSIONS_DIR.name}).",
    )
    parser.add_argument(
        "--mode",
        choices=["all", "dialogs", "groups", "messages"],
        help="Sumber data yang dipindai.",
    )
    parser.add_argument(
        "--prefix-file",
        type=Path,
        default=DEFAULT_PREFIX_FILE,
        help=f"Path file prefix (default: {DEFAULT_PREFIX_FILE.name}).",
    )
    parser.add_argument(
        "--premium-out",
        type=Path,
        default=DEFAULT_PREMIUM_OUT,
        help=f"Output user Premium (default: {DEFAULT_PREMIUM_OUT.name}).",
    )
    parser.add_argument(
        "--regular-out",
        type=Path,
        default=DEFAULT_REGULAR_OUT,
        help=f"Output user Non-Premium (default: {DEFAULT_REGULAR_OUT.name}).",
    )
    parser.add_argument(
        "--exclude-file",
        type=Path,
        default=DEFAULT_TARGET_PREMIUM_FILE,
        help=f"File daftar nomor anti-duplikat (default: {DEFAULT_TARGET_PREMIUM_FILE.name}).",
    )
    parser.add_argument(
        "--state-file",
        type=Path,
        default=DEFAULT_SCANNED_STATE_FILE,
        help=f"File penanda session yang sudah pernah discan (default: {DEFAULT_SCANNED_STATE_FILE.name}).",
    )
    parser.add_argument(
        "--msg-limit",
        type=int,
        default=300,
        help="Batas pesan terakhir per grup saat scan pengirim pesan (default: 300, 0 = skip).",
    )
    parser.add_argument(
        "--group-filter",
        help="Filter nama grup tertentu (opsional, case-insensitive).",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Timpa file output lama alih-alih append hasil baru.",
    )
    parser.add_argument("--api-id", type=int, default=DEFAULT_API_ID, help="Telegram API ID.")
    parser.add_argument("--api-hash", default=DEFAULT_API_HASH, help="Telegram API Hash.")
    return parser.parse_args()


async def run_single_scrape(
    args: argparse.Namespace,
    session_path: str,
    mode: str,
    prefixes: list[str],
    by_length: dict[int, set[str]],
    lengths_desc: list[int],
    overwrite: bool,
) -> bool:
    """Run scraping for one session and return True if completed without interruption."""
    print(f"\n{CYN}[*]{R} Loaded {GLD}{len(prefixes)}{R} prefix unik dari {WHT}{args.prefix_file.name}{R}.")

    tracker = LiveScraperTracker(
        by_length=by_length,
        lengths_desc=lengths_desc,
        premium_out=args.premium_out,
        regular_out=args.regular_out,
        exclude_file=args.exclude_file,
        overwrite=overwrite,
    )
    print(
        f"{CYN}[*]{R} Anti-duplikat aktif: {GLD}{len(tracker.excluded_numbers)}{R} nomor dari {WHT}{args.exclude_file.name}{R}."
    )

    completed = False
    client = TelegramClient(session_path, args.api_id, args.api_hash)
    try:
        await ensure_client_authorized(client)
        me = await client.get_me()
        print(f"{GRN}[✔]{R} Login sebagai: {WHT}{me.first_name or ''}{R} ({CYN}+{me.phone or '-'}{R})\n")

        try:
            await collect_and_stream_users(
                client=client,
                mode=mode,
                msg_limit=args.msg_limit,
                group_filter=args.group_filter,
                tracker=tracker,
            )
            completed = True
        except (KeyboardInterrupt, asyncio.CancelledError):
            print(f"\n{YEL}[!] Dihentikan user (Ctrl+C). Data yang sudah ditemukan tetap tersimpan.{R}")

        print(f"\n{LINE_DBL}")
        print(f"   {BG_GRN} ✔ HASIL SCRAPING SELESAI {R}")
        print(f"{LINE_DBL}")
        print(f"  {GRN}+ Baru masuk {args.premium_out.name:<18}{R}: {WHT}{tracker.added_prem}{R}")
        print(f"  {GLD}+ Baru masuk {args.regular_out.name:<18}{R}: {WHT}{tracker.added_reg}{R}")
        print(f"  {GRY}- Skip duplikat ({args.exclude_file.name}){R} : {tracker.skipped_excluded}")
        print(f"  {GRY}- Nomor tersembunyi (None)     {R}: {tracker.skipped_no_phone}")
        print(f"  {CYN}• Total akun unik dipindai     {R}: {len(tracker.seen_user_ids)}")
        print(f"{LINE_DBL}\n")

        if completed:
            mark_session_scanned(args.state_file, session_path, tracker.added_prem, tracker.added_reg)
        return completed
    finally:
        tracker.close()
        await client.disconnect()


async def async_main(args: argparse.Namespace) -> None:
    logging.getLogger("telethon").setLevel(logging.CRITICAL)
    prefixes, by_length, lengths_desc = load_prefixes(args.prefix_file)

    if args.session:
        mode = prompt_scan_mode(args.mode)
        await run_single_scrape(
            args=args,
            session_path=args.session,
            mode=mode,
            prefixes=prefixes,
            by_length=by_length,
            lengths_desc=lengths_desc,
            overwrite=args.overwrite,
        )
        return

    print(f"\n{LINE_DBL}")
    print(f"   {BG_GLD} ✦ TELEGRAM PREFIX & PREMIUM SCRAPER ✦ {R}")
    print(f"{LINE_DBL}")

    active_sessions, inactive_count = await discover_active_sessions(
        args.sessions_dir, args.api_id, args.api_hash
    )
    first_run = True

    while True:
        scanned_map = load_scanned_sessions(args.state_file)
        selection = select_session_from_menu(
            active_sessions=active_sessions,
            inactive_count=inactive_count,
            sessions_dir=args.sessions_dir,
            scanned_map=scanned_map,
        )
        if selection is None:
            print(f"{GRY}[*] Keluar.{R}")
            break
        if selection == "__BACK__":
            continue
        if selection == "__REFRESH__":
            active_sessions, inactive_count = await discover_active_sessions(
                args.sessions_dir, args.api_id, args.api_hash
            )
            continue
        if selection in ("__ADD_OTP__", "__ADD_QR__"):
            added = (
                await add_session_by_otp(args.sessions_dir, args.api_id, args.api_hash)
                if selection == "__ADD_OTP__"
                else await add_session_by_qr(args.sessions_dir, args.api_id, args.api_hash)
            )
            if not added:
                continue
            upsert_active_session(active_sessions, added)
            scan_now = input(f"{WHT}Langsung scan session baru ini sekarang? [Y/n]:{R} ").strip().lower()
            if scan_now in ("n", "no"):
                continue
            selection = str(added[0])

        mode = prompt_scan_mode(args.mode)
        await run_single_scrape(
            args=args,
            session_path=selection,
            mode=mode,
            prefixes=prefixes,
            by_length=by_length,
            lengths_desc=lengths_desc,
            overwrite=args.overwrite and first_run,
        )
        first_run = False


if __name__ == "__main__":
    parsed_args = parse_args()
    asyncio.run(async_main(parsed_args))
