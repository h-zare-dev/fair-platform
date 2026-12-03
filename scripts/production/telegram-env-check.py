#!/usr/bin/env python3
"""Fail-closed, secret-free validation of the opt-in Telegram Compose ENV file."""

import re
import sys
from pathlib import Path
from urllib.parse import urlsplit


ALLOWED = frozenset({
    'PASARGUARD_BASE_URL', 'FAIR_TIME_ZONE', 'FAIR_TELEGRAM_LOG_CHAT_ID',
    'FAIR_TELEGRAM_SYNC_TIME', 'FAIR_TELEGRAM_SEND_TIME',
    'FAIR_TELEGRAM_SEND_INTERVAL_MS', 'FAIR_TELEGRAM_GROUP_INTERVAL_MS',
})


OPTIONAL = frozenset({'FAIR_SYSTEM_NAME'})


def read_values(path: Path) -> dict[str, str]:
    rows = {}
    for line in path.read_text().splitlines():
        if not line or line.lstrip().startswith('#'):
            continue
        if '=' not in line:
            raise ValueError('TELEGRAM_ENV_INVALID')
        key, value = line.split('=', 1)
        if key in OPTIONAL:
            if key in rows or not 1 <= len(value) <= 80 or value != value.strip() or re.search(r'[\x00-\x1f\x7f$#`"\\\']', value):
                raise ValueError('TELEGRAM_SYSTEM_NAME_INVALID')
            rows[key] = value
            continue
        if key not in ALLOWED or key in rows or not value or re.search(r'[\s\x00-\x1f$`"\']', value):
            raise ValueError('TELEGRAM_ENV_INVALID')
        rows[key] = value
    if set(rows) - OPTIONAL != ALLOWED:
        raise ValueError('TELEGRAM_ENV_KEYS_INVALID')
    return rows


def validate(path: Path, directory_path: Path | None = None):
    rows = read_values(path)
    base = rows['PASARGUARD_BASE_URL']
    parsed = urlsplit(base)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password
            or parsed.port or parsed.path or parsed.query or parsed.fragment
            or base != f'https://{parsed.netloc}' or len(base) > 255):
        raise ValueError('TELEGRAM_BASE_URL_INVALID')
    if directory_path and directory_path.exists():
        sources = [line.split('=', 1)[1] for line in directory_path.read_text().splitlines()
                   if line.startswith('PASARGUARD_BASE_URL=')]
        if len(sources) != 1 or sources[0] != base:
            raise ValueError('TELEGRAM_DIRECTORY_SOURCE_MISMATCH')
    if rows['FAIR_TIME_ZONE'] != 'Asia/Tehran':
        raise ValueError('TELEGRAM_SHADOW_TIME_ZONE_MISMATCH')
    chat_id = rows['FAIR_TELEGRAM_LOG_CHAT_ID']
    if not re.fullmatch(r'-[1-9][0-9]{1,18}', chat_id) or abs(int(chat_id)) > 2**63 - 1:
        raise ValueError('TELEGRAM_CHAT_ID_INVALID')
    for key in ('FAIR_TELEGRAM_SYNC_TIME', 'FAIR_TELEGRAM_SEND_TIME'):
        value = rows[key]
        if not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]', value):
            raise ValueError('TELEGRAM_CLOCK_INVALID')
    for key, minimum in (('FAIR_TELEGRAM_SEND_INTERVAL_MS', 1200),
                         ('FAIR_TELEGRAM_GROUP_INTERVAL_MS', 3200)):
        if not re.fullmatch(r'[1-9][0-9]*', rows[key]) or not minimum <= int(rows[key]) <= 300000:
            raise ValueError('TELEGRAM_PACING_INVALID')


if __name__ == '__main__':
    try:
        if len(sys.argv) != 3:
            raise ValueError('TELEGRAM_ENV_PATH_REQUIRED')
        validate(Path(sys.argv[1]), Path(sys.argv[2]))
        print('TELEGRAM_ENV_VALID')
    except (OSError, ValueError):
        print('TELEGRAM_ENV_INVALID', file=sys.stderr)
        sys.exit(1)
