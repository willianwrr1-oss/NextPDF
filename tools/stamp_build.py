#!/usr/bin/env python3
"""Lê a versão em www/js/version.js (única fonte) e gera:
   build-info.json, www/build-info.json, release-notes.md e as saídas do GitHub Actions."""
import json, os, time, datetime
src = open('www/js/version.js', encoding='utf-8').read()
hist = json.loads(src[src.index('['):src.rindex(']') + 1])
top = hist[0]
name = top['v']
code = int(time.time() // 60)           # sempre cresce a cada build
brt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=3)
info = {'versionName': name, 'versionCode': code, 'tag': 'v%s-%d' % (name, code), 'buildDate': brt.strftime('%d/%m/%Y')}
for p in ('build-info.json', 'www/build-info.json'):
    json.dump(info, open(p, 'w'), ensure_ascii=False)
notes = '\n'.join('- ' + n for n in top.get('notes', []))
open('release-notes.md', 'w', encoding='utf-8').write('## NextPDF %s\n\n%s\n\nversionCode: %d\n' % (name, notes, code))
out = os.environ.get('GITHUB_OUTPUT')
if out:
    with open(out, 'a') as f:
        f.write('name=%s\ncode=%d\ntag=%s\n' % (name, code, info['tag']))
print(info)
