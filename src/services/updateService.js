'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CURRENT_VERSION = '1.0.0';
const GITHUB_RELEASES_API = 'https://api.github.com/repos/nhiteshbohra/expense_tracker/releases/latest';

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

function pickPlatformAsset(assets = []) {
  const list = Array.isArray(assets) ? assets : [];
  if (process.platform === 'win32') {
    return list.find((a) => /windows.*\.exe$/i.test(a.name)) || list.find((a) => /\.exe$/i.test(a.name));
  }
  if (process.platform === 'linux') {
    if (process.env.APPIMAGE) {
      return list.find((a) => /\.AppImage$/i.test(a.name));
    }
    return list.find((a) => /\.deb$/i.test(a.name)) || list.find((a) => /\.AppImage$/i.test(a.name));
  }
  return list.find((a) => /\.apk$/i.test(a.name));
}

async function checkForUpdate() {
  const resp = await fetch(GITHUB_RELEASES_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RupeeTrack-Updater' }
  });
  if (!resp.ok) {
    throw new Error(`GitHub check failed (${resp.status})`);
  }
  const rel = await resp.json();
  const latestVersion = rel.tag_name || `v${CURRENT_VERSION}`;
  const updateAvailable = isNewerVersion(latestVersion, CURRENT_VERSION);
  const asset = pickPlatformAsset(rel.assets);
  return {
    currentVersion: `v${CURRENT_VERSION}`,
    latestVersion,
    updateAvailable,
    releaseUrl: rel.html_url || 'https://github.com/nhiteshbohra/expense_tracker/releases/latest',
    assetName: asset ? asset.name : null,
    downloadUrl: asset ? asset.browser_download_url : null,
    platform: process.platform
  };
}

async function applyDesktopUpdate({ downloadUrl, assetName }) {
  if (!downloadUrl || !/^https:\/\/github\.com\//i.test(downloadUrl)) {
    throw new Error('Invalid release download URL');
  }
  const resp = await fetch(downloadUrl, {
    headers: { 'User-Agent': 'RupeeTrack-Updater' }
  });
  if (!resp.ok) {
    throw new Error(`Download failed (${resp.status})`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  const safeName = path.basename(assetName || 'RupeeTrack-Update');

  if (process.platform === 'linux' && process.env.APPIMAGE && /\.AppImage$/i.test(safeName)) {
    const target = process.env.APPIMAGE;
    const tmpFile = `${target}.tmp`;
    fs.writeFileSync(tmpFile, buf, { mode: 0o755 });
    fs.renameSync(tmpFile, target);
    spawn(target, [], { detached: true, stdio: 'ignore' }).unref();
    return { status: 'restarting', path: target };
  }

  const dest = path.join(os.tmpdir(), safeName);
  fs.writeFileSync(dest, buf, { mode: 0o755 });

  if (process.platform === 'win32' && /\.exe$/i.test(dest)) {
    spawn(dest, [], { detached: true, stdio: 'ignore' }).unref();
    return { status: 'installer_launched', path: dest };
  }

  return { status: 'downloaded', path: dest };
}

module.exports = {
  CURRENT_VERSION,
  isNewerVersion,
  checkForUpdate,
  applyDesktopUpdate
};
