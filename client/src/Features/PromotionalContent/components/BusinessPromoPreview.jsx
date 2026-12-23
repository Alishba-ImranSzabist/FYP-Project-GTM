import { useEffect, useState } from 'react';
import { Download, Maximize2 } from 'lucide-react';
import { Modal } from './PromoCommon';
import { businessPromoService } from '../Services/businessPromoService';

const sizes = { Advertisement: [1080, 1080], Post: [1080, 1350], Story: [1080, 1920] };

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (ctx.measureText(line ? `${line} ${word}` : word).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

async function renderCreative(background, { type, brandName, headline, cta }) {
  const bitmap = await createImageBitmap(background);
  try {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = sizes[type];
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const imageWidth = bitmap.width * scale, imageHeight = bitmap.height * scale;
    ctx.drawImage(bitmap, (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight);

    const gradient = ctx.createLinearGradient(0, height * 0.35, 0, height);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(0.65, 'rgba(0,0,0,0.76)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.94)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    const margin = 70;
    const maxWidth = width - margin * 2;
    ctx.fillStyle = '#fff';
    let fontSize = 76;
    let lines;
    do {
      ctx.font = `bold ${fontSize}px sans-serif`;
      lines = wrapText(ctx, headline, maxWidth);
      if (lines.length <= 3 && lines.every(line => ctx.measureText(line).width <= maxWidth)) break;
      fontSize -= 4;
    } while (fontSize >= 36);
    const lineHeight = fontSize * 1.2;
    const ctaY = height - 170;
    const headlineY = ctaY - 60 - (lines.length - 1) * lineHeight;
    lines.forEach((line, index) => ctx.fillText(line, margin, headlineY + index * lineHeight, maxWidth));
    if (brandName) {
      ctx.font = 'bold 36px sans-serif';
      ctx.fillText(brandName, margin, headlineY - 76, maxWidth);
    }
    ctx.font = 'bold 42px sans-serif';
    const ctaWidth = Math.min(maxWidth, ctx.measureText(cta).width + 70);
    ctx.fillStyle = '#FDC64F';
    ctx.fillRect(margin, ctaY, ctaWidth, 90);
    ctx.fillStyle = '#064B47';
    ctx.fillText(cta, margin + 30, ctaY + 58, ctaWidth - 60);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Image export failed.');
    return blob;
  } finally {
    bitmap.close();
  }
}

export default function BusinessPromoPreview({ item, editing, busy, onRetry, onDownloaded, onError, full, setFull }) {
  const [background, setBackground] = useState(null);
  const [creative, setCreative] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewRevision, setPreviewRevision] = useState(0);
  const [retryBlocked, setRetryBlocked] = useState(false);
  const { id, type, headline, cta, brandName, imageState } = item;
  useEffect(() => {
    let active = true;
    setBackground(null);
    setPreviewError('');
    if (imageState === 'ready') {
      businessPromoService.image(id).then(blob => {
        if (active) setBackground(blob);
      }).catch(error => {
        if (active) setPreviewError(error.message);
      });
    }
    return () => { active = false; };
  }, [id, imageState, previewRevision]);

  useEffect(() => {
    const remaining = new Date(item.imageRetryAt || 0).getTime() - Date.now();
    setRetryBlocked(remaining > 0);
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRetryBlocked(false), remaining + 100);
    return () => clearTimeout(timer);
  }, [item.imageRetryAt]);

  useEffect(() => {
    let active = true;
    let url;
    setCreative(null);
    if (background) {
      renderCreative(background, { type, headline, cta, brandName }).then(blob => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setCreative(url);
        setPreviewError('');
      }).catch(error => {
        if (active) setPreviewError(error.message);
      });
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [background, type, headline, cta, brandName]);

  async function download() {
    if (!creative) return;
    const anchor = document.createElement('a');
    anchor.href = creative;
    anchor.download = `promotional-${type.toLowerCase()}.png`;
    anchor.click();
    try { await onDownloaded(id); } catch (error) { onError(error.message); }
  }

  const preview = creative && <img src={creative} alt={`${type} creative preview`} style={{ width: '100%', maxWidth: type === 'Story' ? 250 : 360, borderRadius: 12, display: 'block', margin: 'auto' }}/>;
  return <div className="pc-preview">
    {preview || <div className={`pc-creative ${type === 'Story' ? 'pc-reel' : ''}`}>
      <small>{type.toUpperCase()}</small><h2>{headline}</h2><strong>{cta}</strong>
    </div>}
    {previewError && <p role="alert">{previewError}</p>}
    {imageState === 'ready' ? <>
      <small>{creative ? 'Generated image preview' : previewError ? 'Preview unavailable' : 'Loading generated image…'}</small>
      {previewError && <button className="pc-outline" onClick={() => setPreviewRevision(value => value + 1)}>Retry Preview</button>}
      <button className="pc-outline" disabled={!creative} onClick={() => setFull(true)}><Maximize2 size={16}/> View Full Image</button>
    </> : <>
      <small>{item.imageError || (imageState === 'generating' ? 'Image generation is in progress.' : 'Your text draft is saved. Generate the image to finish.')}</small>
      {retryBlocked && <small>Retry available at {new Date(item.imageRetryAt).toLocaleString()}.</small>}
      <button className="pc-outline" disabled={busy || editing || retryBlocked} onClick={onRetry}>Generate / Retry Image</button>
    </>}
    {full && <Modal title="Full content preview" className={`pc-business-full-preview pc-full-preview-${type.toLowerCase()}`} onClose={() => setFull(false)}>
      <div className="pc-full-image-stage">
        {creative ? <img src={creative} alt={`${type} full content preview`} className="pc-full-image"/> :
          <p role="status">{previewError || 'Loading generated image…'}</p>}
      </div>
      <div className="pc-actions pc-full-preview-actions"><button onClick={() => setFull(false)}>Back to Review</button>
        <button className="pc-primary" disabled={!creative || editing} onClick={download}><Download size={16}/> Download Image (PNG)</button></div>
    </Modal>}
  </div>;
}
