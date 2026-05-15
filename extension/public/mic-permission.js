const statusEl = document.getElementById('status');

function setStatus(message, tone) {
  statusEl.classList.remove('ok', 'warn', 'err');
  if (tone) statusEl.classList.add(tone);
  statusEl.textContent = message;
}

async function readPermissionState() {
  if (!navigator.permissions || !navigator.permissions.query) {
    return 'Permissions API unavailable in this context.';
  }

  try {
    const result = await navigator.permissions.query({ name: 'microphone' });
    return `Permission state: ${result.state}`;
  } catch {
    return 'Could not query permission state. This is normal on some Chrome builds.';
  }
}

async function requestMicrophone() {
  setStatus('Requesting microphone access...', 'warn');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    const permissionState = await readPermissionState();
    setStatus(`Microphone permission granted.\n${permissionState}`, 'ok');
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    setStatus(`Microphone permission failed: ${message}`, 'err');
  }
}

async function checkPermission() {
  const permissionState = await readPermissionState();
  if (permissionState.includes('granted')) {
    setStatus(permissionState, 'ok');
    return;
  }
  if (permissionState.includes('denied')) {
    setStatus(`${permissionState}\nEnable microphone for this extension in browser site permissions.`, 'err');
    return;
  }
  setStatus(permissionState, 'warn');
}

document.getElementById('request-btn').addEventListener('click', () => {
  void requestMicrophone();
});

document.getElementById('check-btn').addEventListener('click', () => {
  void checkPermission();
});

void checkPermission();
