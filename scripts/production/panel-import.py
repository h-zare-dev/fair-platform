"""Select only non-credential settings for the one-time, stdin-only DB import."""
import json
import os
from pathlib import Path
import runpy
import sys

legacy = runpy.run_path(str(Path(__file__).with_name('telegram-env-check.py')))


def build(root: Path) -> dict:
    result = {}
    release = (root / 'release.env').read_text().splitlines()
    for line in release:
        if line.startswith('FAIR_FILTER_CALENDAR='):
            result['filterCalendar'] = line.split('=', 1)[1]
    close = root / 'shadow-schedule.env'
    if close.exists():
        result['closeTime'] = close.read_text().strip().split('=', 1)[1]
    old = root / 'telegram.env'
    if old.exists():
        legacy['validate'](old, root / 'directory.env')
        config = legacy['read_values'](old)
        if 'FAIR_SYSTEM_NAME' in config:
            result['systemName'] = config['FAIR_SYSTEM_NAME']
        result.update(
            syncTime=config['FAIR_TELEGRAM_SYNC_TIME'],
            sendTime=config['FAIR_TELEGRAM_SEND_TIME'],
            delivery=dict(managementChatId=config['FAIR_TELEGRAM_LOG_CHAT_ID'],
                          intervalMs=int(config['FAIR_TELEGRAM_SEND_INTERVAL_MS']),
                          groupIntervalMs=int(config['FAIR_TELEGRAM_GROUP_INTERVAL_MS'])))
    return result


def retire(root: Path, uid: int) -> None:
    # Called only after activation. Keep the prior configuration for operator rollback.
    folder = root / 'history'
    folder.mkdir(mode=0o700, exist_ok=True)
    if folder.is_symlink() or folder.stat().st_uid != uid or folder.stat().st_mode & 0o077:
        raise ValueError('Unsafe archive')
    for name in ('telegram.env', 'shadow-schedule.env'):
        old = root / name
        if not old.exists():
            continue
        if old.is_symlink() or not old.is_file() or old.stat().st_uid != uid or old.stat().st_mode & 0o077:
            raise ValueError('Unsafe source')
        if name == 'telegram.env':
            marker = root / 'telegram.enabled'
            if not marker.exists():
                with marker.open('xb') as stream:
                    os.fchmod(stream.fileno(), 0o600)
        dest = folder / (name + '.pre-panel')
        if not dest.exists():
            os.link(old, dest, follow_symlinks=False)
        if dest.is_symlink() or not dest.samefile(old):
            raise ValueError('Preserving conflicting snapshot')
        old.unlink()


if __name__ == '__main__':
    root = Path('/etc/fair-production')
    if sys.argv[1:] == ['--retire']:
        retire(root, 0)
    elif sys.argv[1:] == ['--import']:
        if sys.stdout.isatty():
            raise SystemExit('Refusing to display private settings')
        print(json.dumps(build(root)))
    else:
        raise SystemExit(1)
