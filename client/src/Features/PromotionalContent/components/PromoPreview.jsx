import { Maximize2, Download, Play } from 'lucide-react';
import { Modal } from './PromoCommon';
function download(blob, name) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function wrap(ctx, text, x, y, width, lineHeight, maxLines = 5) { let line = '', count = 0; for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
        ctx.fillText(line, x, y);
        y += lineHeight;
        count++;
        line = word;
        if (count >= maxLines)
            return y;
    }
    else
        line = next;
} if (line)
    ctx.fillText(line, x, y); return y + lineHeight; }
export async function downloadCreative(item) { if (item.type === 'Reel') {
    download(new Blob([`${item.hook}\n\n${item.script}\n\n${item.storyboard}`], { type: 'text/plain' }), 'reel-storyboard.txt');
    return;
} const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1350; const c = canvas.getContext('2d'); c.fillStyle = '#064B47'; c.fillRect(0, 0, 1080, 1350); c.fillStyle = '#FDC64F'; c.beginPath(); c.arc(1080, 0, 330, 0, Math.PI * 2); c.fill(); c.fillStyle = '#fff'; c.font = 'bold 44px sans-serif'; c.fillText('GTM', 80, 120); c.font = 'bold 76px sans-serif'; let y = wrap(c, item.headline, 80, 320, 920, 92, 5); c.font = '40px sans-serif'; wrap(c, item.caption, 80, y + 65, 920, 56, 7); c.fillStyle = '#FDC64F'; c.fillRect(80, 1120, 920, 110); c.fillStyle = '#064B47'; c.font = 'bold 42px sans-serif'; c.fillText(item.cta.slice(0, 36), 110, 1190, 850); const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png')); if (!blob)
    throw new Error('Image export failed.'); download(blob, 'promotional-content.png'); }
function Creative({ item }) { return <div className={`pc-creative ${item.type === 'Reel' ? 'pc-reel' : ''}`}><small>{item.type === 'Reel' ? 'REEL STORYBOARD' : item.type === 'Advertisement' ? 'SPONSORED' : 'GTM / PROMOTIONAL POST'}</small><h2>{item.type === 'Reel' ? item.hook : item.headline}</h2><p>{item.type === 'Reel' ? item.storyboard : item.caption}</p><strong>{item.type === 'Reel' ? '15 sec • 9:16' : item.cta}</strong></div>; }
export default function PromoPreview({ item, full, setFull, onError, onDownload }) { return <div className="pc-preview"><Creative item={item}/><small>{item.type === 'Reel' ? 'Storyboard preview — not rendered video' : 'Illustrative creative preview'}</small><button className="pc-outline" onClick={() => setFull(true)}>{item.type === 'Reel' ? <Play size={16}/> : <Maximize2 size={16}/>} {item.type === 'Reel' ? 'View Full Reel' : 'View Full Image'}</button>{full && <Modal title="Full content preview" onClose={() => setFull(false)}><Creative item={item}/><div className="pc-actions"><button onClick={() => setFull(false)}>Back to Review</button><button className="pc-primary" onClick={() => downloadCreative(item).then(() => onDownload?.(item.id)).catch(e => onError(e.message))}><Download size={16}/> {item.type === 'Reel' ? 'Download Storyboard (TXT)' : 'Download Image (PNG)'}</button></div></Modal>}</div>; }
