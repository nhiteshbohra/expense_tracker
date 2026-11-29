package com.ktwapps.expensetracker.local;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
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
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_CAMERA = 1001;
    private static final String DISCOVERY_SERVICE = "_expensetracker._tcp.local";
    private static final int DISCOVERY_UDP_PORT = 41234;
    private static final int DEFAULT_SYNC_PORT = 18473;
    private static final String MULTICAST_ADDR = "224.0.0.251";

    private PermissionRequest pendingWebPermission;
    private volatile boolean udpResponderRunning = false;
    private DatagramSocket udpResponderSocket = null;
    private final Set<String> seenPairSessions = java.util.Collections.synchronizedSet(new HashSet<>());
    private volatile String localDeviceId = "android-phone";
    private volatile String localDeviceName = Build.MODEL != null ? Build.MODEL : "Android-Phone";
    private volatile String localFingerprint = "ANDROID";

    private List<String> getLocalIpv4Addresses() {
        List<String> ips = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (iface.isLoopback() || !iface.isUp()) continue;
                String name = iface.getName() != null ? iface.getName().toLowerCase() : "";
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun") || name.startsWith("dummy")) {
                    continue;
                }
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String host = addr.getHostAddress();
                        if (host != null && !host.startsWith("169.254.") && !ips.contains(host)) {
                            ips.add(host);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return ips;
    }

    private Set<InetAddress> getBroadcastTargets() {
        Set<InetAddress> targets = new HashSet<>();
        try { targets.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignored) {}
        try { targets.add(InetAddress.getByName(MULTICAST_ADDR)); } catch (Exception ignored) {}
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (iface.isLoopback() || !iface.isUp()) continue;
                for (InterfaceAddress ia : iface.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast instanceof Inet4Address) {
                        targets.add(bcast);
                    }
                }
            }
        } catch (Exception ignored) {}
        return targets;
    }

    private byte[] buildDiscoveryPacket(String type) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("service", DISCOVERY_SERVICE);
            obj.put("protocol_version", 1);
            obj.put("type", type);
            obj.put("device_id", localDeviceId);
            obj.put("device_name", localDeviceName);
            obj.put("platform", "Android");
            obj.put("port", 0);
            obj.put("can_accept_http", false);
            obj.put("fingerprint", localFingerprint);
            return obj.toString().getBytes(StandardCharsets.UTF_8);
        } catch (Exception e) {
            return new byte[0];
        }
    }

    private void startUdpBeaconResponder() {
        if (udpResponderRunning) return;
        udpResponderRunning = true;
        new Thread(() -> {
            try {
                DatagramSocket sock = new DatagramSocket(null);
                sock.setReuseAddress(true);
                sock.setBroadcast(true);
                sock.bind(new InetSocketAddress(DISCOVERY_UDP_PORT));
                sock.setSoTimeout(3000);
                udpResponderSocket = sock;

                byte[] announce = buildDiscoveryPacket("announce");
                for (InetAddress target : getBroadcastTargets()) {
                    try {
                        sock.send(new DatagramPacket(announce, announce.length, target, DISCOVERY_UDP_PORT));
                    } catch (Exception ignored) {}
                }

                byte[] buf = new byte[4096];
                long lastAnnounce = System.currentTimeMillis();
                while (udpResponderRunning && !sock.isClosed()) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        sock.receive(pkt);
                        String text = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                        JSONObject msg = new JSONObject(text);
                        if (!DISCOVERY_SERVICE.equals(msg.optString("service"))) continue;
                        String senderId = msg.optString("device_id", "");
                        if (senderId.isEmpty() || senderId.equals(localDeviceId)) continue;
                        String msgType = msg.optString("type", "");
                        if ("discover".equals(msgType)) {
                            byte[] reply = buildDiscoveryPacket("announce");
                            sock.send(new DatagramPacket(reply, reply.length, pkt.getAddress(), pkt.getPort()));
                        } else if ("pair_request".equals(msgType)) {
                            String sid = msg.optString("session_id", "");
                            if (!sid.isEmpty() && seenPairSessions.add(sid)) {
                                if (!msg.has("host") || msg.optString("host", "").isEmpty()) {
                                    msg.put("host", pkt.getAddress().getHostAddress());
                                }
                                emitIncomingPairRequest(msg);
                            }
                        }
                    } catch (SocketTimeoutException ignored) {
                        if (System.currentTimeMillis() - lastAnnounce >= 15000) {
                            lastAnnounce = System.currentTimeMillis();
                            byte[] ping = buildDiscoveryPacket("announce");
                            for (InetAddress target : getBroadcastTargets()) {
                                try {
                                    sock.send(new DatagramPacket(ping, ping.length, target, DISCOVERY_UDP_PORT));
                                } catch (Exception ignored2) {}
                            }
                        }
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {
                udpResponderRunning = false;
            }
        }, "RupeeTrack-UDP-Beacon").start();
    }

    private JSONObject probeHttpPeer(String host, int port) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + host + ":" + port + "/api/devices/self");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(400);
            conn.setReadTimeout(600);
            if (conn.getResponseCode() != 200) return null;
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line);
                    if (sb.length() > 16384) return null;
                }
                JSONObject dev = new JSONObject(sb.toString());
                String id = dev.optString("device_id", "");
                if (id.isEmpty() || id.equals(localDeviceId)) return null;
                dev.put("host", host);
                dev.put("port", port);
                dev.put("can_accept_http", true);
                return dev;
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void emitNearbyPeer(final JSONObject peer) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String quoted = JSONObject.quote(peer.toString());
        runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
            "if (window.__onNearbyPeerFound) window.__onNearbyPeerFound(JSON.parse(" + quoted + "));",
            null
        ));
    }

    private void emitNearbyDone(final JSONArray peers) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String quoted = JSONObject.quote(peers.toString());
        runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
            "if (window.__onNearbyScanDone) window.__onNearbyScanDone(JSON.parse(" + quoted + "));",
            null
        ));
    }

    private void emitIncomingPairRequest(final JSONObject req) {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final String quoted = JSONObject.quote(req.toString());
        runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
            "if (window.__onIncomingPairRequest) window.__onIncomingPairRequest(JSON.parse(" + quoted + "));",
            null
        ));
    }

    private class DiscoveryBridge {
        @JavascriptInterface
        public void setLocalDevice(String deviceId, String deviceName, String fingerprint) {
            if (deviceId != null && !deviceId.trim().isEmpty()) localDeviceId = deviceId.trim();
            if (deviceName != null && !deviceName.trim().isEmpty()) localDeviceName = deviceName.trim();
            if (fingerprint != null && !fingerprint.trim().isEmpty()) localFingerprint = fingerprint.trim();
        }

        @JavascriptInterface
        public String getLocalIps() {
            JSONArray arr = new JSONArray();
            for (String ip : getLocalIpv4Addresses()) arr.put(ip);
            return arr.toString();
        }

        @JavascriptInterface
        public void discoverNearby(final String extraHost, final int extraPort) {
            new Thread(() -> {
                ConcurrentHashMap<String, JSONObject> found = new ConcurrentHashMap<>();
                WifiManager.MulticastLock lock = null;
                try {
                    WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                    if (wm != null) {
                        lock = wm.createMulticastLock("RupeeTrackDiscoveryLock");
                        lock.setReferenceCounted(true);
                        lock.acquire();
                    }
                } catch (Exception ignored) {}

                try {
                    // 1. Instant UDP discover probe on all broadcast & multicast addresses
                    Thread udpThread = new Thread(() -> {
                        DatagramSocket probeSock = null;
                        try {
                            probeSock = new DatagramSocket();
                            probeSock.setBroadcast(true);
                            probeSock.setSoTimeout(300);
                            byte[] discoverBuf = buildDiscoveryPacket("discover");
                            for (InetAddress target : getBroadcastTargets()) {
                                try {
                                    probeSock.send(new DatagramPacket(discoverBuf, discoverBuf.length, target, DISCOVERY_UDP_PORT));
                                } catch (Exception ignored) {}
                            }
                            long deadline = System.currentTimeMillis() + 1100;
                            byte[] rbuf = new byte[4096];
                            while (System.currentTimeMillis() < deadline) {
                                try {
                                    DatagramPacket rpkt = new DatagramPacket(rbuf, rbuf.length);
                                    probeSock.receive(rpkt);
                                    String text = new String(rpkt.getData(), 0, rpkt.getLength(), StandardCharsets.UTF_8);
                                    JSONObject msg = new JSONObject(text);
                                    if (!DISCOVERY_SERVICE.equals(msg.optString("service"))) continue;
                                    String id = msg.optString("device_id", "");
                                    int p = msg.optInt("port", 0);
                                    if (id.isEmpty() || id.equals(localDeviceId) || p <= 0) continue;
                                    String rHost = rpkt.getAddress().getHostAddress();
                                    JSONObject peer = new JSONObject();
                                    peer.put("device_id", id);
                                    peer.put("device_name", msg.optString("device_name", "RupeeTrack Desktop"));
                                    peer.put("platform", msg.optString("platform", "Desktop"));
                                    peer.put("fingerprint", msg.optString("fingerprint", ""));
                                    peer.put("host", rHost);
                                    peer.put("port", p);
                                    peer.put("can_accept_http", true);
                                    if (found.putIfAbsent(id, peer) == null) {
                                        emitNearbyPeer(peer);
                                    }
                                } catch (SocketTimeoutException ignored) {
                                } catch (Exception ignored) {}
                            }
                        } catch (Exception ignored) {
                        } finally {
                            if (probeSock != null) probeSock.close();
                        }
                    });
                    udpThread.start();

                    // 2. Parallel native Java TCP/HTTP scan of exact active Wi-Fi subnet(s)
                    ExecutorService pool = Executors.newFixedThreadPool(48);
                    final int scanPort = extraPort > 0 ? extraPort : DEFAULT_SYNC_PORT;

                    if (extraHost != null && !extraHost.trim().isEmpty()) {
                        final String cleanExtra = extraHost.trim();
                        pool.submit(() -> {
                            JSONObject peer = probeHttpPeer(cleanExtra, scanPort);
                            if (peer != null && found.putIfAbsent(peer.optString("device_id"), peer) == null) {
                                emitNearbyPeer(peer);
                            }
                        });
                    }

                    // USB adb reverse loopback check
                    pool.submit(() -> {
                        JSONObject peer = probeHttpPeer("127.0.0.1", DEFAULT_SYNC_PORT);
                        if (peer != null && found.putIfAbsent(peer.optString("device_id"), peer) == null) {
                            emitNearbyPeer(peer);
                        }
                    });

                    List<String> localIps = getLocalIpv4Addresses();
                    Set<String> selfSet = new HashSet<>(localIps);
                    Set<String> subnets = new HashSet<>();
                    for (String ip : localIps) {
                        int lastDot = ip.lastIndexOf('.');
                        if (lastDot > 0) subnets.add(ip.substring(0, lastDot));
                    }
                    for (String prefix : subnets) {
                        for (int i = 1; i <= 254; i++) {
                            final String candidate = prefix + "." + i;
                            if (selfSet.contains(candidate)) continue;
                            pool.submit(() -> {
                                JSONObject peer = probeHttpPeer(candidate, DEFAULT_SYNC_PORT);
                                if (peer != null && found.putIfAbsent(peer.optString("device_id"), peer) == null) {
                                    emitNearbyPeer(peer);
                                }
                            });
                        }
                    }

                    pool.shutdown();
                    pool.awaitTermination(5, TimeUnit.SECONDS);
                    udpThread.join(1200);
                } catch (Exception ignored) {
                } finally {
                    if (lock != null && lock.isHeld()) {
                        try { lock.release(); } catch (Exception ignored) {}
                    }
                }

                JSONArray result = new JSONArray();
                for (JSONObject p : found.values()) result.put(p);
                emitNearbyDone(result);
            }, "RupeeTrack-LAN-Scan").start();
        }
    }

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
        startUdpBeaconResponder();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new UpdaterBridge(), "RupeeTrackUpdater");
            this.bridge.getWebView().addJavascriptInterface(new BiometricBridge(), "RupeeTrackBiometric");
            this.bridge.getWebView().addJavascriptInterface(new DiscoveryBridge(), "RupeeTrackDiscovery");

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
    public void onDestroy() {
        udpResponderRunning = false;
        if (udpResponderSocket != null) {
            try { udpResponderSocket.close(); } catch (Exception ignored) {}
            udpResponderSocket = null;
        }
        super.onDestroy();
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
