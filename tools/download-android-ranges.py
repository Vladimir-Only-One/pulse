import concurrent.futures
import hashlib
import pathlib
import subprocess

root = pathlib.Path(__file__).resolve().parent.parent / '.local' / 'build-tools'
root.mkdir(parents=True, exist_ok=True)
url = 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip'
size = 155655386
expected = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
chunk = (size + 11) // 12

def fetch(i):
    start, end = i * chunk, min(size - 1, (i + 1) * chunk - 1)
    if start > end:
        return
    part = root / ('android-part-%02d' % i)
    if not part.exists() or part.stat().st_size != end - start + 1:
        subprocess.run(['curl.exe', '-sS', '-L', '--fail', '--retry', '2',
                        '--connect-timeout', '20', '--max-time', '900',
                        '--range', f'{start}-{end}', '--output', str(part), url], check=True)
    if part.stat().st_size != end - start + 1:
        raise RuntimeError(f'Unexpected range size for part {i}')
    print(f'Part {i + 1}/12 complete', flush=True)

with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
    list(pool.map(fetch, range(12)))
out = root / 'android-tools-verified.zip'
digest = hashlib.sha256()
with out.open('wb') as target:
    for i in range(12):
        with (root / ('android-part-%02d' % i)).open('rb') as source:
            while data := source.read(1024 * 1024):
                digest.update(data)
                target.write(data)
if digest.hexdigest() != expected:
    raise RuntimeError('SHA-256 mismatch; archive must not be used')
print('SHA-256 verified:', out, flush=True)
