'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  CURRENT_VERSION,
  isNewerVersion,
  pickPlatformAsset,
  checkForUpdate,
  applyDesktopUpdate
} = require('../../src/services/updateService');

const SAMPLE_ASSETS = [
  { name: 'RupeeTrack-Linux-x64.AppImage', browser_download_url: 'https://github.com/nhiteshbohra/expense_tracker/releases/download/v1.1.0/RupeeTrack-Linux-x64.AppImage' },
  { name: 'RupeeTrack-Linux-x64.deb', browser_download_url: 'https://github.com/nhiteshbohra/expense_tracker/releases/download/v1.1.0/RupeeTrack-Linux-x64.deb' },
  { name: 'RupeeTrack-Windows-x64.exe', browser_download_url: 'https://github.com/nhiteshbohra/expense_tracker/releases/download/v1.1.0/RupeeTrack-Windows-x64.exe' },
  { name: 'RupeeTrack.apk', browser_download_url: 'https://github.com/nhiteshbohra/expense_tracker/releases/download/v1.1.0/RupeeTrack.apk' }
];

test('updateService semver comparison & asset selection', () => {
  assert.equal(isNewerVersion('v1.0.1', '1.0.0'), true);
  assert.equal(isNewerVersion('v1.1.0', '1.0.9'), true);
  assert.equal(isNewerVersion('v2.0.0', '1.9.9'), true);
  assert.equal(isNewerVersion('v1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('v0.9.9', '1.0.0'), false);

  assert.equal(pickPlatformAsset(SAMPLE_ASSETS, { platform: 'win32' }).name, 'RupeeTrack-Windows-x64.exe');
  assert.equal(pickPlatformAsset(SAMPLE_ASSETS, { platform: 'linux', env: {} }).name, 'RupeeTrack-Linux-x64.deb');
  assert.equal(
    pickPlatformAsset(SAMPLE_ASSETS, { platform: 'linux', env: { APPIMAGE: '/tmp/RupeeTrack.AppImage' } }).name,
    'RupeeTrack-Linux-x64.AppImage'
  );
  assert.equal(pickPlatformAsset(SAMPLE_ASSETS, { platform: 'android' }).name, 'RupeeTrack.apk');
});

test('checkForUpdate parses GitHub release response accurately', async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      tag_name: 'v9.9.9',
      html_url: 'https://github.com/nhiteshbohra/expense_tracker/releases/tag/v9.9.9',
      assets: SAMPLE_ASSETS
    })
  });

  const info = await checkForUpdate({ fetchImpl: mockFetch, platform: 'linux', env: {} });
  assert.equal(info.currentVersion, `v${CURRENT_VERSION}`);
  assert.equal(info.latestVersion, 'v9.9.9');
  assert.equal(info.updateAvailable, true);
  assert.equal(info.assetName, 'RupeeTrack-Linux-x64.deb');
  assert.match(info.downloadUrl, /RupeeTrack-Linux-x64\.deb$/);
});

test('applyDesktopUpdate rejects disallowed download URLs', async () => {
  await assert.rejects(
    () => applyDesktopUpdate({ downloadUrl: 'https://evil.example.com/RupeeTrack.deb', assetName: 'RupeeTrack.deb' }),
    /Invalid release download URL/
  );
  await assert.rejects(
    () => applyDesktopUpdate({ downloadUrl: 'https://github.com/otheruser/repo/releases/download/v1.0.0/a.exe', assetName: 'a.exe' }),
    /Invalid release download URL/
  );
});

test('applyDesktopUpdate handles Linux .deb, Linux .AppImage, and Windows .exe auto-install', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupeetrack-upd-'));
  const mockFetch = async () => ({
    ok: true,
    arrayBuffer: async () => Uint8Array.from([1, 2, 3, 4]).buffer
  });

  try {
    // 1. Linux .deb
    const debCalls = [];
    let debExitScheduled = false;
    const debRes = await applyDesktopUpdate(
      {
        downloadUrl: SAMPLE_ASSETS[1].browser_download_url,
        assetName: SAMPLE_ASSETS[1].name
      },
      {
        fetchImpl: mockFetch,
        spawnImpl: (cmd, args) => {
          debCalls.push({ cmd, args });
          return { unref() {} };
        },
        platform: 'linux',
        env: { RUPEETRACK_EXEC_PATH: '/usr/bin/rupeetrack', RUPEETRACK_PARENT_PID: '99999' },
        tmpDir,
        scheduleExit: () => { debExitScheduled = true; }
      }
    );
    assert.equal(debRes.status, 'installing_and_restarting');
    assert.equal(debRes.format, 'deb');
    assert.equal(debExitScheduled, true);
    assert.equal(fs.existsSync(debRes.path), true);
    assert.equal(debCalls.length, 1);
    assert.equal(debCalls[0].cmd, 'sh');
    assert.match(debCalls[0].args[1], /pkexec apt-get install -y/);
    assert.match(debCalls[0].args[1], /\/usr\/bin\/rupeetrack/);

    // 2. Linux .AppImage
    const fakeAppImage = path.join(tmpDir, 'RupeeTrack.AppImage');
    fs.writeFileSync(fakeAppImage, 'old-binary');
    const aiCalls = [];
    let aiExitScheduled = false;
    const aiRes = await applyDesktopUpdate(
      {
        downloadUrl: SAMPLE_ASSETS[0].browser_download_url,
        assetName: SAMPLE_ASSETS[0].name
      },
      {
        fetchImpl: mockFetch,
        spawnImpl: (cmd, args) => {
          aiCalls.push({ cmd, args });
          return { unref() {} };
        },
        platform: 'linux',
        env: { APPIMAGE: fakeAppImage },
        tmpDir,
        scheduleExit: () => { aiExitScheduled = true; }
      }
    );
    assert.equal(aiRes.status, 'installing_and_restarting');
    assert.equal(aiRes.format, 'appimage');
    assert.equal(aiExitScheduled, true);
    assert.deepEqual(fs.readFileSync(fakeAppImage), Buffer.from([1, 2, 3, 4]));
    assert.equal(aiCalls.length, 1);
    assert.match(aiCalls[0].args[1], /exec /);

    // 3. Windows .exe
    const winCalls = [];
    let winExitScheduled = false;
    const winRes = await applyDesktopUpdate(
      {
        downloadUrl: SAMPLE_ASSETS[2].browser_download_url,
        assetName: SAMPLE_ASSETS[2].name
      },
      {
        fetchImpl: mockFetch,
        spawnImpl: (cmd, args) => {
          winCalls.push({ cmd, args });
          return { unref() {} };
        },
        platform: 'win32',
        env: { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local', RUPEETRACK_EXEC_PATH: 'C:\\Program Files\\RupeeTrack\\RupeeTrack.exe' },
        tmpDir,
        scheduleExit: () => { winExitScheduled = true; }
      }
    );
    assert.equal(winRes.status, 'installing_and_restarting');
    assert.equal(winRes.format, 'exe');
    assert.equal(winExitScheduled, true);
    assert.equal(fs.existsSync(winRes.path), true);
    assert.equal(winCalls.length, 1);
    assert.equal(winCalls[0].cmd, 'powershell');
    assert.match(winCalls[0].args[4], /ArgumentList '\/S' -Wait/);
    assert.match(winCalls[0].args[4], /RupeeTrack\.exe/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
