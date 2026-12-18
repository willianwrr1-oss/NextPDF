#!/usr/bin/env python3
"""Roda depois de `npx cap add android`: ícones, splash, assinatura, versão e tema."""
import os, re, shutil, sys, time, glob
RES = 'android/app/src/main/res'
APP = 'android/app'
run = int(os.environ.get('GITHUB_RUN_NUMBER', '1'))
vcode = int(time.time() // 60)          # sempre cresce: permite atualizar por cima
vname = '1.0.%d' % run

# 1) ícones e splash
for d in glob.glob(RES + '/mipmap-*') + glob.glob(RES + '/drawable*'):
    for f in glob.glob(d + '/ic_launcher*') + glob.glob(d + '/splash*'):
        os.remove(f)
shutil.copytree('resources', RES, dirs_exist_ok=True)

# 2) tema: splash escura + Android 12
sty = RES + '/values/styles.xml'
s = open(sty, encoding='utf-8').read()
extra = ('<item name="windowSplashScreenBackground">#0B0E16</item>\n'
         '        <item name="windowSplashScreenAnimatedIcon">@drawable/splash_icon</item>\n')
s = re.sub(r'(<style name="AppTheme.NoActionBarLaunch"[^>]*>)', r'\1\n        ' + extra, s, count=1)
open(sty, 'w', encoding='utf-8').write(s)
cl = RES + '/values/colors.xml'
if os.path.exists(cl):
    c = open(cl, encoding='utf-8').read()
    c = re.sub(r'(<color name="colorPrimary(?:Dark)?">)[^<]*', r'\g<1>#0B5F8A', c)
    open(cl, 'w', encoding='utf-8').write(c)

# 3) assinatura fixa + versão
shutil.copy('signing/nextpdf.jks', APP + '/nextpdf.jks')
g = APP + '/build.gradle'
b = open(g, encoding='utf-8').read()
b = re.sub(r'versionCode \d+', 'versionCode %d' % vcode, b)
b = re.sub(r'versionName "[^"]*"', 'versionName "%s"' % vname, b)
sign = ('    signingConfigs {\n        release {\n            storeFile file("nextpdf.jks")\n'
        '            storePassword "nextpdf2026"\n            keyAlias "nextpdf"\n            keyPassword "nextpdf2026"\n        }\n    }\n')
b = b.replace('android {\n', 'android {\n' + sign, 1)
b = re.sub(r'(buildTypes\s*\{\s*release\s*\{)', r'\1\n            signingConfig signingConfigs.release', b, count=1)
open(g, 'w', encoding='utf-8').write(b)
print('ok: versionCode', vcode, 'versionName', vname)
