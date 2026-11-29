'use strict';

const dns = require('dns');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const pkg = require('../../package.json');

if (typeof dns.setDefaultResultOrder === 'function') {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch (_) {}
}

const CURRENT_VERSION = pkg.version || '1.0.0';
const REPO_SLUG = 'nhiteshbohra/expense_tracker';
const GITHUB_RELEASES_API = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;
const ALLOWED_DOWNLOAD_RE = /^https:\/\/github\.com\/nhiteshbohra\/expense[_-]tracker\/releases\/download\//i;

/**
 * IPv4-first HTTPS GET with redirect support (avoids undici IPv6 connect timeouts on dual-stack networks).
 * Returns a fetch-compatible { ok, status, json(), arrayBuffer() } response.
 */
function httpsGetIpv4First(targetUrl, headers = {}, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const req = https.get(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        headers,
        family: 4,
        timeout: 20000
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            return reject(new Error('Too many redirects'));
          }
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          return resolve(httpsGetIpv4First(nextUrl, headers, redirectsLeft - 1));
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json: async () => JSON.parse(buf.toString('utf8')),
            arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
          });
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS request timed out (${parsed.hostname})`));
    });
    req.on('error', reject);
  });
}

function defaultFetch(url, options = {}) {
  return httpsGetIpv4First(url, options.headers || {});
}

function parseSemver(tag) {
  return String(tag || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .slice(0, 3)
    .map((n) => parseInt(n, 10) || 0);
}

function isNewerVersion(latestTag, currentTag = CURRENT_VERSION) {
  const a = parseSemver(latestTag);
  const b = parseSemver(currentTag);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

function pickPlatformAsset(assets = [], { platform = process.platform, env = process.env } = {}) {
  const list = Array.isArray(assets) ? assets : [];
  if (platform === 'win32') {
    return list.find((a) => /windows.*\.exe$/i.test(a.name)) || list.find((a) => /\.exe$/i.test(a.name)) || null;
  }
  if (platform === 'linux') {
    if (env && env.APPIMAGE) {
      return list.find((a) => /\.AppImage$/i.test(a.name)) || null;
    }
    return list.find((a) => /\.deb$/i.test(a.name)) || list.find((a) => /\.AppImage$/i.test(a.name)) || null;
  }
  return list.find((a) => /\.apk$/i.test(a.name)) || null;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, `''`)}'`;
}

function scheduleAppExit({ env = process.env, killImpl = process.kill, exitImpl = process.exit, delayMs = 450 } = {}) {
  const timer = setTimeout(() => {
    const parentPid = parseInt(env.RUPEETRACK_PARENT_PID || '', 10);
    if (Number.isInteger(parentPid) && parentPid > 1 && parentPid !== process.pid) {
      try {
        killImpl(parentPid, 'SIGTERM');
      } catch (_) {}
    }
    exitImpl(0);
  }, delayMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

async function checkForUpdate({ fetchImpl = defaultFetch, platform = process.platform, env = process.env } = {}) {
  const resp = await fetchImpl(GITHUB_RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RupeeTrack-Updater' }
  });
  if (!resp.ok) {
    throw new Error(`GitHub check failed (${resp.status})`);
  }
  const rel = await resp.json();
  const latestVersion = rel.tag_name || `v${CURRENT_VERSION}`;
  const updateAvailable = isNewerVersion(latestVersion, CURRENT_VERSION);
  const asset = pickPlatformAsset(rel.assets, { platform, env });
  return {
    currentVersion: `v${CURRENT_VERSION}`,
    latestVersion,
    updateAvailable,
    releaseName: rel.name || latestVersion,
    releaseNotes: String(rel.body || '').slice(0, 600),
    publishedAt: rel.published_at || null,
    releaseUrl: rel.html_url || `https://github.com/${REPO_SLUG}/releases/latest`,
    assetName: asset ? asset.name : null,
    assetSize: asset ? asset.size : null,
    downloadUrl: asset ? asset.browser_download_url : null,
    platform
  };
}

async function applyDesktopUpdate(
  { downloadUrl, assetName },
  {
    fetchImpl = defaultFetch,
    spawnImpl = spawn,
    fsImpl = fs,
    platform = process.platform,
    env = process.env,
    tmpDir = os.tmpdir(),
    scheduleExit = scheduleAppExit
  } = {}
) {
  if (!downloadUrl || !ALLOWED_DOWNLOAD_RE.test(downloadUrl)) {
    throw new Error('Invalid release download URL');
  }
  const resp = await fetchImpl(downloadUrl, {
    headers: { 'User-Agent': 'RupeeTrack-Updater' }
  });
  if (!resp.ok) {
    throw new Error(`Download failed (${resp.status})`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  const safeName = path.basename(assetName || 'RupeeTrack-Update');

  // 1. Linux AppImage: atomically replace in-place, close current app, and relaunch
  if (platform === 'linux' && env.APPIMAGE && /\.AppImage$/i.test(safeName)) {
    const target = env.APPIMAGE;
    const tmpFile = `${target}.tmp`;
    fsImpl.writeFileSync(tmpFile, buf, { mode: 0o755 });
    fsImpl.renameSync(tmpFile, target);

    const relaunchScript = `sleep 1; exec ${shellQuote(target)} >/dev/null 2>&1`;
    const child = spawnImpl('sh', ['-c', relaunchScript], { detached: true, stdio: 'ignore', env });
    if (child && typeof child.unref === 'function') child.unref();

    scheduleExit({ env });
    return { status: 'installing_and_restarting', platform: 'linux', format: 'appimage', path: target };
  }

  // 2. Linux .deb: install via pkexec apt-get/dpkg, clean up temp file, and relaunch /usr/bin/rupeetrack
  if (platform === 'linux' && /\.deb$/i.test(safeName)) {
    const dest = path.join(tmpDir, `rupeetrack-update-${Date.now()}-${safeName}`);
    fsImpl.writeFileSync(dest, buf, { mode: 0o644 });

    const appExec = env.RUPEETRACK_EXEC_PATH || '/usr/bin/rupeetrack';
    const installScript = [
      'sleep 1',
      `if command -v apt-get >/dev/null 2>&1; then pkexec apt-get install -y --allow-downgrades ${shellQuote(dest)}; else pkexec dpkg -i ${shellQuote(dest)}; fi`,
      `rm -f ${shellQuote(dest)}`,
      `nohup ${shellQuote(appExec)} >/dev/null 2>&1 &`
    ].join('; ');

    const child = spawnImpl('sh', ['-c', installScript], { detached: true, stdio: 'ignore', env });
    if (child && typeof child.unref === 'function') child.unref();

    scheduleExit({ env });
    return { status: 'installing_and_restarting', platform: 'linux', format: 'deb', path: dest };
  }

  // 3. Windows .exe (NSIS): silent install (/S) after closing current app, then relaunch
  if (platform === 'win32' && /\.exe$/i.test(safeName)) {
    const dest = path.join(tmpDir, `rupeetrack-update-${Date.now()}-${safeName}`);
    fsImpl.writeFileSync(dest, buf);

    const defaultExe = path.join(env.LOCALAPPDATA || '', 'RupeeTrack', 'RupeeTrack.exe');
    const relaunchExe = env.RUPEETRACK_EXEC_PATH || defaultExe;
    const psScript = [
      'Start-Sleep -Seconds 2',
      `$p = Start-Process -FilePath ${psQuote(dest)} -ArgumentList '/S' -Wait -PassThru`,
      `Remove-Item -Force -ErrorAction SilentlyContinue ${psQuote(dest)}`,
      `if (Test-Path ${psQuote(relaunchExe)}) { Start-Process -FilePath ${psQuote(relaunchExe)} }`
    ].join('; ');

    const child = spawnImpl(
      'powershell',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript],
      { detached: true, stdio: 'ignore', windowsHide: true, env }
    );
    if (child && typeof child.unref === 'function') child.unref();

    scheduleExit({ env });
    return { status: 'installing_and_restarting', platform: 'win32', format: 'exe', path: dest };
  }

  const dest = path.join(tmpDir, safeName);
  fsImpl.writeFileSync(dest, buf, { mode: 0o755 });
  return { status: 'downloaded', platform, path: dest };
}

module.exports = {
  CURRENT_VERSION,
  GITHUB_RELEASES_API,
  httpsGetIpv4First,
  isNewerVersion,
  pickPlatformAsset,
  checkForUpdate,
  applyDesktopUpdate
};
