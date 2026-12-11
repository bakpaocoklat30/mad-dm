const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');

let mainWindow;
let serverProcess = null;
let isQuitting = false;
const SERVER_PORT = 17890;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

// Prevent duplicate instances racing on the same port/state
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function isServerRunning() {
  return new Promise((resolve) => {
    const req = http.get(`${SERVER_URL}/api/health`, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function getBinaryName() {
  if (process.platform === 'win32') {
    return 'mad-dm-server-windows-amd64.exe';
  } else if (process.platform === 'linux') {
    return 'mad-dm-server-linux-amd64';
  } else if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'mad-dm-server-mac-arm64' : 'mad-dm-server-mac-intel';
  }
  return 'mad-dm-server';
}

function getBinaryPath() {
  const binaryName = getBinaryName();

  // 1. Packaged extraResources path
  if (process.resourcesPath) {
    const packagedPath = path.join(process.resourcesPath, 'bin', binaryName);
    if (fs.existsSync(packagedPath)) return packagedPath;
  }

  // 2. Dev relative path
  const devPath = path.join(__dirname, '..', 'bin', binaryName);
  if (fs.existsSync(devPath)) return devPath;

  return binaryName;
}

async function startEngine() {
  if (await isServerRunning()) {
    console.log('[MAD-DM] Engine daemon already active on', SERVER_URL);
    return;
  }

  const binaryPath = getBinaryPath();
  console.log('[MAD-DM] Launching engine binary:', binaryPath);

  // Ensure executable permission
  try {
    fs.chmodSync(binaryPath, 0o755);
  } catch (e) {}

  const stateDir = path.join(os.homedir(), '.mad-dm');
  const downloadsDir = path.join(os.homedir(), 'Downloads');
  fs.mkdirSync(stateDir, { recursive: true });

  const logFile = fs.openSync(path.join(stateDir, 'engine.log'), 'a');

  try {
    let serverExited = false;
    serverProcess = spawn(binaryPath, [
      '-port', String(SERVER_PORT),
      '-dir', downloadsDir,
      '-state', stateDir
    ], {
      cwd: os.homedir(),
      stdio: ['ignore', logFile, logFile],
      detached: process.platform !== 'win32'
    });

    serverProcess.on('error', (err) => {
      console.error('[MAD-DM] Engine spawn error:', err);
      serverExited = true;
    });

    serverProcess.on('exit', (code, signal) => {
      serverExited = true;
      console.log(`[MAD-DM] Engine exited (code=${code}, signal=${signal})`);
      serverProcess = null;
    });

    // Wait up to 10 seconds for server to respond
    for (let i = 0; i < 100; i++) {
      if (serverExited) break;
      await new Promise(r => setTimeout(r, 100));
      if (await isServerRunning()) {
        console.log('[MAD-DM] Engine ready and listening!');
        break;
      }
    }
  } catch (err) {
    console.error('[MAD-DM] Failed to launch server process:', err);
  }
}

function registerWindowsExtension() {
  if (process.platform !== 'win32') return;

  let extDir = '';
  if (process.resourcesPath) {
    const candidate = path.join(process.resourcesPath, 'extension');
    if (fs.existsSync(candidate)) extDir = candidate;
  }
  if (!extDir) {
    const devPath = path.join(__dirname, '..', 'extension');
    if (fs.existsSync(devPath)) extDir = devPath;
  }

  if (!extDir) return;

  const extId = 'iadpkcpkmlgajpdffbfodnkighihdflf';
  console.log('[MAD-DM] Auto-registering browser extension for Windows at:', extDir);

  const targets = [
    `Software\\Google\\Chrome\\Extensions\\${extId}`,
    `Software\\Microsoft\\Edge\\Extensions\\${extId}`,
    `Software\\BraveSoftware\\Brave-Browser\\Extensions\\${extId}`
  ];

  targets.forEach((key) => {
    try {
      spawn('reg', ['add', `HKCU\\${key}`, '/v', 'path', '/t', 'REG_SZ', '/d', extDir, '/f'], { stdio: 'ignore' });
      spawn('reg', ['add', `HKCU\\${key}`, '/v', 'version', '/t', 'REG_SZ', '/d', '1.0.0', '/f'], { stdio: 'ignore' });
    } catch (e) {}
  });

  try {
    spawn('reg', ['add', 'HKCU\\Software\\Policies\\Google\\Chrome\\ExtensionInstallForcelist', '/v', '991', '/t', 'REG_SZ', '/d', `${extId};${extDir}`, '/f'], { stdio: 'ignore' });
    spawn('reg', ['add', 'HKCU\\Software\\Policies\\Microsoft\\Edge\\ExtensionInstallForcelist', '/v', '991', '/t', 'REG_SZ', '/d', `${extId};${extDir}`, '/f'], { stdio: 'ignore' });
  } catch (e) {}
}

function setupApplicationMenu() {
  if (process.platform !== 'darwin') return;

  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { role: 'close' }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  setupApplicationMenu();
  // Ensure engine daemon is up and running first
  await startEngine();
  registerWindowsExtension();

  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 840,
    minHeight: 540,
    title: 'MAD-DM',
    backgroundColor: '#111318',
    ...(isMac ? {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 16 },
    } : {}),
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // Load local HTML instantly (0ms load time)
  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // External links open in browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Shortcut to toggle DevTools (Cmd+Option+I or Ctrl+Shift+I)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if ((input.key === 'I' || input.key === 'i') && (input.control || input.meta) && input.alt) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
    if (input.key === 'F12') {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function stopEngine(force = false) {
  if (serverProcess) {
    const proc = serverProcess;
    try {
      if (process.platform === 'win32') {
        const { execSync } = require('child_process');
        try { execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' }); } catch (e) {}
        try { execSync(`taskkill /F /IM mad-dm-server-windows-amd64.exe /T`, { stdio: 'ignore' }); } catch (e) {}
        try { execSync(`taskkill /F /IM yt-dlp.exe /T`, { stdio: 'ignore' }); } catch (e) {}
        try { execSync(`taskkill /F /IM ffmpeg.exe /T`, { stdio: 'ignore' }); } catch (e) {}
        serverProcess = null;
      } else {
        const sig = force ? 'SIGKILL' : 'SIGTERM';
        try {
          // Kill entire process group (Go server + child yt-dlp/ffmpeg)
          process.kill(-proc.pid, sig);
        } catch (e) {
          try { proc.kill(sig); } catch (err) {}
        }
        if (force) serverProcess = null;
      }
    } catch (e) {}
  }
}

app.whenReady().then(() => {
  if (gotTheLock) createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (isQuitting) return;
  if (serverProcess && process.platform !== 'win32') {
    event.preventDefault();
    isQuitting = true;
    stopEngine(false); // Send SIGTERM so Go server pauses active downloads cleanly
    setTimeout(() => {
      stopEngine(true); // Force SIGKILL if still running
      app.quit();
    }, 600);
    return;
  }
  isQuitting = true;
  stopEngine(true);
});

app.on('will-quit', () => {
  stopEngine(true);
});

process.on('exit', () => {
  stopEngine(true);
});

app.on('activate', () => {
  if (gotTheLock && BrowserWindow.getAllWindows().length === 0) createWindow();
});
