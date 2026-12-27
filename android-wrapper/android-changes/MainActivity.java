package ai.ytclipper.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Scanner;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * YT Clipper main activity.
 *
 * Handles Android's share sheet (ACTION_SEND / ACTION_SEND_MULTIPLE) and
 * ACTION_VIEW for YouTube links. The shared URL is extracted from the intent
 * payload and loaded inside the WebView as {server}/share?url=<url>, which
 * enqueues the automatic processing pipeline.
 *
 * Both cold starts (onCreate) and warm starts (onNewIntent) are handled, and
 * the activity is configured as singleTask so rapid repeat shares do not
 * spawn multiple instances. The web server additionally de-duplicates jobs
 * for the same video id.
 */
public class MainActivity extends BridgeActivity {
    private static final String TAG = "YTClipper";
    private static final Pattern URL_PATTERN =
            Pattern.compile("https?://[^\\s\"'<>)\\]]+", Pattern.CASE_INSENSITIVE);

    /** Target the WebView should load once the bridge is ready. */
    private String pendingShareTarget = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        String sharedUrl = extractSharedUrl(getIntent());
        if (sharedUrl != null) {
            String target = buildShareTarget(sharedUrl);
            if (target != null) {
                pendingShareTarget = target;
                Log.i(TAG, "Share intent on cold start: " + sharedUrl);
            }
        }
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onStart() {
        super.onStart();
        applyPendingShareTarget();
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String sharedUrl = extractSharedUrl(intent);
        if (sharedUrl == null) {
            return;
        }
        String target = buildShareTarget(sharedUrl);
        if (target == null) {
            return;
        }
        Log.i(TAG, "Share intent on warm start: " + sharedUrl);
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null) {
            webView.loadUrl(target);
        } else {
            pendingShareTarget = target;
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyPendingShareTarget();
    }

    private void applyPendingShareTarget() {
        if (pendingShareTarget == null) {
            return;
        }
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null) {
            String target = pendingShareTarget;
            pendingShareTarget = null;
            webView.loadUrl(target);
        }
    }

    /** Pull the first URL out of a share/view intent, or null when none is present. */
    private String extractSharedUrl(Intent intent) {
        if (intent == null) {
            return null;
        }
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            return data != null ? cleanUrl(data.toString()) : null;
        }
        if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            // YouTube shares "Title\nhttps://youtu.be/…" as EXTRA_TEXT; it can also
            // arrive as EXTRA_SUBJECT or a vnd.youtube URI in EXTRA_TEXT.
            StringBuilder haystack = new StringBuilder();
            appendExtra(haystack, intent.getStringExtra(Intent.EXTRA_TEXT));
            appendExtra(haystack, intent.getStringExtra(Intent.EXTRA_SUBJECT));
            appendExtra(haystack, intent.getStringExtra(Intent.EXTRA_TITLE));
            // ACTION_SEND_MULTIPLE may carry a list of CharSequence.
            ArrayList<CharSequence> list = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                list = intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT);
            }
            if (list != null) {
                for (CharSequence item : list) {
                    appendExtra(haystack, item != null ? item.toString() : null);
                }
            }
            return firstUrl(haystack.toString());
        }
        return null;
    }

    private static void appendExtra(StringBuilder haystack, String value) {
        if (value != null && !value.isEmpty()) {
            if (haystack.length() > 0) {
                haystack.append('\n');
            }
            haystack.append(value);
        }
    }

    private static String firstUrl(String text) {
        if (text == null) {
            return null;
        }
        Matcher matcher = URL_PATTERN.matcher(text);
        while (matcher.find()) {
            String candidate = cleanUrl(matcher.group());
            if (candidate != null) {
                return candidate;
            }
        }
        // vnd.youtube:VIDEO_ID shares
        Matcher vnd = Pattern.compile("vnd\\.youtube:([\\w-]{6,20})").matcher(text);
        if (vnd.find()) {
            return "https://youtu.be/" + vnd.group(1);
        }
        return null;
    }

    private static String cleanUrl(String url) {
        if (url == null) {
            return null;
        }
        String cleaned = url.trim();
        // strip trailing punctuation commonly pasted with links
        cleaned = cleaned.replaceAll("[.,;:!?}\\]]+$", "");
        if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) {
            return cleaned;
        }
        if (cleaned.startsWith("vnd.youtube:")) {
            String id = cleaned.substring("vnd.youtube:".length());
            return "https://youtu.be/" + id;
        }
        return null;
    }

    /** Resolve {serverBase}/share?url=… from the synced capacitor.config.json. */
    private String buildShareTarget(String sharedUrl) {
        String base = resolveServerBase();
        if (base == null) {
            Log.e(TAG, "No server.url found in capacitor.config.json — did you run npx cap sync?");
            return null;
        }
        return base + "/share?url=" + Uri.encode(sharedUrl);
    }

    private String resolveServerBase() {
        try (InputStream in = getAssets().open("capacitor.config.json");
             Scanner scanner = new Scanner(in).useDelimiter("\\A")) {
            String json = scanner.hasNext() ? scanner.next() : "";
            JSONObject root = new JSONObject(json);
            JSONObject server = root.optJSONObject("server");
            String url = server != null ? server.optString("url", null) : null;
            if (url != null && !url.isEmpty()) {
                return url.replaceAll("/+$", "");
            }
        } catch (Exception e) {
            Log.e(TAG, "Could not read capacitor.config.json", e);
        }
        return null;
    }
}
