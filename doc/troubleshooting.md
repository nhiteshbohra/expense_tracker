# Troubleshooting Guide

## 1. Paired Devices Do Not Auto-Discover on Wi-Fi
- **Router AP / Client Isolation**: Guest Wi-Fi and some public routers block device-to-device traffic. Switch both devices to a private home Wi-Fi or personal mobile hotspot.
- **Firewall Rules**: Ensure TCP port `3000` (or configured `PORT`) and UDP multicast port `41234` (`224.0.0.251`) are allowed on your local private network profile.
- **Manual Peer Trigger**: In **Devices & Sync**, click **Sync Now** next to a paired device once its IP/port is reachable.

## 2. Offline Entries on Phone Not Showing on PC Yet
- Check the top-right sync pill: if it shows **`Offline (N queued)`**, the phone has saved your entries safely in its local outbox queue.
- As soon as the phone reconnects to the network, it automatically flushes queued entries in order and pushes an SSE update to your PC.

## 3. Android Background Execution Limits
- If Android force-stops the app or restricts background sockets, background sync is paused by the OS. All local entries remain safe in SQLite/`localStorage`, and synchronization resumes automatically when you reopen the app.

## 4. Sync Conflicts (`Conflict Requires Attention`)
- Open **Devices & Sync** → **Sync Conflicts** to inspect side-by-side `Local` vs `Remote` values and click **Keep Local** or **Keep Remote**.
