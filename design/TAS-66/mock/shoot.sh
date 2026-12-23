#!/bin/bash
cd /workspace/mock/out; mkdir -p ../png
for f in *.html; do b=${f%.html}; w=720; [[ $b == *mobile ]] && w=375
 h=$(chromium --headless=new --no-sandbox --disable-gpu --window-size=$w,3000 --dump-dom file:///workspace/mock/out/$f 2>/dev/null | grep -o 'data-h="[0-9.]*"' | head -1 | grep -o '[0-9.]*' | head -1)
 h=$(python3 -c "import math;print(math.ceil(float('${h:-900}'))+0)")
 chromium --headless=new --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=$w,$h --screenshot=/workspace/mock/png/$b.png file:///workspace/mock/out/$f >/dev/null 2>&1
done; ls ../png | wc -l
