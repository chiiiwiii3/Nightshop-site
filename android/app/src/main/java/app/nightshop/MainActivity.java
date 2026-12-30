package app.nightshop;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.app.role.RoleManager;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Full-screen shell around the Night Shop site: no address bar, no browser buttons. */
public class MainActivity extends Activity {
    private static final String SITE = "https://chiiiwiii3.github.io/Nightshop-site/";
    private static final int PICK = 41;
    private WebView web;
    private ValueCallback<Uri[]> picker;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        CookieManager.getInstance().setAcceptCookie(true);
        web.addJavascriptInterface(new Native(), "NightshopNative");
        final String host = Uri.parse(SITE).getHost();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (host.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (picker != null) picker.onReceiveValue(null);
                picker = cb;
                try {
                    startActivityForResult(p.createIntent(), PICK);
                } catch (Exception e) {
                    picker = null;
                    return false;
                }
                return true;
            }
        });
        if (state != null) web.restoreState(state); else web.loadUrl(SITE);
    }

    /** Small bridge so the Shadow settings page can hide the icon and set the dial code. Only our own site is ever loaded here. */
    private class Native {
        private SharedPreferences prefs() { return getSharedPreferences("shadow", MODE_PRIVATE); }
        private ComponentName alias() { return new ComponentName(MainActivity.this, "app.nightshop.LauncherAlias"); }
        private boolean hidden() { return getPackageManager().getComponentEnabledSetting(alias()) == PackageManager.COMPONENT_ENABLED_STATE_DISABLED; }
        @JavascriptInterface public String state() {
            boolean dialOk = false, dialOn = false;
            if (Build.VERSION.SDK_INT >= 29) {
                RoleManager rm = getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_CALL_REDIRECTION)) { dialOk = true; dialOn = rm.isRoleHeld(RoleManager.ROLE_CALL_REDIRECTION); }
            }
            return "{\"native\":true,\"hidden\":" + hidden() + ",\"code\":\"" + prefs().getString("code", "") + "\",\"dialOk\":" + dialOk + ",\"dialOn\":" + dialOn + "}";
        }
        /** Calls: speakerphone on or off (earpiece). */
        @JavascriptInterface public void setSpeaker(boolean on) {
            try {
                android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
                am.setMode(android.media.AudioManager.MODE_IN_COMMUNICATION);
                am.setSpeakerphoneOn(on);
            } catch (Exception ignored) { }
        }
        @JavascriptInterface public void openBrowser(String url) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
        }
        /** Dial-then-call: asks Android (one system screen) to let this app watch for the secret number. */
        @JavascriptInterface public void requestDialRole() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT < 29) return;
                RoleManager rm = getSystemService(RoleManager.class);
                if (rm == null || !rm.isRoleAvailable(RoleManager.ROLE_CALL_REDIRECTION) || rm.isRoleHeld(RoleManager.ROLE_CALL_REDIRECTION)) return;
                try { startActivityForResult(rm.createRequestRoleIntent(RoleManager.ROLE_CALL_REDIRECTION), 42); } catch (Exception ignored) { }
            });
        }
        /** Puts a home-screen shortcut with the member's own name and picture, no browser needed. Android shows one "add to home screen?" prompt. */
        @JavascriptInterface public boolean pinShortcut(String name, String pngBase64) {
            try {
                if (Build.VERSION.SDK_INT < 26) return false;
                ShortcutManager sm = getSystemService(ShortcutManager.class);
                if (sm == null || !sm.isRequestPinShortcutSupported()) return false;
                Icon icon;
                if (pngBase64 == null || pngBase64.isEmpty()) icon = Icon.createWithResource(MainActivity.this, R.mipmap.ic_launcher);
                else { byte[] b = Base64.decode(pngBase64, Base64.DEFAULT); Bitmap bmp = BitmapFactory.decodeByteArray(b, 0, b.length); if (bmp == null) return false; icon = Icon.createWithBitmap(bmp); }
                Intent open = new Intent(MainActivity.this, MainActivity.class).setAction(Intent.ACTION_MAIN);
                String label = (name == null || name.isEmpty()) ? "Lu's Lounge" : name;
                ShortcutInfo info = new ShortcutInfo.Builder(MainActivity.this, "disguise-" + System.currentTimeMillis()).setShortLabel(label).setLongLabel(label).setIcon(icon).setIntent(open).build();
                return sm.requestPinShortcut(info, null);
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean setCode(String code) {
            if (code == null || !code.matches("[0-9]{4,8}")) return false;   // 4+ digits, so it can never be anything like 911 or 112
            prefs().edit().putString("code", code).apply();
            return true;
        }
        @JavascriptInterface public boolean setIconHidden(boolean hide) {
            if (hide && prefs().getString("code", "").isEmpty()) return false;   // never hide the icon unless there is a way back in
            getPackageManager().setComponentEnabledSetting(alias(),
                hide ? PackageManager.COMPONENT_ENABLED_STATE_DISABLED : PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            return true;
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == PICK && picker != null) {
            picker.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picker = null;
        } else super.onActivityResult(code, result, data);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    @Override
    public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
}
