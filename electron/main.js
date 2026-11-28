'use strict';

const path = require('path');
const { app, BrowserWindow, shell } = require('electron');
const { startServer } = require('../server');

let mainWindow = null;
let serverHandle = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const port = Number(process.env.PORT) || 18473;
    const dbPath = process.env.DB_PATH || path.join(app.getPath('userData'), 'expenses.db');
    serverHandle = startServer({ port, host: '0.0.0.0', dbPath });

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 390,
      minHeight: 640,
      title: 'RupeeTrack',
      icon: path.join(__dirname, '../public/assets/icons/icon-512.png'),
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const loadApp = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.loadURL(`http://127.0.0.1:${port}`);
    };

    if (serverHandle.server.listening) {
      loadApp();
    } else {
      serverHandle.server.once('listening', loadApp);
    }

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (serverHandle) {
      try { serverHandle.server.close(); } catch {}
      try { serverHandle.close(); } catch {}
    }
  });
}
