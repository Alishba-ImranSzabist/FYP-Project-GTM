export function ActivityChart({ title, values, labels }) {
  const max = Math.max(1,...values.flat());
  return <section className="gtmd-card"><h2>{title}</h2><p>Last 12 weeks</p><div className="gtmd-bars" role="img" aria-label={labels.map((label,i)=>`${label}: ${values[i].join(', ')}`).join('; ')}>{values[0].map((v,i)=><div className="gtmd-week" key={i}><div className="gtmd-pair">{[v,values[1][i]].map((n,j)=><div key={j} title={`Week ${i+1}: ${labels[j]} ${n}`} style={{height:`${n/max*100}%`}}/>)}</div><small>W{i+1}</small></div>)}</div><Legend labels={labels}/></section>;
}
function Legend({labels}) {return <div className="gtmd-legend">{labels.map((label,i)=><span key={label}><i className={`gtmd-dot gtmd-dot-${i}`}/>{label}</span>)}</div>}
export function DistributionChart({title,values,labels}) {
  const total=values[0]+values[1], percent=total?Math.round(values[0]/total*100):0;
  return <section className="gtmd-card"><h2>{title}</h2><div className="gtmd-distribution"><div className="gtmd-donut" role="img" aria-label={total?`${labels[0]} ${percent}%, ${labels[1]} ${100-percent}%`:'No data'} style={{background:total?`conic-gradient(var(--color-primary) ${percent}%, var(--color-accent) 0)`:'var(--color-border)'}}><span>{total.toLocaleString()}</span></div><div>{labels.map((label,i)=><p key={label}><i className={`gtmd-dot gtmd-dot-${i}`}/>{label} <strong>{total?(i?100-percent:percent)+'%':'—'}</strong></p>)}</div></div></section>;
}
