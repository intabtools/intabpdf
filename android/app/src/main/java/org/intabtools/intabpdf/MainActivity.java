package org.intabtools.intabpdf;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.graphics.Rect;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewTreeObserver;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.annotation.VisibleForTesting;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.graphics.ColorUtils;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import org.intabtools.intabpdf.platform.NativePdfLaunchCoordinator;
import org.intabtools.intabpdf.platform.NativePdfPlugin;
import org.intabtools.intabpdf.platform.NativePdfPolicy;
import org.intabtools.intabpdf.platform.NativePdfResolutionResult;
import org.intabtools.intabpdf.platform.ScreenAwakePlugin;
import org.intabtools.intabpdf.save.DocumentSavePlugin;
import org.intabtools.intabpdf.scanner.bridge.DocumentScannerPlugin;
import java.io.File;

public class MainActivity extends BridgeActivity {
    static volatile boolean isProcessInitialized = false;
    private static final NativePdfLaunchCoordinator LAUNCH_COORDINATOR = new NativePdfLaunchCoordinator(
        NativePdfPolicy.MAX_ANDROID_PDF_BYTES,
        msg -> {
            Log.w("InTabPdfLaunch", msg);
            return kotlin.Unit.INSTANCE;
        }
    );
    private volatile boolean isWebUiReady = false;
    private volatile boolean isPdfSelectionActive = false;
    private boolean allowNextSelectAllPassThrough = false;
    private ActionMode activeWebViewActionMode = null;
    private ActionMode.Callback activeWebViewActionCallback = null;
    private ActionMode wrappedActionMode = null;
    private WebViewListener startupWebViewListener = null;
    private Runnable pendingSplashBarSync = null;
    // React owns the selected theme. Cache it only for this activity, including
    // updates received while the launch screen is still covering the WebView.
    private boolean hasAppTheme;
    private boolean appDark;
    private int headerColor;
    private int navigationColor;
    private ThemePaint pendingThemePaint;
    private boolean viewerFullscreen;
    private int previousBarBehavior;
    private int previousVisibleBars;

    public static NativePdfLaunchCoordinator getLaunchCoordinator() {
        return LAUNCH_COORDINATOR;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        isWebUiReady = false;
        isPdfSelectionActive = false;

        registerPlugin(DocumentScannerPlugin.class);
        registerPlugin(DocumentSavePlugin.class);
        registerPlugin(ScreenAwakePlugin.class);
        registerPlugin(NativePdfPlugin.class);
        super.onCreate(savedInstanceState);

        // Override Capacitor BridgeActivity's dark theme with the app's DayNight theme
        setTheme(org.intabtools.intabpdf.R.style.AppTheme_NoActionBar);
        handleIntent(getIntent());
        applyInitialWindowColors();
        // Keep Android's launch screen until the WebView can draw React's first
        // frame. A frame-commit callback cannot run while pre-draw is held.
        splash.setKeepOnScreenCondition(() -> !isWebUiReady);

        if (!isProcessInitialized) {
            isProcessInitialized = true;
            if (!LAUNCH_COORDINATOR.hasPendingPdf()) {
                final File cacheDir = getCacheDir();
                Thread cleanupThread = new Thread(
                    () -> cleanStaleExternalLaunchPdf(cacheDir),
                    "intab-cache-cleanup"
                );
                cleanupThread.setDaemon(true);
                cleanupThread.start();
            }
        }
        setupNativeBridge();
        setupStartupListeners();
    }

    static void cleanStaleExternalLaunchPdf(File cacheDir) {
        LAUNCH_COORDINATOR.cleanStaleLaunchCache(cacheDir);
    }

    @Override
    public void onNewIntent(Intent intent) {
        setIntent(intent);
        handleIntent(intent);
        super.onNewIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_VIEW.equals(action)) return;

        Uri uri = intent.getData();
        if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
            uri = intent.getClipData().getItemAt(0).getUri();
        }

        LAUNCH_COORDINATOR.onLaunchIntent(action, uri != null ? uri.toString() : null, getPackageName());
    }

    private void reapplySplashSystemBarAppearanceIfActive() {
        if (isWebUiReady || isFinishing() || isDestroyed()) {
            return;
        }
        int splashBgColor = ContextCompat.getColor(this, org.intabtools.intabpdf.R.color.splash_background);
        applySystemBarAppearance(splashBgColor, splashBgColor, !isSystemNightMode());
    }

    private void releaseSplashScreen() {
        if (isWebUiReady) return;
        isWebUiReady = true;
        if (pendingSplashBarSync != null) {
            getWindow().getDecorView().removeCallbacks(pendingSplashBarSync);
            pendingSplashBarSync = null;
        }
        applyAppSystemBars();
    }

    private void applyAppSystemBars() {
        if (!isWebUiReady || isFinishing() || isDestroyed()) return;
        if (hasAppTheme) {
            applySystemBarAppearance(headerColor, navigationColor, !appDark);
        } else {
            // The WebView error path can release the splash without mounting React.
            int background = ContextCompat.getColor(this, R.color.app_background);
            applySystemBarAppearance(background, background, !isSystemNightMode());
        }
    }

    private void setReadingFullscreen(boolean active) {
        if (isFinishing() || isDestroyed() || active == viewerFullscreen) return;
        View decor = getWindow().getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), decor);
        viewerFullscreen = active;
        if (active) {
            previousBarBehavior = controller.getSystemBarsBehavior();
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
            previousVisibleBars = 0;
            for (int type : new int[]{WindowInsetsCompat.Type.statusBars(), WindowInsetsCompat.Type.navigationBars()}) {
                if (insets == null || insets.isVisible(type)) previousVisibleBars |= type;
            }
            hideReadingBars();
        } else {
            controller.setSystemBarsBehavior(previousBarBehavior);
            controller.show(previousVisibleBars);
            applyAppSystemBars();
        }
    }

    private void hideReadingBars() {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            getWindow(), getWindow().getDecorView()
        );
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars());
    }

    private boolean isSystemNightMode() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarAppearance(int top, int bottom, boolean lightBars) {
        // Capacitor owns the decor insets. On edge-to-edge Android the transparent
        // status bar shows this backing directly. Never add another inset listener.
        getWindow().getDecorView().setBackgroundColor(top);
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(top);
        }
        // Still used for three-button navigation. API 24–25 only have white icons.
        getWindow().setNavigationBarColor(Build.VERSION.SDK_INT < 26 ? Color.BLACK : bottom);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
            getWindow(), getWindow().getDecorView()
        );
        if (controller != null) {
            // A modal can darken the header independently of the navigation bar.
            controller.setAppearanceLightStatusBars(ColorUtils.calculateLuminance(top) > 0.179);
            controller.setAppearanceLightNavigationBars(lightBars);
        }
    }

    private void setupNativeBridge() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new NativeIntentBridge(), "NativeIntent");
        } else {
            releaseSplashScreen();
        }
    }

    private void applyInitialWindowColors() {
        int bgColor = ContextCompat.getColor(this, org.intabtools.intabpdf.R.color.app_background);
        reapplySplashSystemBarAppearanceIfActive();
        // Capacitor also posts its initial system bar style to the UI thread.
        pendingSplashBarSync = () -> {
            pendingSplashBarSync = null;
            reapplySplashSystemBarAppearanceIfActive();
        };
        getWindow().getDecorView().post(pendingSplashBarSync);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(bgColor);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (!isWebUiReady) {
            reapplySplashSystemBarAppearanceIfActive();
        } else {
            // Capacitor reapplies its defaults in super.onConfigurationChanged.
            applyAppSystemBars();
            if (viewerFullscreen) hideReadingBars();
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyAppSystemBars();
        if (viewerFullscreen) hideReadingBars();
    }

    private void setupStartupListeners() {
        if (getBridge() == null) {
            releaseSplashScreen();
            return;
        }
        startupWebViewListener = new WebViewListener() {
            @Override
            public void onPageStarted(WebView webView) {
                // A full WebView reload bypasses React's unmount cleanup.
                setReadingFullscreen(false);
            }

            @Override
            public void onPageLoaded(WebView webView) {
                if (!isWebUiReady && getBridge() != null) {
                    String errorUrl = getBridge().getErrorUrl();
                    if (errorUrl != null && errorUrl.equals(webView.getUrl())) {
                        markInitialUiReadyAfterPaint();
                    }
                }
            }

            @Override
            public void onReceivedError(WebView webView) {
                if (!isWebUiReady) {
                    markInitialUiReadyAfterPaint();
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                setReadingFullscreen(false);
                releaseSplashScreen();
                return super.onRenderProcessGone(view, detail);
            }
        };
        getBridge().addWebViewListener(startupWebViewListener);
    }

    private void markInitialUiReadyAfterPaint() {
        if (isWebUiReady) return;
        if (isFinishing() || isDestroyed()) {
            releaseSplashScreen();
            return;
        }
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            releaseSplashScreen();
            return;
        }
        webView.postVisualStateCallback(0L, new WebView.VisualStateCallback() {
            @Override
            public void onComplete(long requestId) {
                releaseSplashScreen();
            }
        });
    }

    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback) {
        return super.onWindowStartingActionMode(wrapPdfActionModeCallback(callback));
    }

    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) {
        return super.onWindowStartingActionMode(wrapPdfActionModeCallback(callback), type);
    }

    private ActionMode.Callback wrapPdfActionModeCallback(ActionMode.Callback delegate) {
        if (delegate == null || delegate instanceof PdfAwareActionModeCallback) {
            return delegate;
        }
        return new PdfAwareActionModeCallback(delegate);
    }

    @Override
    public void onActionModeStarted(ActionMode mode) {
        super.onActionModeStarted(mode);
        activeWebViewActionMode = mode;
        attachSelectAllInterceptor(mode);
    }

    @Override
    public void onActionModeFinished(ActionMode mode) {
        super.onActionModeFinished(mode);
        if (activeWebViewActionMode == mode) {
            activeWebViewActionMode = null;
            activeWebViewActionCallback = null;
        }
        if (wrappedActionMode == mode) {
            wrappedActionMode = null;
        }
    }

    private void attachSelectAllInterceptor(ActionMode mode) {
        if (mode == null || mode.getMenu() == null || mode == wrappedActionMode) {
            return;
        }
        Menu menu = mode.getMenu();
        for (int i = 0; i < menu.size(); i++) {
            MenuItem item = menu.getItem(i);
            if (isSelectAllMenuItem(item)) {
                item.setOnMenuItemClickListener(clickedItem -> {
                    if (allowNextSelectAllPassThrough) {
                        allowNextSelectAllPassThrough = false;
                        return false;
                    }
                    return handleNativeSelectAllMenuAction(mode, clickedItem, activeWebViewActionCallback);
                });
            }
        }
    }

    private boolean handleNativeSelectAllMenuAction(
        ActionMode mode,
        MenuItem selectAllItem,
        ActionMode.Callback delegate
    ) {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            return false;
        }
        final int itemId = selectAllItem != null ? selectAllItem.getItemId() : 0;
        webView.evaluateJavascript(
            "(window.__intabHandleNativeSelectAll ? window.__intabHandleNativeSelectAll() : 'passthrough');",
            value -> {
                if ("\"handled\"".equals(value) || "\"restricted\"".equals(value)) {
                    // Selection was already scoped to the PDF text layer (or blocked by PDF permissions).
                    return;
                }
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                passThroughNativeSelectAll(mode, itemId, delegate);
            }
        );
        return true;
    }

    private void passThroughNativeSelectAll(ActionMode mode, int itemId, ActionMode.Callback delegate) {
        if (mode == null) {
            return;
        }
        Menu menu = mode.getMenu();
        if (menu == null) {
            return;
        }
        MenuItem targetItem = itemId != 0 ? menu.findItem(itemId) : findSelectAllMenuItem(menu);
        allowNextSelectAllPassThrough = true;
        try {
            if (delegate != null && targetItem != null) {
                if (delegate.onActionItemClicked(mode, targetItem)) {
                    return;
                }
            }
            if (itemId != 0) {
                menu.performIdentifierAction(itemId, 0);
            }
        } finally {
            allowNextSelectAllPassThrough = false;
        }
    }

    private MenuItem findSelectAllMenuItem(Menu menu) {
        if (menu == null) return null;
        for (int i = 0; i < menu.size(); i++) {
            MenuItem candidate = menu.getItem(i);
            if (isSelectAllMenuItem(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    private final class PdfAwareActionModeCallback extends ActionMode.Callback2 {
        private final ActionMode.Callback delegate;

        PdfAwareActionModeCallback(ActionMode.Callback delegate) {
            this.delegate = delegate;
        }

        @Override
        public boolean onCreateActionMode(ActionMode mode, Menu menu) {
            wrappedActionMode = mode;
            activeWebViewActionMode = mode;
            activeWebViewActionCallback = delegate;
            return delegate.onCreateActionMode(mode, menu);
        }

        @Override
        public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
            wrappedActionMode = mode;
            activeWebViewActionMode = mode;
            activeWebViewActionCallback = delegate;
            return delegate.onPrepareActionMode(mode, menu);
        }

        @Override
        public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
            if (isSelectAllMenuItem(item) && !allowNextSelectAllPassThrough) {
                if (handleNativeSelectAllMenuAction(mode, item, delegate)) {
                    return true;
                }
            }
            return delegate.onActionItemClicked(mode, item);
        }

        @Override
        public void onDestroyActionMode(ActionMode mode) {
            delegate.onDestroyActionMode(mode);
            if (wrappedActionMode == mode) {
                wrappedActionMode = null;
            }
            if (activeWebViewActionCallback == delegate) {
                activeWebViewActionCallback = null;
            }
        }

        @Override
        public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
            if (delegate instanceof ActionMode.Callback2 callback2) {
                callback2.onGetContentRect(mode, view, outRect);
            } else {
                super.onGetContentRect(mode, view, outRect);
            }
        }
    }

    private boolean isSelectAllMenuItem(MenuItem item) {
        if (item == null) return false;
        if (item.getItemId() == android.R.id.selectAll) return true;
        CharSequence title = item.getTitle();
        if (title == null) return false;
        String titleText = title.toString().trim();
        String systemSelectAll = getString(android.R.string.selectAll);
        return titleText.equalsIgnoreCase(systemSelectAll) || "Select all".equalsIgnoreCase(titleText);
    }

    @Override
    public void onDestroy() {
        if (pendingThemePaint != null) pendingThemePaint.detach();
        isPdfSelectionActive = false;
        activeWebViewActionMode = null;
        activeWebViewActionCallback = null;
        wrappedActionMode = null;
        if (getBridge() != null && startupWebViewListener != null) {
            getBridge().removeWebViewListener(startupWebViewListener);
            startupWebViewListener = null;
        }
        releaseSplashScreen();
        super.onDestroy();
    }

    @VisibleForTesting
    public boolean isWebUiReadyForTest() {
        return isWebUiReady;
    }

    // Publish a live theme change in one draw. The bridge arrives before the
    // WebView repaints, but the new web frame can precede its ready callback.
    private class ThemePaint extends WebView.VisualStateCallback implements ViewTreeObserver.OnPreDrawListener {
        private final WebView webView = getBridge().getWebView();
        private int skippedDraws;

        void start() {
            webView.getViewTreeObserver().addOnPreDrawListener(this);
            webView.postVisualStateCallback(0L, this);
        }

        void detach() {
            webView.getViewTreeObserver().removeOnPreDrawListener(this);
            pendingThemePaint = null;
        }

        @Override
        public boolean onPreDraw() {
            // Fail open if the renderer stops responding.
            if (++skippedDraws < 6) return false;
            onComplete(0L);
            return true;
        }

        @Override
        public void onComplete(long requestId) {
            if (pendingThemePaint != this) return;
            detach();
            applyAppSystemBars();
        }
    }

    public class NativeIntentBridge {

        @JavascriptInterface
        public void setViewerFullscreen(boolean active) {
            runOnUiThread(() -> setReadingFullscreen(active));
        }

        @JavascriptInterface
        public void setSystemBarTheme(boolean dark, int topRgb, int bottomRgb) {
            if (topRgb < 0 || topRgb > 0xffffff || bottomRgb < 0 || bottomRgb > 0xffffff) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                int top = Color.BLACK | topRgb;
                int bottom = Color.BLACK | bottomRgb;
                if (hasAppTheme && appDark == dark && headerColor == top && navigationColor == bottom) return;
                boolean switching = hasAppTheme && appDark != dark;
                appDark = dark;
                headerColor = top;
                navigationColor = bottom;
                hasAppTheme = true;
                if (!isWebUiReady) return; // Splash release owns the first draw.
                if (switching) {
                    if (pendingThemePaint != null) pendingThemePaint.detach();
                    pendingThemePaint = new ThemePaint();
                    pendingThemePaint.start();
                } else if (pendingThemePaint == null) {
                    applyAppSystemBars();
                }
            });
        }

        @JavascriptInterface
        public void notifyInitialUiReady() {
            runOnUiThread(() -> markInitialUiReadyAfterPaint());
        }

        @JavascriptInterface
        public void setPdfSelectionActive(boolean active) {
            isPdfSelectionActive = active;
            if (active && activeWebViewActionMode != null) {
                runOnUiThread(() -> attachSelectAllInterceptor(activeWebViewActionMode));
            }
        }

        @JavascriptInterface
        public boolean hasPendingPdf() {
            return LAUNCH_COORDINATOR.hasPendingPdf();
        }

        @JavascriptInterface
        public String getPendingPdf() {
            return LAUNCH_COORDINATOR.consumePendingPdf();
        }

        @JavascriptInterface
        public void clearPendingPdf() {
            LAUNCH_COORDINATOR.clearPendingPdf();
            Intent mainIntent = new Intent(Intent.ACTION_MAIN);
            mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            runOnUiThread(() -> setIntent(mainIntent));
        }

        @JavascriptInterface
        public synchronized String resolveNativePdf(String uriString) {
            NativePdfResolutionResult result = LAUNCH_COORDINATOR.resolvePdf(
                uriString,
                getPackageName(),
                getCacheDir(),
                new NativePdfPlugin.ContentResolverPdfSourceOpener(getContentResolver()),
                null
            );
            return result.toJsonString();
        }
    }
}
