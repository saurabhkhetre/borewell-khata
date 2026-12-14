package in.borewellkhata.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Keeps one backup file up to date in a place the user picks once, such as Google Drive.
 *
 * It uses Android's own file picker (Storage Access Framework). The Drive app does the uploading, so this app
 * needs no internet permission, no sign-in and no API key, and it works without any app store.
 */
@CapacitorPlugin(name = "Backup")
public class BackupPlugin extends Plugin {
    private static final String URI = "uri";
    private static final int READ_WRITE = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("cloud-backup", Context.MODE_PRIVATE);
    }

    private ContentResolver files() {
        return getContext().getContentResolver();
    }

    /** The chosen file, or null if none was chosen or Android no longer lets us write to it. */
    private Uri target() {
        String saved = prefs().getString(URI, null);
        if (saved == null) return null;
        for (UriPermission p : files().getPersistedUriPermissions()) {
            if (p.isWritePermission() && p.getUri().toString().equals(saved)) return p.getUri();
        }
        return null;
    }

    private JSObject describe() {
        Uri uri = target();
        JSObject r = new JSObject();
        r.put("on", uri != null);
        r.put("lost", uri == null && prefs().contains(URI));   // was on, but access is gone (file deleted, Drive signed out)
        if (uri != null) {
            String host = String.valueOf(uri.getAuthority());
            // these are folders on the phone itself: they don't help if the phone is lost
            boolean phone = host.startsWith("com.android.externalstorage") || host.startsWith("com.android.providers.");
            String place = "this phone";
            if (!phone) {
                ProviderInfo info = getContext().getPackageManager().resolveContentProvider(host, 0);
                place = host.startsWith("com.google.android.apps.docs") ? "Google Drive"
                    : info != null ? info.applicationInfo.loadLabel(getContext().getPackageManager()).toString() : "another app";
            }
            r.put("place", place);
            r.put("offPhone", !phone);
        }
        r.put("at", prefs().getLong("at", 0));
        r.put("rev", prefs().getLong("rev", -1));
        return r;
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(describe());
    }

    /** Ask once where to keep the automatic backup. */
    @PluginMethod
    public void choose(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json").putExtra(Intent.EXTRA_TITLE, call.getString("name", "Borewell-Khata-backup.json"));
        startActivityForResult(call, i, "chosen");
    }

    @ActivityCallback
    private void chosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        bridge.execute(() -> {
            try {
                files().takePersistableUriPermission(uri, READ_WRITE);
                // if an existing backup was picked, hand its contents back so it is never overwritten unseen
                String existing = "";
                try { existing = new String(read(uri), StandardCharsets.UTF_8); } catch (Exception ignored) { /* new empty file */ }
                prefs().edit().clear().putString(URI, uri.toString()).commit();
                call.resolve(describe().put("existing", existing));
            } catch (Exception e) {
                call.reject("That place can't be used for automatic backup. Please choose Google Drive. (" + e.getMessage() + ")");
            }
        });
    }

    @PluginMethod
    public void off(PluginCall call) {
        Uri uri = target();
        if (uri != null) files().releasePersistableUriPermission(uri, READ_WRITE);
        prefs().edit().clear().commit();
        call.resolve(describe());
    }

    /** Replace the backup's contents, then read it back: it only counts as saved if every byte matches. */
    @PluginMethod
    public void write(PluginCall call) {
        Uri uri = target();
        String data = call.getString("data");
        if (uri == null || data == null) {
            call.reject("Automatic backup is off");
            return;
        }
        try {
            byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = files().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("the file could not be opened");
                out.write(bytes);
            }
            if (!Arrays.equals(bytes, read(uri))) throw new IOException("the saved copy did not match");
            prefs().edit().putLong("at", System.currentTimeMillis()).putLong("rev", call.getLong("rev", 0L)).commit();
            call.resolve(describe());
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** Pick a backup to restore. Opens in the folder where this app (even before a reinstall) left its daily backups. */
    @PluginMethod
    public void open(PluginCall call) {
        Uri folder = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents/BorewellKhata/auto");
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")   // many phones don't recognise .json and would grey the backup out
            .putExtra(DocumentsContract.EXTRA_INITIAL_URI, folder);
        startActivityForResult(call, i, "opened");
    }

    @ActivityCallback
    private void opened(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.resolve(new JSObject().put("cancelled", true));
            return;
        }
        bridge.execute(() -> {
            try {
                call.resolve(new JSObject().put("name", nameOf(uri)).put("text", new String(read(uri), StandardCharsets.UTF_8)));
            } catch (Exception e) {
                call.reject("Could not read that file: " + e.getMessage());
            }
        });
    }

    private byte[] read(Uri uri) throws IOException {
        try (InputStream in = files().openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (in == null) throw new IOException("the file could not be opened");
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private String nameOf(Uri uri) {
        try (Cursor c = files().query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) { /* name is only for display */ }
        return "backup file";
    }
}
