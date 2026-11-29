package com.ktwapps.expensetracker.local;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String DISCOVERY_SERVICE = "_expensetracker._tcp.local";
    private static final int DISCOVERY_UDP_PORT = 41234;
    private static final int DEFAULT_SYNC_PORT = 18473;
    private static final String MULTICAST_ADDR = "224.0.0.251";

    private volatile boolean udpResponderRunning = false;
    private DatagramSocket udpResponderSocket = null;
    private volatile boolean httpServerRunning = false;
    private ServerSocket httpServerSocket = null;
    private volatile int activeHttpPort = DEFAULT_SYNC_PORT;
    private volatile boolean jsHttpBridgeReady = false;
    private final AtomicInteger httpReqCounter = new AtomicInteger(1);
    private final ConcurrentHashMap<Integer, CompletableFuture<HttpResponse>> pendingHttpRequests = new ConcurrentHashMap<>();
    private final ExecutorService httpWorkers = Executors.newCachedThreadPool();

    private volatile String localDeviceId = "android-phone";
    private volatile String localDeviceName = Build.MODEL != null ? Build.MODEL : "Android-Phone";
    private volatile String localFingerprint = "ANDROID";
    private volatile File pendingUpdateApkFile = null;

    private final ActivityResultLauncher<Intent> installPermissionLauncher = registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
            File pending = pendingUpdateApkFile;
            if (pending == null || !pending.exists()) return;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                pendingUpdateApkFile = null;
                launchApkInstaller(pending);
            } else {
                notifyWeb("error", "Enable 'Allow from this source' for RupeeTrack, then tap Install Update again.");
            }
        }
    );

    private static final class HttpResponse {
        final int status;
        final String body;
        HttpResponse(int status, String body) {
            this.status = status;
            this.body = body != null ? body : "{}";
        }
    }

    private List<String> getLocalIpv4Addresses() {
        List<String> ips = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (iface.isLoopback() || !iface.isUp()) continue;
                String name = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                if (name.contains("rmnet") || name.contains("ccmni") || name.contains("clat") ||
                    name.startsWith("v4-") || name.startsWith("tun") || name.startsWith("dummy") ||
                    name.startsWith("p2p") || name.startsWith("rndis") || name.startsWith("usb") ||
                    name.equals("lo")) {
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
            obj.put("port", activeHttpPort);
            obj.put("can_accept_http", httpServerRunning);
            obj.put("fingerprint", localFingerprint);
            return obj.toString().getBytes(StandardCharsets.UTF_8);
        } catch (Exception e) {
            return new byte[0];
        }
    }

    private void startEmbeddedHttpServer() {
        if (httpServerRunning) return;
        httpServerRunning = true;
        new Thread(() -> {
            ServerSocket bound = null;
            for (int candidate = DEFAULT_SYNC_PORT; candidate <= DEFAULT_SYNC_PORT + 5; candidate++) {
                try {
                    ServerSocket s = new ServerSocket();
                    s.setReuseAddress(true);
                    s.bind(new InetSocketAddress(InetAddress.getByName("0.0.0.0"), candidate), 64);
                    bound = s;
                    activeHttpPort = candidate;
                    break;
                } catch (Exception ignored) {}
            }
            if (bound == null) {
                httpServerRunning = false;
                return;
            }
            httpServerSocket = bound;
            while (httpServerRunning && !bound.isClosed()) {
                try {
                    Socket client = bound.accept();
                    httpWorkers.submit(() -> handleHttpClient(client));
                } catch (Exception ignored) {}
            }
        }, "RupeeTrack-HTTP-18473").start();
    }

    private int findHeaderEnd(byte[] buf, int len) {
        for (int i = 0; i <= len - 4; i++) {
            if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n') {
                return i;
            }
        }
        return -1;
    }

    private void writeHttpResponse(OutputStream out, int status, String jsonBody) throws Exception {
        byte[] bodyBytes = (jsonBody != null ? jsonBody : "{}").getBytes(StandardCharsets.UTF_8);
        String reason = status == 200 ? "OK"
            : status == 201 ? "Created"
            : status == 204 ? "No Content"
            : status == 400 ? "Bad Request"
            : status == 401 ? "Unauthorized"
            : status == 403 ? "Forbidden"
            : status == 404 ? "Not Found"
            : status == 409 ? "Conflict"
            : status == 410 ? "Gone"
            : "Internal Server Error";
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(status).append(" ").append(reason).append("\r\n");
        hdr.append("Content-Type: application/json; charset=utf-8\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n");
        hdr.append("Access-Control-Allow-Headers: Content-Type, X-Device-Id, X-Timestamp, X-Nonce, X-Signature\r\n");
        hdr.append("Content-Length: ").append(bodyBytes.length).append("\r\n");
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
        if (status != 204 && bodyBytes.length > 0) {
            out.write(bodyBytes);
        }
        out.flush();
    }

    private void handleHttpClient(Socket client) {
        try {
            client.setSoTimeout(8000);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream());
            OutputStream out = client.getOutputStream();

            ByteArrayOutputStream raw = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int headerEnd = -1;
            int totalRead = 0;
            while (headerEnd < 0 && totalRead < 65536) {
                int r = in.read(chunk);
                if (r < 0) break;
                raw.write(chunk, 0, r);
                totalRead += r;
                headerEnd = findHeaderEnd(raw.toByteArray(), totalRead);
            }
            if (headerEnd < 0) {
                writeHttpResponse(out, 400, "{\"ok\":false,\"error\":\"Malformed HTTP request\"}");
                return;
            }

            byte[] allBytes = raw.toByteArray();
            String headerBlock = new String(allBytes, 0, headerEnd, StandardCharsets.US_ASCII);
            String[] lines = headerBlock.split("\r\n");
            if (lines.length == 0) {
                writeHttpResponse(out, 400, "{\"ok\":false,\"error\":\"Empty request\"}");
                return;
            }

            String[] reqParts = lines[0].split(" ");
            String method = reqParts.length > 0 ? reqParts[0].toUpperCase(Locale.ROOT) : "GET";
            String rawPath = reqParts.length > 1 ? reqParts[1] : "/";
            int queryIdx = rawPath.indexOf('?');
            String pathOnly = queryIdx >= 0 ? rawPath.substring(0, queryIdx) : rawPath;
            String remoteIp = client.getInetAddress() != null ? client.getInetAddress().getHostAddress() : "";

            if ("OPTIONS".equals(method)) {
                writeHttpResponse(out, 204, "");
                return;
            }

            JSONObject headersJson = new JSONObject();
            int contentLength = 0;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    String k = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    String v = lines[i].substring(colon + 1).trim();
                    headersJson.put(k, v);
                    if ("content-length".equals(k)) {
                        try { contentLength = Integer.parseInt(v); } catch (Exception ignored) {}
                    }
                }
            }
            headersJson.put("_remote_ip", remoteIp);

            int bodyOffset = headerEnd + 4;
            int bodyInBuf = Math.max(0, totalRead - bodyOffset);
            ByteArrayOutputStream bodyStream = new ByteArrayOutputStream();
            if (bodyInBuf > 0) {
                bodyStream.write(allBytes, bodyOffset, Math.min(bodyInBuf, Math.max(contentLength, bodyInBuf)));
            }
            int remaining = contentLength - bodyStream.size();
            while (remaining > 0) {
                int r = in.read(chunk, 0, Math.min(chunk.length, remaining));
                if (r < 0) break;
                bodyStream.write(chunk, 0, r);
                remaining -= r;
            }
            String bodyText = new String(bodyStream.toByteArray(), StandardCharsets.UTF_8);

            // Fast native fallback before WebView JS bridge settles (or for quick port scans)
            if (!jsHttpBridgeReady || ("GET".equals(method) && "/api/devices/self".equals(pathOnly))) {
                if ("GET".equals(method) && "/api/devices/self".equals(pathOnly)) {
                    JSONObject selfObj = new JSONObject();
                    selfObj.put("device_id", localDeviceId);
                    selfObj.put("device_name", localDeviceName);
                    selfObj.put("platform", "Android");
                    selfObj.put("fingerprint", localFingerprint);
                    selfObj.put("port", activeHttpPort);
                    selfObj.put("can_accept_http", true);
                    JSONArray ips = new JSONArray();
                    for (String ip : getLocalIpv4Addresses()) ips.put(ip);
                    selfObj.put("lan_ips", ips);
                    writeHttpResponse(out, 200, selfObj.toString());
                    return;
                }
                if ("GET".equals(method) && "/api/health".equals(pathOnly)) {
                    writeHttpResponse(out, 200, "{\"ok\":true,\"platform\":\"Android\",\"port\":" + activeHttpPort + "}");
                    return;
                }
            }

            if (this.bridge == null || this.bridge.getWebView() == null || !jsHttpBridgeReady) {
                writeHttpResponse(out, 503, "{\"ok\":false,\"error\":\"RupeeTrack UI initializing — retry shortly\"}");
                return;
            }

            int reqId = httpReqCounter.getAndIncrement();
            CompletableFuture<HttpResponse> fut = new CompletableFuture<>();
            pendingHttpRequests.put(reqId, fut);

            JSONObject callArgs = new JSONObject();
            callArgs.put("reqId", reqId);
            callArgs.put("method", method);
            callArgs.put("path", rawPath);
            callArgs.put("headers", headersJson);
            callArgs.put("body", bodyText);
            final String quotedPayload = JSONObject.quote(callArgs.toString());

            runOnUiThread(() -> {
                if (this.bridge != null && this.bridge.getWebView() != null) {
                    this.bridge.getWebView().evaluateJavascript(
                        "if (window.__handleNativeHttpRequest) { window.__handleNativeHttpRequest(JSON.parse(" + quotedPayload + ")); }",
                        null
                    );
                }
            });

            HttpResponse resp = fut.get(10, TimeUnit.SECONDS);
            pendingHttpRequests.remove(reqId);
            writeHttpResponse(out, resp.status, resp.body);
        } catch (Exception e) {
            try {
                writeHttpResponse(client.getOutputStream(), 500, "{\"ok\":false,\"error\":\"Bridge timeout or error\"}");
            } catch (Exception ignored) {}
        } finally {
            try { client.close(); } catch (Exception ignored) {}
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
                        String senderFp = msg.optString("fingerprint", "");
                        String senderIp = pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : "";
                        Set<String> selfIps = new HashSet<>(getLocalIpv4Addresses());
                        if (senderId.isEmpty() || senderId.equals(localDeviceId)) continue;
                        if (!senderFp.isEmpty() && senderFp.equals(localFingerprint)) continue;
                        if (senderIp.isEmpty() || "127.0.0.1".equals(senderIp) || "0.0.0.0".equals(senderIp) || selfIps.contains(senderIp)) continue;
                        if ("discover".equals(msg.optString("type"))) {
                            byte[] reply = buildDiscoveryPacket("announce");
                            sock.send(new DatagramPacket(reply, reply.length, pkt.getAddress(), pkt.getPort()));
                        }
                        try {
                            JSONObject peerNotice = new JSONObject();
                            peerNotice.put("device_id", senderId);
                            peerNotice.put("device_name", msg.optString("device_name", "RupeeTrack Device"));
                            peerNotice.put("platform", msg.optString("platform", "Desktop"));
                            peerNotice.put("fingerprint", senderFp);
                            peerNotice.put("host", senderIp);
                            peerNotice.put("port", msg.optInt("port", DEFAULT_SYNC_PORT));
                            peerNotice.put("can_accept_http", msg.optBoolean("can_accept_http", true));
                            if (this.bridge != null && this.bridge.getWebView() != null) {
                                final String quoted = JSONObject.quote(peerNotice.toString());
                                runOnUiThread(() -> bridge.getWebView().evaluateJavascript(
                                    "if (window.__onUdpPeerSeen) window.__onUdpPeerSeen(JSON.parse(" + quoted + "));",
                                    null
                                ));
                            }
                        } catch (Exception ignored3) {}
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

    private JSONObject probeHttpPeer(String host, int port, Set<String> selfIps) {
        if (host == null || host.isEmpty() || "0.0.0.0".equals(host) || "127.0.0.1".equals(host) ||
            (selfIps != null && selfIps.contains(host))) {
            return null;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + host + ":" + port + "/api/devices/self");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(450);
            conn.setReadTimeout(700);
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
                String fp = dev.optString("fingerprint", "");
                if (id.isEmpty() || id.equals(localDeviceId)) return null;
                if (!fp.isEmpty() && fp.equals(localFingerprint)) return null;
                JSONArray remoteIps = dev.optJSONArray("lan_ips");
                if (remoteIps != null && selfIps != null) {
                    for (int i = 0; i < remoteIps.length(); i++) {
                        if (selfIps.contains(remoteIps.optString(i, ""))) return null;
                    }
                }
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

    private class HttpBridge {
        @JavascriptInterface
        public void setReady(boolean ready) {
            jsHttpBridgeReady = ready;
        }

        @JavascriptInterface
        public void respond(int reqId, int status, String jsonBody) {
            CompletableFuture<HttpResponse> fut = pendingHttpRequests.remove(reqId);
            if (fut != null) {
                fut.complete(new HttpResponse(status, jsonBody));
            }
        }
    }

    private class DiscoveryBridge {
        @JavascriptInterface
        public void setLocalDevice(String deviceId, String deviceName, String fingerprint) {
            if (deviceId != null && !deviceId.trim().isEmpty()) localDeviceId = deviceId.trim();
            if (deviceName != null && !deviceName.trim().isEmpty()) localDeviceName = deviceName.trim();
            if (fingerprint != null && !fingerprint.trim().isEmpty()) localFingerprint = fingerprint.trim();
        }

        @JavascriptInterface
        public int getHttpPort() {
            return httpServerRunning ? activeHttpPort : DEFAULT_SYNC_PORT;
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

                final List<String> localIpsSnapshot = getLocalIpv4Addresses();
                final Set<String> selfSetSnapshot = new HashSet<>(localIpsSnapshot);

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
                                    String fp = msg.optString("fingerprint", "");
                                    int p = msg.optInt("port", DEFAULT_SYNC_PORT);
                                    String rHost = rpkt.getAddress().getHostAddress();
                                    if (id.isEmpty() || id.equals(localDeviceId) || p <= 0) continue;
                                    if (!fp.isEmpty() && fp.equals(localFingerprint)) continue;
                                    if (rHost == null || selfSetSnapshot.contains(rHost) || "127.0.0.1".equals(rHost)) continue;
                                    JSONObject peer = new JSONObject();
                                    peer.put("device_id", id);
                                    peer.put("device_name", msg.optString("device_name", "RupeeTrack Device"));
                                    peer.put("platform", msg.optString("platform", "Desktop"));
                                    peer.put("fingerprint", fp);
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

                    // 2. Parallel native Java TCP/HTTP port 18473 scan across active Wi-Fi subnet(s)
                    ExecutorService pool = Executors.newFixedThreadPool(48);
                    final int scanPort = extraPort > 0 ? extraPort : DEFAULT_SYNC_PORT;

                    if (extraHost != null && !extraHost.trim().isEmpty()) {
                        final String cleanExtra = extraHost.trim();
                        if (!selfSetSnapshot.contains(cleanExtra) && !"127.0.0.1".equals(cleanExtra)) {
                            pool.submit(() -> {
                                JSONObject peer = probeHttpPeer(cleanExtra, scanPort, selfSetSnapshot);
                                if (peer != null && found.putIfAbsent(peer.optString("device_id"), peer) == null) {
                                    emitNearbyPeer(peer);
                                }
                            });
                        }
                    }

                    Set<String> subnets = new HashSet<>();
                    for (String ip : localIpsSnapshot) {
                        int lastDot = ip.lastIndexOf('.');
                        if (lastDot > 0) subnets.add(ip.substring(0, lastDot));
                    }
                    for (String prefix : subnets) {
                        for (int i = 1; i <= 254; i++) {
                            final String candidate = prefix + "." + i;
                            if (selfSetSnapshot.contains(candidate)) continue;
                            pool.submit(() -> {
                                JSONObject peer = probeHttpPeer(candidate, DEFAULT_SYNC_PORT, selfSetSnapshot);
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

    private void launchApkInstaller(final File apkFile) {
        if (apkFile == null || !apkFile.exists()) {
            notifyWeb("error", "Downloaded APK not found");
            return;
        }
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                    pendingUpdateApkFile = apkFile;
                    notifyWeb("downloading", "Allow 'Install unknown apps' in Settings to continue...");
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                    );
                    installPermissionLauncher.launch(permIntent);
                    return;
                }
                notifyWeb("installing", "Opening installer...");
                Uri apkUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception e) {
                notifyWeb("error", e.getMessage() != null ? e.getMessage() : "Could not open Android installer");
            }
        });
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
                    while (redirects < 8) {
                        URL url = new URL(currentUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(false);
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
                            conn = null;
                            if (location == null || !location.startsWith("https://")) {
                                throw new Exception("Invalid update redirect URL");
                            }
                            currentUrl = location;
                            redirects++;
                            continue;
                        }
                        if (code < 200 || code >= 300) {
                            throw new Exception("Download failed (HTTP " + code + ")");
                        }
                        break;
                    }
                    if (conn == null) throw new Exception("Too many redirects while downloading update");

                    File apkFile = new File(getCacheDir(), "RupeeTrack-update.apk");
                    if (apkFile.exists()) apkFile.delete();
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(apkFile)) {
                        byte[] buf = new byte[16384];
                        int len;
                        while ((len = in.read(buf)) != -1) {
                            out.write(buf, 0, len);
                        }
                        out.getFD().sync();
                    }
                    if (apkFile.length() < 100000) {
                        apkFile.delete();
                        throw new Exception("Downloaded update file is incomplete");
                    }

                    launchApkInstaller(apkFile);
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
        startEmbeddedHttpServer();
        startUdpBeaconResponder();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new UpdaterBridge(), "RupeeTrackUpdater");
            this.bridge.getWebView().addJavascriptInterface(new BiometricBridge(), "RupeeTrackBiometric");
            this.bridge.getWebView().addJavascriptInterface(new DiscoveryBridge(), "RupeeTrackDiscovery");
            this.bridge.getWebView().addJavascriptInterface(new HttpBridge(), "RupeeTrackHttp");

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
            dispatchSharedTextIntent(getIntent());
        }
    }

    @Override
    public void onDestroy() {
        httpServerRunning = false;
        udpResponderRunning = false;
        jsHttpBridgeReady = false;
        if (httpServerSocket != null) {
            try { httpServerSocket.close(); } catch (Exception ignored) {}
            httpServerSocket = null;
        }
        if (udpResponderSocket != null) {
            try { udpResponderSocket.close(); } catch (Exception ignored) {}
            udpResponderSocket = null;
        }
        httpWorkers.shutdownNow();
        super.onDestroy();
    }
}
