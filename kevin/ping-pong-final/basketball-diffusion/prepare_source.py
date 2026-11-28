"""Recreate the attributed source clip without authentication or paid services."""
from pathlib import Path
import json,subprocess,urllib.request
ROOT=Path(__file__).resolve().parent


def main():
    metadata=json.loads((ROOT/'source.json').read_text());cfg=json.loads((ROOT/'config.json').read_text())
    source=ROOT/'assets/source-basketball.mp4'
    if not source.exists():
        part=source.with_suffix('.download')
        print('Downloading attributed Pexels source...',flush=True)
        with urllib.request.urlopen(metadata['download_url'],timeout=60) as response,part.open('wb') as out:
            while chunk:=response.read(1024*1024):out.write(chunk)
        part.replace(source)
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss',str(cfg['source_start']),'-i',str(source),
        '-t',str(cfg['source_duration']),'-vf',f"fps={cfg['output_fps']},scale=1280:720",'-an','-c:v','libx264',
        '-preset','fast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',str(ROOT/'assets/source-clip.mp4')],check=True)
    print('Prepared source-clip.mp4',flush=True)


if __name__=='__main__':main()
