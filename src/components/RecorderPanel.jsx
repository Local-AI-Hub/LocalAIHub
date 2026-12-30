import previewCheck from '../../electron/shared/previewCheck.cjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '../lib/formatters';

const MANAGED_STORAGE_COLLAPSED_STORAGE_KEY = 'local-ai-hub.recorder-managed-storage-collapsed.v1';

function getInitialManagedStorageCollapsed() {
  try {
    return window.localStorage.getItem(MANAGED_STORAGE_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const MODES = [
  { id: 'screen', label: 'Screen', needsVideo: true, needsScreen: true },
  { id: 'systemAudio', label: 'System audio only', needsSystemAudio: true },
  { id: 'microphone', label: 'Microphone only', needsMicrophone: true },
  { id: 'webcam', label: 'Webcam only', needsVideo: true, needsWebcam: true },
  { id: 'screenMic', label: 'Screen + microphone', needsVideo: true, needsScreen: true, needsMicrophone: true },
  { id: 'webcamMic', label: 'Webcam + microphone', needsVideo: true, needsMicrophone: true, needsWebcam: true },
];

function formatElapsed(startedAt, now) {
  const started = new Date(startedAt || 0).getTime();
  if (!Number.isFinite(started) || started <= 0) {
    return '00:00';
  }
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatDate(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Unknown time';
}

function statusClass(status) {
  if (status === 'completed') return 'border-signal/30 bg-signal/10 text-emerald-100';
  if (status === 'recording') return 'border-rose-400/40 bg-rose-400/10 text-rose-100';
  return 'border-amber-300/30 bg-amber-300/10 text-amber-100';
}

function buildDefaultRegion(display) {
  const bounds = display?.captureBounds || display?.bounds || { x: 0, y: 0, width: 1280, height: 720 };
  const width = Math.max(64, Math.floor(Math.min(1280, Number(bounds.width) || 1280) / 2) * 2);
  const height = Math.max(64, Math.floor(Math.min(720, Number(bounds.height) || 720) / 2) * 2);
  return {
    x: (Number(bounds.x) || 0) + Math.max(0, Math.floor(((Number(bounds.width) || width) - width) / 2)),
    y: (Number(bounds.y) || 0) + Math.max(0, Math.floor(((Number(bounds.height) || height) - height) / 2)),
    width,
    height,
  };
}

function formatCaptureTarget(recording) {
  const target = recording?.captureTarget;
  if (target?.type === 'region') {
    return `Region ${target.width}x${target.height} at ${target.x}, ${target.y}`;
  }
  if (target?.displayName) return target.displayName;
  return recording?.sources?.screen ? 'Full desktop' : '';
}

function getRegionValidationMessage(region, display) {
  if (!display) return 'Choose an available display.';
  const fields = [region.x, region.y, region.width, region.height];
  if (fields.some(value => String(value).trim() === '')) return 'Enter all four region fields.';
  const [x, y, width, height] = fields.map(Number);
  if (![x, y, width, height].every(Number.isSafeInteger)) return 'Use whole numbers for all region fields.';
  if (width < 64 || height < 64) return 'Width and height must each be at least 64 pixels.';
  if (width % 2 !== 0 || height % 2 !== 0) return 'Width and height must be even numbers for H.264 recording.';
  if (width > 16384 || height > 16384 || width * height > 67108864) return 'Choose a smaller recording region.';
  const bounds = display.captureBounds || display.bounds;
  if (x < bounds.x || y < bounds.y || x + width > bounds.x + bounds.width || y + height > bounds.y + bounds.height) {
    return 'The region must stay inside the selected display.';
  }
  return '';
}

export default function RecorderPanel({ activeRecording, onToast }) {
  const [devices, setDevices] = useState({ microphones: [], webcams: [] });
  const [displays, setDisplays] = useState([]);
  const [recordings, setRecordings] = useState([]);
  const [folders, setFolders] = useState([]);
  const [destination, setDestination] = useState('');
  const [folderView, setFolderView] = useState('*');
  const [folderName, setFolderName] = useState('');
  const [page, setPage] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [prefs]=useState(()=>{
    try{return JSON.parse(sessionStorage.getItem('hub.recorder.preferences'))||{};}catch{return {};}
  });
  const [mode,setMode]=useState(MODES.some(m=>m.id===prefs.mode)?prefs.mode:'screen');
  const [systemAudioEnabled,setSystemAudioEnabled]=useState(prefs.systemAudioEnabled===true);
  const [captureTargetType,setCaptureTargetType]=useState(prefs.captureTargetType==='region'?'region':'desktop');
  const [displayId,setDisplayId]=useState(prefs.displayId||'');
  const [region,setRegion]=useState(prefs.region||{x:0,y:0,width:1280,height:720});
  const [microphoneId,setMicrophoneId]=useState(prefs.microphoneId||'');
  const [webcamId,setWebcamId]=useState(prefs.webcamId||'');
  const [fps,setFps]=useState([10,15,24,30,60].includes(prefs.fps)?prefs.fps:15);
  useEffect(()=>{
    try{
      sessionStorage.setItem('hub.recorder.preferences',JSON.stringify({
        mode,systemAudioEnabled,captureTargetType,displayId,region,microphoneId,webcamId,fps
      }));
    }catch{/* Session storage can be disabled. */}
  },[mode,systemAudioEnabled,captureTargetType,displayId,region,microphoneId,webcamId,fps]);
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [loadingDisplays, setLoadingDisplays] = useState(true);
  const [busy, setBusy] = useState('');
  const [finalizingSlow, setFinalizingSlow] = useState(false);
  const [managedStorageCollapsed, setManagedStorageCollapsed] = useState(getInitialManagedStorageCollapsed);
  const [now, setNow] = useState(Date.now());
  const historyRequest = useRef(0);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const previewVideo = useRef(null);
  const previewStream = useRef(null);
  const previewTasks = useRef(new Set());
  const previewGeneration = useRef(0);
  const [checks,enableChecks]=useState(false),[reading,read]=useState('');
  const calibrate=useRef(false);
  const [previewEnabled, setPreviewEnabled] = useState(false);
  const [previewMessage, setPreviewMessage] = useState('');
  const [recordingPreview, setRecordingPreview] = useState(null);

  useEffect(()=>{
    const v=previewVideo.current;
    read('');calibrate.current=false;
    if(!v||!checks||!previewEnabled||activeRecording||busy)return;
    const canvas=document.createElement('canvas');
    canvas.width=96;canvas.height=72;
    const ctx=canvas.getContext('2d',{willReadFrequently:true}),sample=previewCheck.monitor();
    let last=performance.now(),count=-1;
    const id=setInterval(()=>{
      if(!v.srcObject)return;
      const now=performance.now(),n=v.getVideoPlaybackQuality().totalVideoFrames;
      if(count!==n){count=n;last=now;}
      if(now-last>2000){read('No new video frames. Reconnect the camera.');return;}
      if(v.readyState<2)return;
      ctx.drawImage(v,0,0,96,72);
      const r=sample(ctx.getImageData(0,0,96,72).data,now,n,calibrate.current);
      calibrate.current=false;
      read([r.rate?r.rate.toFixed(1)+' preview fps':'Measuring preview fps',r.framing,...r.notes].join(' · '));
    },400);
    return ()=>clearInterval(id);
  },[checks,previewEnabled,activeRecording?.id,webcamId,mode,busy]);

  function releasePreview() {
    previewGeneration.current += 1;
    previewStream.current?.getTracks().forEach(track => track.stop());
    previewStream.current = null;
    if (previewVideo.current) previewVideo.current.srcObject = null;
  }

  useEffect(() => {
    releasePreview();
    setPreviewMessage('');
    if (!previewEnabled || activeRecording || busy || !['webcam', 'webcamMic'].includes(mode)) return undefined;
    const generation = previewGeneration.current;
    let stream;
    const task = (async () => {
      try {
        // Permission unlocks device labels. Release this temporary stream before
        // opening the exact camera selected in the DirectShow device list.
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (generation !== previewGeneration.current) { stream.getTracks().forEach(track => track.stop()); return; }
        const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'videoinput');
        stream.getTracks().forEach(track => track.stop());
        stream = null;
        const selected = devices.webcams.find(device => device.id === webcamId);
        const normalizeLabel = label => String(label || '').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '').trim().toLowerCase();
        const matching = cameras.filter(device => normalizeLabel(device.label) === normalizeLabel(selected?.name));
        if (!matching.length && cameras.length === 1 && devices.webcams.length === 1) matching.push(cameras[0]);
        if (matching.length !== 1) throw new Error('camera-match');
        if (generation !== previewGeneration.current) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: matching[0].deviceId } }, audio: false });
        if (generation !== previewGeneration.current) { stream.getTracks().forEach(track => track.stop()); return; }
        previewStream.current = stream;
        if (previewVideo.current) { previewVideo.current.srcObject = stream; await previewVideo.current.play(); }
      } catch (error) {
        stream?.getTracks().forEach(track => track.stop());
        if (generation === previewGeneration.current) setPreviewMessage(error.message === 'camera-match'
          ? 'The selected webcam could not be matched for preview. Recording can still use the selected device.'
          : 'The webcam preview could not start. Close other camera apps and check Windows camera permissions.');
      }
    })();
    previewTasks.current.add(task);
    task.finally(() => previewTasks.current.delete(task));
    return () => { releasePreview(); stream?.getTracks().forEach(track => track.stop()); };
  }, [previewEnabled, webcamId, mode, activeRecording?.id, busy]);

  useEffect(() => {
    setRecordingPreview(null);
    return window.localAIHub.onWebcamPreview?.(payload => {
      if (payload?.recordingId === activeRecording?.id) setRecordingPreview(payload.frame);
    });
  }, [activeRecording?.id]);

  const selectedMode = MODES.find((entry) => entry.id === mode) || MODES[0];
  const hasMicrophone = devices.microphones.length > 0;
  const hasWebcam = devices.webcams.length > 0;
  const selectedDisplay = displays.find((display) => display.id === displayId) || null;
  const usesSystemAudio = selectedMode.needsSystemAudio || (mode === 'screen' && systemAudioEnabled);
  const usesElectronBackend = Boolean(usesSystemAudio);
  const regionValidationMessage = captureTargetType === 'region' ? getRegionValidationMessage(region, selectedDisplay) : '';
  const regionReady = !regionValidationMessage;
  const startDisabled = Boolean(activeRecording)
    || Boolean(busy)
    || (selectedMode.needsScreen && captureTargetType === 'region' && (loadingDisplays || !regionReady))
    || (usesSystemAudio && (loadingDisplays || !selectedDisplay))
    || (selectedMode.needsMicrophone && (!hasMicrophone || !microphoneId))
    || (selectedMode.needsWebcam && (!hasWebcam || !webcamId));

  const outputFormat = usesElectronBackend
    ? selectedMode.needsVideo ? 'WebM (MediaRecorder video + Opus)' : 'WebM (Opus audio)'
    : selectedMode.needsVideo ? 'MKV (H.264)' : 'WAV (PCM)';
  const backendLabel = usesElectronBackend ? 'Electron loopback capture' : 'FFmpeg local capture';

  async function loadDevices(forceRefresh = false) {
    setLoadingDevices(true);
    try {
      const result = await window.localAIHub.listRecordingDevices(forceRefresh);
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not refresh recording devices.', 'error');
        return;
      }
      const nextDevices = result.data || { microphones: [], webcams: [] };
      setDevices(nextDevices);
      setMicrophoneId((current) => nextDevices.microphones.some((device) => device.id === current) ? current : nextDevices.microphones[0]?.id || '');
      setWebcamId((current) => nextDevices.webcams.some((device) => device.id === current) ? current : nextDevices.webcams[0]?.id || '');
    } finally {
      setLoadingDevices(false);
    }
  }

  async function loadDisplays() {
    setLoadingDisplays(true);
    try {
      const result = await window.localAIHub.listRecordingDisplays();
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not read the available displays.', 'error');
        return;
      }
      const nextDisplays = result.data?.displays || [];
      const preferred = nextDisplays.find(display=>display.id===displayId) || nextDisplays.find((display) => display.primary) || nextDisplays[0] || null;
      setDisplays(nextDisplays);
      setDisplayId(preferred?.id || '');
      if (preferred) setRegion(existing=>preferred.id===displayId && existing && typeof existing==='object'
        ?existing:buildDefaultRegion(preferred));
    } finally {
      setLoadingDisplays(false);
    }
  }

  function selectDisplay(nextDisplayId) {
    const nextDisplay = displays.find((display) => display.id === nextDisplayId) || null;
    setDisplayId(nextDisplayId);
    if (nextDisplay) setRegion(buildDefaultRegion(nextDisplay));
  }

  async function selectRegion() {
    if (!displayId) {
      onToast('Choose an available display before selecting a region.', 'error');
      return;
    }
    setBusy('select-region');
    try {
      const result = await window.localAIHub.selectRecordingRegion(displayId);
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not open the region selector.', 'error');
        return;
      }
      const selectedRegion = result.data?.region;
      if (result.data?.canceled || !selectedRegion) {
        return;
      }
      setDisplayId(selectedRegion.displayId || displayId);
      setRegion({
        x: selectedRegion.x,
        y: selectedRegion.y,
        width: selectedRegion.width,
        height: selectedRegion.height,
      });
      onToast('Recording region selected. Review the coordinates, then start recording.');
    } finally {
      setBusy('');
    }
  }

  async function loadRecordings() {
    const request = ++historyRequest.current;
    setLoadingHistory(true);
    const result = await window.localAIHub.listRecordings({
      folder: folderView === '*' ? undefined : folderView,
      offset: page * 100, limit: 101,
    }).catch(() => null);
    if (request !== historyRequest.current) return;
    setLoadingHistory(false);
    if (!result?.ok) {
      onToast(result?.message || 'Local AI Hub could not load recent recordings.', 'error');
      return;
    }
    const rows = result.data?.recordings || [];
    if (!rows.length && page > 0) { setPage(current => Math.max(0, current - 1)); return; }
    setHasNextPage(rows.length > 100);
    setRecordings(rows.slice(0, 100));
  }

  useEffect(() => {
    loadDevices(false);
    loadDisplays();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MANAGED_STORAGE_COLLAPSED_STORAGE_KEY, String(managedStorageCollapsed));
    } catch {
      // Keep the section usable for this session when local storage is unavailable.
    }
  }, [managedStorageCollapsed]);

  useEffect(() => {
    if (!managedStorageCollapsed) loadRecordings();
    return () => { historyRequest.current += 1; };
  }, [managedStorageCollapsed, activeRecording?.id, folderView, page]);

  async function loadFolders() {
    const result = await window.localAIHub.listRecordingFolders();
    if (result?.ok) setFolders(result.data || []);
    else onToast(result?.message || 'Could not list recording folders.', 'error');
  }
  useEffect(() => { loadFolders(); }, [activeRecording?.id, managedStorageCollapsed]);

  async function organize(action, after) {
    setBusy('folders');
    try {
      if (await runRecordingAction(action, 'Could not update recording folders.')) after?.();
      await Promise.all([loadFolders(), loadRecordings()]);
    } finally { setBusy(''); }
  }

  useEffect(() => {
    if (!activeRecording) return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeRecording?.id]);

  const modeAvailability = useMemo(() => Object.fromEntries(MODES.map((entry) => [
    entry.id,
    (!entry.needsMicrophone || hasMicrophone)
      && (!entry.needsWebcam || hasWebcam)
      && (!entry.needsSystemAudio || displays.length > 0),
  ])), [hasMicrophone, hasWebcam, displays.length]);

  async function start() {
    releasePreview();
    setBusy('start');
    try {
      await Promise.all([...previewTasks.current]);
      const captureTarget = selectedMode.needsScreen
        ? captureTargetType === 'region'
          ? {
              type: 'region',
              displayId,
              x: Number(region.x),
              y: Number(region.y),
              width: Number(region.width),
              height: Number(region.height),
            }
          : { type: 'desktop', displayId }
        : undefined;
      const result = await window.localAIHub.startRecording({
        mode,
        outputFolder: destination.trim(),
        systemAudio: usesSystemAudio,
        displayId,
        microphoneId: selectedMode.needsMicrophone ? microphoneId : undefined,
        webcamId: selectedMode.needsWebcam ? webcamId : undefined,
        fps: Number(fps),
        captureTarget,
      });
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not start that recording.', 'error');
        return;
      }
      onToast(result.data?.message || 'Recording started.');
    } finally {
      setBusy('');
    }
  }

  async function stop() {
    setBusy('stop');
    setFinalizingSlow(false);
    const slowTimer = window.setTimeout(() => setFinalizingSlow(true), 2500);
    try {
      const result = await window.localAIHub.stopRecording();
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not stop that recording.', 'error');
        return;
      }
      if (result.data?.recording?.status === 'completed') onToast(result.data.message || 'Recording saved.');
    } finally {
      window.clearTimeout(slowTimer);
      setFinalizingSlow(false);
      setBusy('');
    }
  }

  async function cancel() {
    if (!window.confirm('Cancel this recording? An interrupted file may remain so Local AI Hub can report what happened.')) {
      return;
    }
    setBusy('cancel');
    try {
      const result = await window.localAIHub.cancelRecording();
      if (!result?.ok) {
        onToast(result?.message || 'Local AI Hub could not cancel that recording.', 'error');
        return;
      }
      if (result.data?.recording?.status === 'canceled') onToast(result.data.message || 'Recording canceled.');
    } finally {
      setBusy('');
    }
  }

  async function runRecordingAction(action, fallbackMessage) {
    const result = await action();
    if (!result?.ok) {
      onToast(result?.message || fallbackMessage, 'error');
      return false;
    }
    if (result.data?.message) onToast(result.data.message);
    return true;
  }

  async function removeRecording(recording) {
    if (!window.confirm(`Delete ${recording.fileName || 'this recording'}? The current Settings deletion preference controls whether it uses the Recycle Bin.`)) {
      return;
    }
    setBusy(`delete:${recording.id}`);
    try {
      const deleted = await runRecordingAction(() => window.localAIHub.deleteRecording(recording.id), 'Local AI Hub could not delete that recording.');
      if (deleted) await loadRecordings();
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="min-h-0 flex-1 overflow-y-auto pb-4 pr-1">
      <div className="space-y-4">
        <div className="rounded-[28px] border border-white/10 bg-white/5 p-6 shadow-soft">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.24em] text-slate-500">Local capture</p>
              <h1 className="mt-2 text-2xl font-semibold text-white">Recorder</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">Record your desktop, system audio, microphone, or webcam directly to managed local storage. Nothing is uploaded.</p>
            </div>
            <button className="ghost-button" onClick={() => runRecordingAction(() => window.localAIHub.openRecordingsFolder(), 'Local AI Hub could not open the recordings folder.')} type="button">
              Open recordings folder
            </button>
          </div>

          <div className="mt-5 rounded-2xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-sm leading-6 text-amber-100">
            Screen and system-audio recording may capture notifications, passwords, app or browser sounds, meeting audio, private conversations, or confidential work. Close sensitive apps and windows before you start.
          </div>

          {(selectedMode.needsWebcam || activeRecording?.sources?.webcam) ? (
            <div className="mt-5 rounded-2xl border border-white/10 bg-slate-950/40 p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-white">Webcam preview</p>
                {!activeRecording ? <button className="ghost-button" type="button" disabled={Boolean(busy)} onClick={() => setPreviewEnabled(value => !value)}>{previewEnabled ? 'Hide preview' : 'Show preview'}</button> : null}
              </div>
              {activeRecording?.sources?.webcam ? (
                recordingPreview ? <img className="mt-3 max-h-72 w-full rounded-xl object-contain" src={'data:image/jpeg;base64,' + recordingPreview} alt="Live webcam recording preview" />
                  : <p className="mt-3 text-sm text-slate-400">Waiting for the camera...</p>
              ) : previewEnabled ? <video ref={previewVideo} className="mt-3 max-h-72 w-full rounded-xl bg-black object-contain" muted playsInline autoPlay /> : null}
              {previewEnabled&&!activeRecording&&<div><label><input type="checkbox" checked={checks} onChange={e=>enableChecks(e.target.checked)}/> Local preflight</label>
              {checks&&<><button type="button" className="ghost-button" onClick={()=>{calibrate.current=true;}}>Set empty background</button><p role="status">{reading}</p></>}</div>}
              {previewMessage && !activeRecording ? <p className="mt-2 text-sm text-amber-200" role="status">{previewMessage}</p> : null}
              <p className="mt-2 text-xs text-slate-400">Preview stays local. During recording it updates at 5 FPS to reduce overhead; the recording uses your selected frame rate.</p>
            </div>
          ) : null}

          {activeRecording ? (
            <div className="mt-5 rounded-2xl border border-rose-400/40 bg-rose-400/10 p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-100">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
                    Recording in progress
                  </div>
                  <p className="mt-2 text-3xl font-semibold tabular-nums text-white">{formatElapsed(activeRecording.startedAt, now)}</p>
                  <p className="mt-2 break-all text-xs text-rose-100/80">{activeRecording.outputPath || activeRecording.fileName}</p>
                </div>
                <div className="max-w-md">
                  <div className="flex flex-wrap gap-2">
                    <button className="primary-button" disabled={Boolean(busy)} onClick={stop} type="button">{busy === 'stop' ? 'Finalizing recording...' : 'Stop and save'}</button>
                    <button className="ghost-button" disabled={Boolean(busy)} onClick={cancel} type="button">{busy === 'cancel' ? 'Canceling...' : 'Cancel'}</button>
                  </div>
                  {busy === 'stop' && finalizingSlow ? (
                    <p className="mt-3 text-xs leading-5 text-rose-100/80">Finalizing recording; this can take a few seconds while the local capture backend writes the file.</p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              <label className="space-y-2 text-sm text-slate-300">
                <span className="font-medium text-white">Recording mode</span>
                <select className="store-input w-full" onChange={(event) => setMode(event.target.value)} value={mode}>
                  {MODES.map((entry) => <option disabled={!modeAvailability[entry.id]} key={entry.id} value={entry.id}>{entry.label}{modeAvailability[entry.id] ? '' : ' (unavailable)'}</option>)}
                </select>
              </label>

              <label className="space-y-2 text-sm text-slate-300">
                <span className="font-medium text-white">Output format</span>
                <input className="store-input w-full" readOnly value={outputFormat} />
                <span className="text-xs text-slate-400">{backendLabel}</span>
              </label>

              {mode === 'screen' ? (
                <label className="flex items-start gap-3 rounded-2xl border border-cyan-300/20 bg-cyan-300/5 p-4 text-sm text-slate-200 lg:col-span-2">
                  <input checked={systemAudioEnabled} className="mt-1" onChange={(event) => setSystemAudioEnabled(event.target.checked)} type="checkbox" />
                  <span>
                    <span className="block font-medium text-white">Include system audio</span>
                    <span className="mt-1 block text-xs leading-5 text-slate-400">Uses Electron loopback capture and saves WebM/Opus. App sounds, notifications, browser audio, and meeting audio may be recorded.</span>
                  </span>
                </label>
              ) : null}

              {usesSystemAudio ? (
                <div className="rounded-2xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-sm leading-6 text-amber-100 lg:col-span-2">
                  System audio capture is local, but it can include any sound Windows plays during the recording. Chromium requires a display capture grant even for audio-only output; audio-only mode discards the video track before recording.
                </div>
              ) : null}
              {selectedMode.needsScreen ? (
                <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-950/30 p-4 lg:col-span-2">
                  <div className="grid gap-4 lg:grid-cols-2">
                    <label className="space-y-2 text-sm text-slate-300">
                      <span className="font-medium text-white">Capture target</span>
                      <select className="store-input w-full" onChange={(event) => setCaptureTargetType(event.target.value)} value={captureTargetType}>
                        <option value="desktop">{usesSystemAudio ? 'Selected display' : 'Full desktop'}</option>
                        <option value="region">Region</option>
                      </select>
                    </label>
                    {captureTargetType === 'region' || usesSystemAudio ? (
                      <div className="space-y-2 text-sm text-slate-300">
                        <span className="font-medium text-white">Display</span>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <select className="store-input min-w-0 flex-1" disabled={loadingDisplays || !displays.length || Boolean(busy)} onChange={(event) => selectDisplay(event.target.value)} value={displayId}>
                            {displays.length ? displays.map((display) => {
                              const captureBounds = display.captureBounds || display.bounds;
                              return <option key={display.id} value={display.id}>{display.name}{display.primary ? ' (primary)' : ''} - {captureBounds.width}x{captureBounds.height}</option>;
                            }) : <option value="">No display detected</option>}
                          </select>
                          {captureTargetType === 'region' ? <button className="ghost-button whitespace-nowrap" disabled={loadingDisplays || !displayId || Boolean(busy)} onClick={selectRegion} type="button">{busy === 'select-region' ? 'Selecting...' : 'Select region'}</button> : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  {captureTargetType === 'region' ? (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                          ['x', 'X coordinate'],
                          ['y', 'Y coordinate'],
                          ['width', 'Width'],
                          ['height', 'Height'],
                        ].map(([key, label]) => (
                          <label className="space-y-2 text-sm text-slate-300" key={key}>
                            <span className="font-medium text-white">{label}</span>
                            <input className="store-input w-full" min={key === 'width' || key === 'height' ? 64 : undefined} onChange={(event) => setRegion((current) => ({ ...current, [key]: event.target.value }))} step={key === 'width' || key === 'height' ? 2 : 1} type="number" value={region[key]} />
                          </label>
                        ))}
                      </div>
                      <p className="text-xs leading-5 text-slate-400">Coordinates use Windows virtual desktop screen coordinates. A monitor positioned left of or above the primary display may use negative X or Y values.</p>
                      {regionValidationMessage ? <p className="text-xs leading-5 text-amber-200">{regionValidationMessage}</p> : null}
                    </div>
                  ) : (
                    <p className="text-xs leading-5 text-slate-400">{usesSystemAudio ? 'Electron records the selected display with Windows loopback audio.' : 'Full desktop records the complete Windows virtual desktop, including every connected display.'}</p>
                  )}
                </div>
              ) : null}

              {selectedMode.needsSystemAudio ? (
                <div className="space-y-2 rounded-2xl border border-white/10 bg-slate-950/30 p-4 lg:col-span-2">
                  <label className="space-y-2 text-sm text-slate-300">
                    <span className="font-medium text-white">Display permission source</span>
                    <select className="store-input w-full" disabled={loadingDisplays || !displays.length || Boolean(busy)} onChange={(event) => selectDisplay(event.target.value)} value={displayId}>
                      {displays.length ? displays.map((display) => {
                        const captureBounds = display.captureBounds || display.bounds;
                        return <option key={display.id} value={display.id}>{display.name}{display.primary ? ' (primary)' : ''} - {captureBounds.width}x{captureBounds.height}</option>;
                      }) : <option value="">No display detected</option>}
                    </select>
                  </label>
                  <p className="text-xs leading-5 text-slate-400">Electron requests this display to obtain Windows loopback audio, then records only the Opus audio track.</p>
                </div>
              ) : null}
              {selectedMode.needsMicrophone ? (
                <label className="space-y-2 text-sm text-slate-300">
                  <span className="font-medium text-white">Microphone</span>
                  <select className="store-input w-full" disabled={!hasMicrophone} onChange={(event) => setMicrophoneId(event.target.value)} value={microphoneId}>
                    {hasMicrophone ? devices.microphones.map((device) => <option key={device.id} value={device.id}>{device.name}</option>) : <option value="">No microphone detected</option>}
                  </select>
                </label>
              ) : null}

              {selectedMode.needsWebcam ? (
                <label className="space-y-2 text-sm text-slate-300">
                  <span className="font-medium text-white">Webcam</span>
                  <select className="store-input w-full" disabled={!hasWebcam} onChange={(event) => setWebcamId(event.target.value)} value={webcamId}>
                    {hasWebcam ? devices.webcams.map((device) => <option key={device.id} value={device.id}>{device.name}</option>) : <option value="">No webcam detected</option>}
                  </select>
                </label>
              ) : null}

              {selectedMode.needsVideo ? (
                <label className="space-y-2 text-sm text-slate-300">
                  <span className="font-medium text-white">Frame rate</span>
                  <select className="store-input w-full" onChange={(event) => setFps(Number(event.target.value))} value={fps}>
                    <option value={10}>10 FPS</option>
                    <option value={15}>15 FPS (lower impact)</option>
                    <option value={24}>24 FPS</option>
                    <option value={30}>30 FPS</option>
                    <option value={60}>60 FPS</option>
                  </select>
                </label>
              ) : null}

              <label className="space-y-2 text-sm text-slate-300">Recording folder
                <input className="store-input w-full" list="recorder-destinations" placeholder="Unfiled" maxLength={80}
                  value={destination} onChange={event => setDestination(event.target.value)} />
                <datalist id="recorder-destinations">{folders.map(name => <option key={name} value={name}/>)}</datalist>
              </label>
              {selectedMode.needsWebcam ? <p className="text-xs text-slate-400 lg:col-span-2">Webcam frame rates depend on the camera and video format. Unsupported rates are checked before recording starts.</p> : null}
              {['microphone', 'screenMic', 'webcam', 'webcamMic'].includes(mode) ? <p className="text-xs leading-5 text-slate-400 lg:col-span-2">System audio is unavailable for this combination. Microphone and webcam modes remain on the FFmpeg backend; cross-backend audio synchronization is deferred.</p> : null}
              <div className="flex flex-wrap items-end gap-2 lg:col-span-2">
                <button className="primary-button" disabled={startDisabled} onClick={start} type="button">{busy === 'start' ? 'Starting...' : 'Start recording'}</button>
                <button className="ghost-button" disabled={loadingDevices || Boolean(busy)} onClick={() => loadDevices(true)} type="button">{loadingDevices ? 'Scanning devices...' : 'Refresh devices'}</button>
                {!loadingDevices && !hasWebcam ? <span className="text-xs text-slate-400">No webcam detected. Webcam modes are disabled.</span> : null}
                {!loadingDevices && !hasMicrophone ? <span className="text-xs text-slate-400">No microphone detected. Microphone modes are disabled.</span> : null}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-[28px] border border-white/10 bg-white/5 p-6 shadow-soft" data-recorder-managed-storage={managedStorageCollapsed ? 'collapsed' : 'expanded'}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <button
              aria-controls="recorder-managed-storage-content"
              aria-expanded={!managedStorageCollapsed}
              className="group flex min-w-0 flex-1 items-center justify-between gap-4 text-left"
              onClick={() => setManagedStorageCollapsed((current) => !current)}
              type="button"
            >
              <span>
                <span className="block text-xs uppercase tracking-[0.24em] text-slate-500">Managed storage</span>
                <span className="mt-2 block text-xl font-semibold text-white">Recent recordings</span>
              </span>
              <span className="shrink-0 text-sm font-medium text-cyan-200 group-hover:text-cyan-100">{managedStorageCollapsed ? 'Expand' : 'Collapse'}</span>
            </button>
            {!managedStorageCollapsed ? <button className="ghost-button" onClick={loadRecordings} type="button">Refresh</button> : null}
          </div>

          {!managedStorageCollapsed ? (
            <div className="mt-4 space-y-3" id="recorder-managed-storage-content">
              <div className="flex flex-wrap items-end gap-3">
                <label>Show folder<select className="store-input" value={folderView} onChange={event => {setFolderView(event.target.value); setPage(0);}}>
                  <option value="*">All recordings</option><option value="">Unfiled</option>
                  {folders.map(name => <option key={name}>{name}</option>)}
                </select></label>
                <label>New folder<input className="store-input" maxLength={80} value={folderName} onChange={event => setFolderName(event.target.value)}/></label>
                <button className="ghost-button" disabled={Boolean(busy) || !folderName.trim()} onClick={() =>
                  organize(() => window.localAIHub.createRecordingFolder(folderName.trim()), () => setFolderName(''))}>Create folder</button>
                {folderView && folderView !== '*' && <button className="ghost-button" disabled={Boolean(busy)} onClick={() => {
                  if (window.confirm('Delete "' + folderView + '" and every recording in it? This uses your recording deletion preference.'))
                    organize(() => window.localAIHub.deleteRecordingFolder(folderView), () => {
                      if (destination === folderView) setDestination('');
                      setFolderView('*'); setPage(0);
                    });
                }}>Delete folder</button>}
              </div>
              {recordings.length ? recordings.map((recording) => (
                <article className="rounded-2xl border border-white/10 bg-slate-950/35 p-4" key={recording.id}>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="break-all font-medium text-white">{recording.fileName || recording.id}</p>
                        <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold uppercase tracking-wide ${statusClass(recording.status)}`}>{recording.status}</span>
                      </div>
                      <p className="mt-2 text-xs text-slate-400">{formatDate(recording.startedAt)} · {recording.mode} · {recording.backend || 'ffmpeg'} · {recording.audioSources?.includes('systemAudio') ? 'system audio · ' : ''}{formatBytes(recording.sizeBytes || 0)}{formatCaptureTarget(recording) ? ` · ${formatCaptureTarget(recording)}` : ''}</p>
                      {!recording.phone&&recording.status==='completed'&&<p className="mt-2 text-xs text-cyan-200">
                        {recording.durationSeconds?recording.durationSeconds.toFixed(3)+' s encoded':'Encoded duration unknown'}
                        {Number.isFinite(recording.wallDurationSeconds)?' · '+recording.wallDurationSeconds.toFixed(1)+' s elapsed':''}
                        {recording.measuredFps?' · '+recording.measuredFps.toFixed(2)+' fps measured · video ends at '+recording.videoEndSeconds.toFixed(3)+' s':''}
                      </p>}
                      {recording.timing?.warnings?.map(w=><p key={w} className="mt-1 text-xs text-amber-200">{w}</p>)}
                      {recording.phone&&<p className="mt-2 text-xs text-cyan-200">Phone · {recording.phone.lens} · {recording.durationSeconds.toFixed(2)} s {recording.fps? '· '+recording.fps.toFixed(2)+' fps · estimated missing frames '+(recording.timing.estimatedMissing??'unknown'):''} {recording.phone.pc?'· '+recording.phone.pc+' · clock ±'+recording.phone.uncertaintyMs+' ms · verify clap':''}</p>}
                      {recording.errorSummary ? <p className="mt-2 text-sm text-amber-100">{recording.errorSummary}</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <label>Recording folder<select className="store-input" disabled={Boolean(busy) || recording.id === activeRecording?.id}
                        value={recording.outputFolder || ''} onChange={event => {
                          const folder = event.target.value;
                          organize(() => window.localAIHub.moveRecording(recording.id, folder));
                        }}>
                        <option value="">Unfiled</option>{folders.map(name => <option key={name}>{name}</option>)}
                      </select></label>
                      <button className="ghost-button" disabled={!recording.fileExists} onClick={() => runRecordingAction(() => window.localAIHub.openRecording(recording.id), 'Local AI Hub could not open that recording.')} type="button">Open</button>
                      <button className="ghost-button" disabled={!recording.fileExists} onClick={() => runRecordingAction(() => window.localAIHub.revealRecording(recording.id), 'Local AI Hub could not reveal that recording.')} type="button">Reveal</button>
                      <button className="ghost-button" disabled={Boolean(busy) || recording.id === activeRecording?.id} onClick={() => removeRecording(recording)} type="button">{busy === `delete:${recording.id}` ? 'Deleting...' : 'Delete'}</button>
                    </div>
                  </div>
                </article>
              )) : (
                <div className="rounded-2xl border border-dashed border-white/15 px-5 py-8 text-center text-sm text-slate-400">{loadingHistory ? 'Loading recent recordings...' : 'No recordings in this view.'}</div>
              )}
              {(page > 0 || hasNextPage) && <div className="flex gap-2">
                <button className="ghost-button" disabled={!page || loadingHistory} onClick={() => setPage(page - 1)}>Previous</button>
                <button className="ghost-button" disabled={!hasNextPage || loadingHistory} onClick={() => setPage(page + 1)}>Next</button>
              </div>}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
