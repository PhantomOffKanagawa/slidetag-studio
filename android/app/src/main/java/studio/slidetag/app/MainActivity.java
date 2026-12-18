package studio.slidetag.app;

import android.graphics.Rect;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.util.Consumer;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import com.getcapacitor.BridgeActivity;

/**
 * Capacitor shell plus one extra: it tells the web UI where a foldable's hinge
 * is, because Android WebView does not expose the CSS viewport-segments API.
 * The page reads it through SlideTagHost.fold() and window.__slidetagFold().
 */
public class MainActivity extends BridgeActivity {

    private WindowInfoTrackerCallbackAdapter windowInfo;
    private volatile String fold = "null";
    private final Consumer<WindowLayoutInfo> onLayout = this::publishFold;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        windowInfo = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(this));
        getBridge().getWebView().addJavascriptInterface(new Host(), "SlideTagHost");
    }

    @Override
    public void onStart() {
        super.onStart();
        windowInfo.addWindowLayoutInfoListener(this, ContextCompat.getMainExecutor(this), onLayout);
    }

    @Override
    public void onStop() {
        super.onStop();
        windowInfo.removeWindowLayoutInfoListener(onLayout);
    }

    /** Describe a separating fold in CSS pixels relative to the WebView, or "null". */
    private void publishFold(WindowLayoutInfo info) {
        WebView webView = getBridge().getWebView();
        String next = "null";
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (!(feature instanceof FoldingFeature)) continue;
            FoldingFeature folding = (FoldingFeature) feature;
            if (!folding.isSeparating() && folding.getState() != FoldingFeature.State.HALF_OPENED) continue;
            int[] origin = new int[2];
            webView.getLocationInWindow(origin);
            float density = getResources().getDisplayMetrics().density;
            Rect b = folding.getBounds();
            boolean vertical = folding.getOrientation() == FoldingFeature.Orientation.VERTICAL;
            next = "{\"orientation\":\"" + (vertical ? "vertical" : "horizontal") + "\""
                + ",\"left\":" + (b.left - origin[0]) / density
                + ",\"top\":" + (b.top - origin[1]) / density
                + ",\"right\":" + (b.right - origin[0]) / density
                + ",\"bottom\":" + (b.bottom - origin[1]) / density + "}";
            break;
        }
        fold = next;
        webView.evaluateJavascript("window.__slidetagFold && window.__slidetagFold(" + next + ")", null);
    }

    private final class Host {
        @JavascriptInterface
        public String fold() {
            return fold;
        }
    }
}
