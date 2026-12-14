"""Organize previous release manifests without touching active files or images."""
import os
import re
import stat
from pathlib import Path


def archive(settings: Path, uid: int) -> int:
    history = settings / 'history' / 'releases'
    for folder in (history.parent, history):
        folder.mkdir(mode=0o700, exist_ok=True)
        info = folder.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError('Unsafe release archive')
    moved = 0
    for source in settings.glob('release-*.env'):
        match = re.fullmatch(r'release-([a-f0-9]{40})\.env', source.name)
        if not match:
            continue
        info = source.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o600:
            continue
        if b'RELEASE_SHA=' + match[1].encode() not in source.read_bytes().splitlines():
            continue
        destination = history / source.name
        # A link followed by unlink is restartable and never replaces an archive.
        try:
            os.link(source, destination, follow_symlinks=False)
        except FileExistsError:
            if destination.is_symlink() or not source.samefile(destination):
                continue
        source.unlink()
        moved += 1
    return moved


if __name__ == '__main__':
    print('RELEASE_MANIFESTS_ARCHIVED', archive(Path('/etc/fair-production'), 0))
