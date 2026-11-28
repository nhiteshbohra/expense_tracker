package com.ktwapps.expensetracker.local;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    private static final int REQ_CAMERA = 1001;
    private PermissionRequest pendingWebPermission;

    private class UpdaterBridge {
        @JavascriptInterface
        public void installApk(final String downloadUrl) {
            if (downloadUrl == null ||
                !(downloadUrl.startsWith("https://github.com/nhiteshbohra/expense_tracker/releases/download/") ||
                  downloadUrl.startsWith("https://github.com/nhiteshbohra/expense-tracker/releases/download/"))) {
                notifyWeb("error", "Invalid release download URL");
                return;
            }
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    notifyWeb("downloading", "Downloading update...");
                    String currentUrl = downloadUrl;
                    int redirects = 0;
                    while (redirects < 5) {
                        URL url = new URL(currentUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setRequestProperty("User-Agent", "RupeeTrack-Android-Updater");
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(60000);
                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_TEMP ||
                            code == HttpURLConnection.HTTP_MOVED_PERM ||
                            code == HttpURLConnection.HTTP_SEE_OTHER ||
                            code == 307 || code == 308) {
                            String location = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (location == null) throw new Exception("Empty redirect");
                            currentUrl = location;
                            redirects++;
                            continue;
                        }
                        if (code < 200 || code >= 300) {
                            throw new Exception("Download failed (" + code + ")");
                        }
                        break;
                    }

                    File apkFile = new File(getCacheDir(), "RupeeTrack-update.apk");
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(apkFile)) {
                        byte[] buf = new byte[16384];
                        int len;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                        }
                    }

                    notifyWeb("installing", "Opening installer...");
                    Uri apkUri = FileProvider.getUriForFile(
                        MainActivity.this,
                        getPackageName() + ".fileprovider",
                        apkFile
                    );
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    runOnUiThread(() -> startActivity(intent));
                } catch (Exception e) {
                    notifyWeb("error", e.getMessage() != null ? e.getMessage() : "Update download failed");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }
    }

    private class BiometricBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            BiometricManager bm = BiometricManager.from(MainActivity.this);
            int res = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
            return res == BiometricManager.BIOMETRIC_SUCCESS;
        }

        @JavascriptInterface
        public void authenticate() {
            runOnUiThread(() -> {
                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock RupeeTrack")
                    .setSubtitle("Verify your identity to access your finances")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .build();

                BiometricPrompt prompt = new BiometricPrompt(
                    MainActivity.this,
                    ContextCompat.getMainExecutor(MainActivity.this),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            notifyBiometric(true);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            notifyBiometric(false);
                        }
                    }
                );
                prompt.authenticate(promptInfo);
            });
        }
    }

    private void notifyBiometric(final boolean ok) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
            "if (window.__onBiometricResult) window.__onBiometricResult(" + (ok ? "true" : "false") + ");",
            null
        ));
    }

    private void notifyWeb(final String status, final String message) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String safeStatus = status.replace("\\", "\\\\").replace("'", "\\'");
        final String safeMsg = (message == null ? "" : message).replace("\\", "\\\\").replace("'", "\\'");
        runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
            "if (window.__onAndroidUpdateStatus) window.__onAndroidUpdateStatus('" + safeStatus + "', '" + safeMsg + "');",
            null
        ));
    }

    private void dispatchSharedTextIntent(Intent intent) {
        if (intent == null || this.bridge == null || this.bridge.getWebView() == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType())) {
            String shared = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (shared != null && !shared.trim().isEmpty()) {
                final String escaped = shared
                    .replace("\\", "\\\\")
                    .replace("'", "\\'")
                    .replace("\n", " ")
                    .replace("\r", " ");
                bridge.getWebView().postDelayed(() -> bridge.getWebView().evaluateJavascript(
                    "if (window.__handleSharedSms) window.__handleSharedSms('" + escaped + "');",
                    null
                ), 600);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        dispatchSharedTextIntent(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new UpdaterBridge(), "RupeeTrackUpdater");
            this.bridge.getWebView().addJavascriptInterface(new BiometricBridge(), "RupeeTrackBiometric");

            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    bridge.getWebView().evaluateJavascript(
                        "(function(){ return window.__handleAndroidBack ? window.__handleAndroidBack() : false; })()",
                        value -> {
                            if (!"true".equals(value)) {
                                setEnabled(false);
                                getOnBackPressedDispatcher().onBackPressed();
                                setEnabled(true);
                            }
                        }
                    );
                }
            });
            this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> {
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                                == PackageManager.PERMISSION_GRANTED) {
                            request.grant(request.getResources());
                        } else {
                            pendingWebPermission = request;
                            ActivityCompat.requestPermissions(
                                MainActivity.this,
                                new String[]{Manifest.permission.CAMERA},
                                REQ_CAMERA
                            );
                        }
                    });
                }
            });
            dispatchSharedTextIntent(getIntent());
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA && pendingWebPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingWebPermission.grant(pendingWebPermission.getResources());
            } else {
                pendingWebPermission.deny();
            }
            pendingWebPermission = null;
        }
    }
}
