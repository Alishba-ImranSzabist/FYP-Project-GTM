import { useEffect, useState } from 'react';
import { Download, Maximize2 } from 'lucide-react';
import { Modal } from './PromoCommon';
import { businessPromoService } from '../Services/businessPromoService';

export default function BusinessReelPreview({ item, editing, busy, onRetry, onDownloaded, onError, full, setFull }) {
  const [video, setVideo] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [retryBlocked, setRetryBlocked] = useState(false);

  useEffect(() => {
    let active = true;
    let url;
    setVideo('');
    setError('');
    if (item.imageState === 'ready') {
      businessPromoService.video(item.id).then(blob => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setVideo(url);
      }).catch(e => { if (active) setError(e.message); });
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [item.id, item.imageState, revision]);

  useEffect(() => {
    const remaining = new Date(item.imageRetryAt || 0).getTime() - Date.now();
    setRetryBlocked(remaining > 0);
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRetryBlocked(false), remaining + 100);
    return () => clearTimeout(timer);
  }, [item.imageRetryAt]);

  async function download() {
    if (!video || error || editing || busy || item.imageState !== 'ready') return;
    const anchor = document.createElement('a');
    anchor.href = video;
    anchor.download = 'promotional-reel.mp4';
    anchor.click();
    try { await onDownloaded(item.id); } catch (e) { onError(e.message); }
  }

  const player = className => <video className={className} src={video} controls playsInline preload="metadata"
    onError={() => setError('The video could not be played. Retry the preview.')} aria-label="Generated Reel video"/>;
  return <div className="pc-preview">
    {video && !error ? player('pc-reel-video') : <div className="pc-creative pc-reel">
      <small>REEL</small><h2>{item.headline}</h2><strong>{item.cta}</strong>
    </div>}
    {error && <p role="alert">{error}</p>}
    {item.imageState === 'ready' ? <>
      <small>{video && !error ? '15-second vertical Reel · MP4' : error ? 'Preview unavailable' : 'Loading saved Reel…'}</small>
      {error && <button className="pc-outline" onClick={() => setRevision(value => value + 1)}>Retry Preview</button>}
      <button className="pc-outline" disabled={!video || Boolean(error) || editing} onClick={() => setFull(true)}><Maximize2 size={16}/> View Full Reel</button>
      <button className="pc-primary pc-reel-download" disabled={!video || Boolean(error) || editing || busy} onClick={download}><Download size={16}/> Download Reel (MP4)</button>
    </> : <>
      <small>{item.imageError || (item.imageState === 'generating' || busy ? 'Generating scene images and rendering your Reel…' : 'Your draft is saved. Generate the Reel to finish.')}</small>
      <small>{item.reelScenesReady || 0}/3 scene images saved</small>
      {retryBlocked && <small>Retry available at {new Date(item.imageRetryAt).toLocaleString()}.</small>}
      <button className="pc-outline" disabled={busy || editing || retryBlocked || item.imageState === 'generating'} onClick={onRetry}>Generate / Retry Reel</button>
    </>}
    {full && <Modal title="Full Reel preview" className="pc-business-full-preview pc-full-preview-story" onClose={() => setFull(false)}>
      <div className="pc-full-image-stage">{video && !error ? player('pc-full-image pc-reel-full-video') : <p role="status">{error || 'Loading saved Reel…'}</p>}</div>
      <div className="pc-actions pc-full-preview-actions"><button onClick={() => setFull(false)}>Back to Review</button>
        <button className="pc-primary" disabled={!video || Boolean(error) || editing || busy} onClick={download}><Download size={16}/> Download Reel (MP4)</button></div>
    </Modal>}
  </div>;
}
