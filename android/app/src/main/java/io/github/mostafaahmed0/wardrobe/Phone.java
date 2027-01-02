package io.github.mostafaahmed0.wardrobe;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/** What the page may ask of the phone (window.WardrobeApp, used by src/ui/phone.ts): saving and sharing its own files. */
final class Phone {
    private final MainActivity app;
    private File file;
    private String type;
    private boolean broken;

    Phone(MainActivity app) {
        this.app = app;
    }

    static File shared(android.content.Context c) {
        File dir = new File(c.getCacheDir(), "shared");
        dir.mkdirs();
        return dir;
    }

    private static final int MOST = 50;
    private static final long BIGGEST = 40_000_000;
    private static final int PART = 3 << 18; // divisible by 3, so the pieces of base64 fit together
    /** What other apps shared and the page has not dealt with yet. */
    private volatile List<File> arrived = List.of();

    /** Copies what other apps shared, in place of what was there, and says how many came. */
    synchronized int takeIn(List<Uri> from) {
        forgetArrived();
        List<File> in = new ArrayList<>();
        for (Uri u : from.subList(0, Math.min(MOST, from.size()))) {
            File to = new File(shared(app), "arrived-" + System.nanoTime());
            try (InputStream i = app.getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(to)) {
                byte[] some = new byte[65536];
                long size = 0;
                for (int n; i != null && size <= BIGGEST && (n = i.read(some)) > 0; size += n) out.write(some, 0, n);
                if (size > 0 && size <= BIGGEST) in.add(to);
                else to.delete();
            } catch (IOException | RuntimeException e) { // gone, or not for us
                to.delete();
            }
        }
        arrived = List.copyOf(in);
        return in.size();
    }

    @JavascriptInterface
    public int arrived() {
        return arrived.size();
    }

    /** One of them from a byte on, in base64; empty at its end. */
    @JavascriptInterface
    public String arrivedPart(int i, int at) {
        List<File> all = arrived;
        if (i < 0 || i >= all.size() || at < 0) return "";
        try (RandomAccessFile f = new RandomAccessFile(all.get(i), "r")) {
            byte[] part = new byte[(int) Math.max(0, Math.min(PART, f.length() - at))];
            f.seek(at);
            f.readFully(part);
            return Base64.encodeToString(part, Base64.NO_WRAP);
        } catch (IOException e) {
            return "";
        }
    }

    @JavascriptInterface
    public void forgetArrived() {
        for (File f : arrived) f.delete();
        arrived = List.of();
    }

    @JavascriptInterface
    public void begin(String name, String type) {
        this.type = type;
        file = new File(shared(app), name.replaceAll("[^A-Za-z0-9._-]", "_"));
        broken = file.exists() && !file.delete();
    }

    @JavascriptInterface
    public void add(String part) {
        try (OutputStream out = new FileOutputStream(file, true)) {
            out.write(Base64.decode(part, Base64.DEFAULT));
        } catch (IOException | IllegalArgumentException e) {
            broken = true; // e.g. the phone is full
        }
    }

    @JavascriptInterface
    public boolean save() {
        if (broken) return false;
        ContentResolver r = app.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, file.getName());
        v.put(MediaStore.MediaColumns.MIME_TYPE, type);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri to = null;
        try {
            to = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (to == null) return false;
            try (OutputStream out = r.openOutputStream(to)) {
                Files.copy(file.toPath(), out);
            }
            v.clear();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            r.update(to, v, null, null);
            file.delete();
            return true;
        } catch (IOException | RuntimeException e) {
            if (to != null) r.delete(to, null, null);
            return false;
        }
    }

    @JavascriptInterface
    public boolean share() {
        if (broken) return false;
        Uri u = FileProvider.getUriForFile(app, app.getPackageName() + ".files", file);
        Intent send = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(null, u)); // the share menu shows the picture
        show(send);
        return true;
    }

    @JavascriptInterface
    public void shareText(String text) {
        show(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text));
    }

    @JavascriptInterface
    public String version() {
        return BuildConfig.VERSION_NAME;
    }

    /** When the morning reminder comes; "" if it is off, or the phone does not let it be shown. */
    @JavascriptInterface
    public String reminder() {
        return Morning.allowed(app) ? Morning.time(app) : "";
    }

    /** [at]: "" for never. [days]: what it says on which day, as JSON. */
    @JavascriptInterface
    public void remind(String at, String days) {
        Morning.set(app, at, days);
        if (!at.isEmpty() && !Morning.allowed(app)) app.runOnUiThread(app::askToNotify);
    }

    /** What a page kept from before version 1.2 calls to sign in. */
    @JavascriptInterface
    public void openOutside(String url) {
        signIn(url);
    }

    /**
     * Google signs nobody in inside an app's own page. This opens a browser window that belongs to the app (a custom tab).
     * The sign-in ends with a link that closes it, whatever address the page asked for.
     */
    @JavascriptInterface
    public void signIn(String url) {
        Uri asked = Uri.parse(url);
        if (!"https".equals(asked.getScheme())) return;
        Uri.Builder u = asked.buildUpon().clearQuery();
        for (String k : asked.getQueryParameterNames()) if (!k.equals("redirect_to")) u.appendQueryParameter(k, asked.getQueryParameter(k));
        u.appendQueryParameter("redirect_to", "com.wardrobematch.app://auth-callback");
        Bundle tab = new Bundle();
        tab.putBinder("android.support.customtabs.extra.SESSION", null); // what makes it a custom tab
        app.runOnUiThread(() -> app.open(new Intent(Intent.ACTION_VIEW, u.build()).putExtras(tab)));
    }

    private void show(Intent send) {
        app.runOnUiThread(() -> app.open(Intent.createChooser(send, null)));
    }
}
