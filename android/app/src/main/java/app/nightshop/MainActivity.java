package app.nightshop;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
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
            return "{\"native\":true,\"hidden\":" + hidden() + ",\"code\":\"" + prefs().getString("code", "") + "\"}";
        }
        @JavascriptInterface public boolean setCode(String code) {
            if (code == null || !code.matches("[0-9]{3,8}")) return false;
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
