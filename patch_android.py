#!/usr/bin/env python3
"""Roda depois de `npx cap add android`: ícones, splash, assinatura, versão e tema."""
import os, re, shutil, sys, time, glob, json
RES = 'android/app/src/main/res'
APP = 'android/app'
if not os.path.exists('build-info.json'):
    os.system('python3 tools/stamp_build.py')
_bi = json.load(open('build-info.json'))
vcode = int(_bi['versionCode'])          # sempre cresce: permite atualizar por cima
vname = _bi['versionName']               # vem de www/js/version.js (fonte única)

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


# 4) Update dentro do app: plugin nativo, FileProvider próprio e manifesto
#    (tudo é criado aqui; não depende de nenhum outro arquivo enviado ao repositório)
PKG = 'com.willian.nextpdf'
JDIR = APP + '/src/main/java/' + PKG.replace('.', '/')
os.makedirs(JDIR, exist_ok=True)
os.makedirs(RES + '/xml', exist_ok=True)

open(RES + '/xml/nn_update_paths.xml', 'w', encoding='utf-8').write(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<paths xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '    <cache-path name="update" path="update/" />\n'
    '</paths>\n')

open(JDIR + '/UpdateFileProvider.java', 'w', encoding='utf-8').write(
    'package PKGNAME;\n\npublic class UpdateFileProvider extends androidx.core.content.FileProvider { }\n'.replace('PKGNAME', PKG))

MAIN_JAVA = """package PKGNAME;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NextPdfPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
"""
open(JDIR + '/MainActivity.java', 'w', encoding='utf-8').write(MAIN_JAVA.replace('PKGNAME', PKG))

PLUGIN_JAVA = r"""package PKGNAME;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(name = "NextPdf")
public class NextPdfPlugin extends Plugin {

    private static volatile boolean downloading = false;

    /* ===== PDF recebido de fora (Abrir com / Compartilhar) ===== */
    @Override
    public void load() {
        if (getActivity() != null) handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(final Intent intent) {
        if (intent == null || intent.getBooleanExtra("nextpdf_done", false)) return;
        String action = intent.getAction();
        Uri u = null;
        if (Intent.ACTION_VIEW.equals(action)) u = intent.getData();
        else if (Intent.ACTION_SEND.equals(action)) u = (Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (u == null) return;
        intent.putExtra("nextpdf_done", true);
        final Uri uri = u;
        final Context ctx = getContext();
        new Thread(new Runnable() {
            @Override public void run() {
                JSObject o = new JSObject();
                try {
                    String name = "documento.pdf";
                    Cursor c = null;
                    try {
                        c = ctx.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
                        if (c != null && c.moveToFirst()) { String n = c.getString(0); if (n != null && n.length() > 0) name = n; }
                    } catch (Exception ignore) { } finally { if (c != null) c.close(); }
                    if (!name.toLowerCase().endsWith(".pdf")) name = name + ".pdf";

                    File dir = new File(ctx.getCacheDir(), "open");
                    if (!dir.exists()) dir.mkdirs();
                    clearDir(dir);
                    File out = new File(dir, "documento.pdf");
                    InputStream in = ctx.getContentResolver().openInputStream(uri);
                    if (in == null) throw new IOException("Não foi possível abrir o arquivo recebido.");
                    OutputStream os = new FileOutputStream(out);
                    byte[] buf = new byte[65536];
                    int r;
                    while ((r = in.read(buf)) > 0) os.write(buf, 0, r);
                    os.close();
                    in.close();
                    if (out.length() < 8) throw new IOException("O arquivo recebido está vazio.");
                    byte[] head = new byte[1024];
                    java.io.FileInputStream fi = new java.io.FileInputStream(out);
                    int hn = fi.read(head);
                    fi.close();
                    if (!new String(head, 0, Math.max(hn, 0), "ISO-8859-1").contains("%PDF")) throw new IOException("O arquivo recebido não é um PDF.");
                    o.put("path", out.getAbsolutePath());
                    o.put("name", name);
                } catch (Exception e) {
                    o.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                }
                notifyListeners("pdfOpened", o, true);
            }
        }).start();
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            Context c = getContext();
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            long vc = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            JSObject o = new JSObject();
            o.put("versionCode", vc);
            o.put("versionName", pi.versionName);
            o.put("packageName", c.getPackageName());
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Não foi possível ler a versão instalada: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String u = call.getString("url");
        if (u == null || !u.startsWith("https://")) { call.reject("Endereço inválido."); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void updateInstall(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Endereço de download inválido (precisa ser https)."); return; }
        final Context ctx = getContext();
        if (downloading) { call.reject("Já existe um download em andamento."); return; }
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject o = new JSObject();
            o.put("status", "need_permission");
            call.resolve(o);
            return;
        }
        downloading = true;
        new Thread(new Runnable() {
            @Override public void run() {
                File apk = null;
                try {
                    File dir = new File(ctx.getCacheDir(), "update");
                    if (!dir.exists()) dir.mkdirs();
                    clearDir(dir);
                    apk = new File(dir, "NextPDF.apk");

                    HttpURLConnection c = null;
                    String cur = url;
                    for (int n = 0; n < 8; n++) {
                        URL u = new URL(cur);
                        if (!"https".equals(u.getProtocol())) throw new IOException("Redirecionamento para endereço não seguro.");
                        HttpURLConnection t = (HttpURLConnection) u.openConnection();
                        t.setInstanceFollowRedirects(false);
                        t.setConnectTimeout(15000);
                        t.setReadTimeout(30000);
                        t.setRequestProperty("User-Agent", "NextPDF-Updater");
                        int code = t.getResponseCode();
                        if (code >= 300 && code < 400) {
                            String loc = t.getHeaderField("Location");
                            t.disconnect();
                            if (loc == null) throw new IOException("Redirecionamento sem destino.");
                            cur = new URL(u, loc).toString();
                            continue;
                        }
                        if (code != 200) { t.disconnect(); throw new IOException("O servidor respondeu " + code + "."); }
                        c = t;
                        break;
                    }
                    if (c == null) throw new IOException("Muitos redirecionamentos.");

                    long total = c.getContentLengthLong();
                    long done = 0, lastEmit = 0;
                    InputStream in = c.getInputStream();
                    FileOutputStream out = new FileOutputStream(apk);
                    byte[] buf = new byte[65536];
                    int r;
                    while ((r = in.read(buf)) > 0) {
                        out.write(buf, 0, r);
                        done += r;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 250) {
                            lastEmit = now;
                            JSObject p = new JSObject();
                            p.put("done", done);
                            p.put("total", total);
                            notifyListeners("updateProgress", p);
                        }
                    }
                    out.close();
                    in.close();
                    c.disconnect();
                    JSObject fin = new JSObject();
                    fin.put("done", done);
                    fin.put("total", total > 0 ? total : done);
                    notifyListeners("updateProgress", fin);

                    if (total > 0 && done != total) throw new IOException("Download incompleto (" + done + " de " + total + " bytes).");
                    if (apk.length() < 1000000) throw new IOException("Arquivo baixado pequeno demais (" + apk.length() + " bytes).");
                    PackageInfo pi = ctx.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
                    if (pi == null) throw new IOException("O arquivo baixado não é um APK válido.");
                    if (!ctx.getPackageName().equals(pi.packageName)) throw new IOException("O APK é de outro aplicativo (" + pi.packageName + ").");

                    Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".updates", apk);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(uri, "application/vnd.android.package-archive");
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(i);
                    JSObject o = new JSObject();
                    o.put("status", "installing");
                    call.resolve(o);
                } catch (Exception e) {
                    if (apk != null && apk.exists()) apk.delete();
                    call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
                } finally {
                    downloading = false;
                }
            }
        }).start();
    }

    private static int clearDir(File dir) {
        int n = 0;
        File[] fs = dir.listFiles();
        if (fs != null) for (File f : fs) { if (f.delete()) n++; }
        return n;
    }

    /** Apaga o APK baixado (chamado a cada abertura do app). O Android não deixa apagar durante a instalação. */
    @PluginMethod
    public void updateCleanup(PluginCall call) {
        JSObject o = new JSObject();
        if (downloading) { o.put("removed", 0); o.put("busy", true); call.resolve(o); return; }
        File dir = new File(getContext().getCacheDir(), "update");
        o.put("removed", dir.exists() ? clearDir(dir) : 0);
        o.put("busy", false);
        call.resolve(o);
    }
}
"""
open(JDIR + '/NextPdfPlugin.java', 'w', encoding='utf-8').write(PLUGIN_JAVA.replace('PKGNAME', PKG))

mf = APP + '/src/main/AndroidManifest.xml'
m = open(mf, encoding='utf-8').read()
if 'REQUEST_INSTALL_PACKAGES' not in m:
    m = m.replace('</manifest>', '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n</manifest>')
if 'UpdateFileProvider' not in m:
    prov = ('        <provider\n            android:name=".UpdateFileProvider"\n'
            '            android:authorities="${applicationId}.updates"\n'
            '            android:exported="false"\n            android:grantUriPermissions="true">\n'
            '            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/nn_update_paths" />\n'
            '        </provider>\n    </application>')
    m = m.replace('</application>', prov)
if 'application/pdf' not in m:
    flt = ('            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n'
           '                <category android:name="android.intent.category.DEFAULT" />\n'
           '                <category android:name="android.intent.category.BROWSABLE" />\n'
           '                <data android:scheme="content" />\n                <data android:scheme="file" />\n'
           '                <data android:mimeType="application/pdf" />\n            </intent-filter>\n'
           '            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n'
           '                <category android:name="android.intent.category.DEFAULT" />\n'
           '                <data android:mimeType="application/pdf" />\n            </intent-filter>\n'
           '            <intent-filter>\n                <action android:name="android.intent.action.SEND" />\n'
           '                <category android:name="android.intent.category.DEFAULT" />\n'
           '                <data android:mimeType="application/pdf" />\n            </intent-filter>\n        </activity>')
    m = m.replace('</activity>', flt, 1)
open(mf, 'w', encoding='utf-8').write(m)
print('ok: update nativo e abrir PDF de fora')
