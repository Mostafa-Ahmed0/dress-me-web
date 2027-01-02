package io.github.mostafaahmed0.wardrobe;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.GeolocationPermissions;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * The web app, full screen and without a browser around it. The page comes from its address, so every update reaches
 * the app by itself, and its service worker keeps it for when there is no internet. What a page cannot do in here
 * (camera, gallery, location, saving, sharing) is handed to the phone.
 */
public final class MainActivity extends Activity {
    private static final int PICK = 1;
    private static final int LOCATE = 2;
    private static final int NOTIFY = 3;
    /** Closes what is open on top of the page, as Back does in Chrome; says whether there was something. */
    private static final String CLOSE_TOP = "(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); if (!d) return false;"
        + " d.dispatchEvent(new Event('cancel', { cancelable: true })); return true; })()";

    private final Uri home = Uri.parse(BuildConfig.HOME);
    private final Phone phone = new Phone(this);
    private FrameLayout root;
    private WebView web;
    private View offline;
    private ValueCallback<Uri[]> picking;
    private Uri photo;
    private Runnable afterLocate;
    /** How much of the page lies under the phone's bar at the bottom, in CSS pixels. */
    private float under;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        File[] old = Phone.shared(this).listFiles(); // photos and pictures handed over last time
        if (state == null && old != null) for (File f : old) f.delete();
        root = new FrameLayout(this);
        setContentView(root);
        // The page goes on under the bar one swipes to go home, and is told how high that is to keep its buttons clear of it.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, all) -> {
            Insets bars = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            int keyboard = all.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            v.setPadding(bars.left, bars.top, bars.right, keyboard);
            under = keyboard > 0 ? 0 : bars.bottom / getResources().getDisplayMetrics().density;
            tellUnder();
            return WindowInsetsCompat.CONSUMED;
        });
        showPage(state);
        if (state == null) finishSignIn(getIntent());
        if (state == null) takeIn(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        finishSignIn(i);
        takeIn(i);
        if (i.getBooleanExtra(Morning.TODAY, false)) web.evaluateJavascript("location.hash = '#/today'", null);
    }

    /** A sign-in begun here has ended, with one of the two links in the manifest. Its code is of use only to the page that began it, which holds the secret to it. */
    private void finishSignIn(Intent i) {
        Uri link = i.getData();
        if (link == null || !link.isHierarchical()) return;
        String code = link.getQueryParameter("code"), error = link.getQueryParameter("error");
        boolean failed = error != null && !error.equals("access_denied"); // that is somebody who thought better of it
        if (!failed && (code == null || !code.matches("[A-Za-z0-9_-]{8,128}"))) return;
        if (offline != null) root.removeView(offline);
        offline = null;
        web.loadUrl(BuildConfig.HOME + (failed ? "?error=failed" : "?code=" + code));
    }

    /** Pictures that another app shares are copied, since the permission to read them ends with this screen, and the page is told. */
    private void takeIn(Intent i) {
        boolean several = Intent.ACTION_SEND_MULTIPLE.equals(i.getAction());
        if (!several && !Intent.ACTION_SEND.equals(i.getAction())) return;
        if ((i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // opened again from the recent apps, not shared again
        List<Uri> from = new ArrayList<>();
        if (several) {
            List<Uri> all = IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri.class);
            if (all != null) from.addAll(all);
        } else {
            from.add(IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri.class));
        }
        // Only what other apps offer: an address of a file could be one of this app's own.
        from.removeIf(u -> u == null || !"content".equals(u.getScheme()) || (getPackageName() + ".files").equals(u.getAuthority()));
        new Thread(() -> {
            if (phone.takeIn(from) > 0) runOnUiThread(() -> {
                if (!isDestroyed()) web.evaluateJavascript("dispatchEvent(new Event('wardrobe-shared'))", null); // a page still loading asks by itself
            });
        }).start();
    }

    private void showPage(Bundle state) {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.room));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(phone, "WardrobeApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Asks());
        if (state == null || web.restoreState(state) == null) web.loadUrl(BuildConfig.HOME);
    }

    private void tellUnder() {
        if (web != null) web.evaluateJavascript("document.documentElement?.style.setProperty('--safe-bottom', '" + under + "px')", null);
    }

    private boolean isOurs(Uri u) {
        return home.getScheme().equals(u.getScheme()) && home.getAuthority().equals(u.getAuthority())
            && u.getPath() != null && u.getPath().startsWith(home.getPath());
    }

    /** Only the app's own pages are shown in here; they alone may reach the phone. */
    private final class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (isOurs(r.getUrl())) return false;
            if (r.hasGesture() && ("https".equals(r.getUrl().getScheme()) || "mailto".equals(r.getUrl().getScheme()))) open(new Intent(Intent.ACTION_VIEW, r.getUrl()));
            return true;
        }

        @Override
        public void onPageCommitVisible(WebView v, String url) {
            tellUnder();
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) showOffline();
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { // out of memory: start the page again
            root.removeAllViews();
            offline = null;
            v.destroy();
            picking = null;
            showPage(null);
            return true;
        }
    }

    private void showOffline() {
        if (offline != null) return;
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(getColor(R.color.room));
        int pad = Math.round(32 * getResources().getDisplayMetrics().density);
        l.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText(R.string.offline_title);
        title.setTextSize(22);
        title.setGravity(Gravity.CENTER);
        TextView text = new TextView(this);
        text.setText(R.string.offline_text);
        text.setTextSize(17);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, pad / 4, 0, pad / 2);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setAllCaps(false);
        retry.setOnClickListener(b -> {
            root.removeView(offline);
            offline = null;
            web.loadUrl(BuildConfig.HOME);
        });
        l.addView(title);
        l.addView(text);
        l.addView(retry, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(offline = l);
    }

    private final class Asks extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> answer, FileChooserParams p) {
            if (picking != null) picking.onReceiveValue(null);
            picking = answer;
            photo = null;
            String[] types = p.getAcceptTypes();
            boolean pictures = types.length > 0 && types[0].startsWith("image/");
            Intent ask;
            if (pictures && p.isCaptureEnabled()) {
                photo = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", new File(Phone.shared(MainActivity.this), "photo-" + System.currentTimeMillis() + ".jpg"));
                ask = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                ask = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(pictures ? "image/*" : "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            }
            try {
                startActivityForResult(ask, PICK);
            } catch (ActivityNotFoundException e) {
                answerPick(null);
                Toast.makeText(MainActivity.this, R.string.no_app, Toast.LENGTH_LONG).show();
            }
            return true;
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback answer) {
            afterLocate = () -> answer.invoke(origin, mayLocate(), false);
            if (mayLocate()) onRequestPermissionsResult(LOCATE, new String[0], new int[0]);
            else requestPermissions(new String[] {Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATE);
        }
    }

    private boolean mayLocate() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /** Before Android 13 there is nothing to ask: then it was switched off in the phone's settings. */
    void askToNotify() {
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
        else answerNotify();
    }

    private void answerNotify() {
        if (!Morning.allowed(this)) Morning.set(this, "", "{}");
        web.evaluateJavascript("dispatchEvent(new Event('wardrobe-reminder'))", null);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == NOTIFY) answerNotify();
        if (code != LOCATE || afterLocate == null) return;
        Runnable then = afterLocate;
        afterLocate = null;
        then.run();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK) return;
        Uri[] picked = null;
        if (result == RESULT_OK && photo != null) {
            picked = new Uri[] {photo};
        } else if (result == RESULT_OK && data != null && data.getClipData() != null) {
            picked = new Uri[data.getClipData().getItemCount()];
            for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
        } else if (result == RESULT_OK && data != null && data.getData() != null) {
            picked = new Uri[] {data.getData()};
        }
        answerPick(picked);
    }

    private void answerPick(Uri[] picked) {
        if (picking != null) picking.onReceiveValue(picked);
        picking = null;
    }

    void open(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show();
        }
    }

    @Override
    @SuppressWarnings("deprecation") // asks the page first, which only this one can
    public void onBackPressed() {
        web.evaluateJavascript(CLOSE_TOP, closed -> {
            if ("true".equals(closed)) return;
            if (offline == null && web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onDestroy() {
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}
