"""Package local results and reproduction code, excluding model/venv caches."""
from pathlib import Path
import zipfile,json,hashlib
ROOT=Path(__file__).resolve().parent


def main():
    files=[]
    for pattern in ['*.py','*.sh','*.json','*.md','*.txt']:
        files.extend(ROOT.glob(pattern))
    for pattern in ['*.mp4','*.png','*.jpg','*.json']:
        files.extend((ROOT/'outputs').glob(pattern))
    for pattern in ['*.json','*state-audit.pt']:
        files.extend((ROOT/'benchmarks').glob(pattern))
    files.extend([ROOT/'assets/source-clip.mp4',ROOT/'assets/source-contact-sheet.jpg'])
    files=sorted({p for p in files if p.is_file() and p.name not in ['AGENT_RUN.md','package-manifest.json'] and not p.name.startswith(('initial-','pre-alignment-'))})
    target=ROOT/'basketball-diffusion-prototype.zip'
    with zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as archive:
        for path in files:archive.write(path,arcname=Path('basketball-diffusion')/path.relative_to(ROOT))
    manifest={'archive':target.name,'bytes':target.stat().st_size,'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
        'files':[str(p.relative_to(ROOT)) for p in files],
        'excluded':'Python environment, downloaded model weights, full 4K source, all diffusion anchor cache images. Reproduction scripts download or regenerate these.'}
    (ROOT/'package-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    print(f'Packaged {len(files)} files, {target.stat().st_size/1024**2:.1f} MiB',flush=True)


if __name__=='__main__':main()
