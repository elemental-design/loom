#!/bin/sh
set -eu
cd "$(dirname "$0")"
render() {
  "${FFMPEG:-ffmpeg}" -hide_banner -loglevel error -y \
    -i "public/photos/$1.jpg" -i "public/photos/$2.jpg" \
    -filter_complex "[0:v]scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,zoompan=z='1+on*0.0015':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=96:s=640x360:fps=24,setsar=1[a];[1:v]scale=1600:900:force_original_aspect_ratio=increase,crop=1600:900,zoompan=z='1.15-on*0.0015':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=96:s=640x360:fps=24,setsar=1[b];[a][b]concat=n=2:v=1:a=0,format=yuv420p[out]" \
    -map "[out]" -c:v libx264 -crf 24 -movflags +faststart "public/films/$3.mp4"
}
render canal braies waterlines
render ridge morning timberline
