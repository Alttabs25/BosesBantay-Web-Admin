/* Placeholders in the shape of what is coming, so nothing jumps when it arrives. */
const Bar = ({ w, h = 12 }) => <i className="kb-bone" style={{ width: w, height: h }} />

export function ListSkeleton() {
  return <div className="kb-library" role="status" aria-label="Loading documents">
    <div className="kb-library-bar"><div className="kb-bar-card is-tabs"><i className="kb-bone" style={{ width: 300, height: 40 }} /></div><div className="kb-bar-card is-search"><i className="kb-bone" style={{ width: '100%', height: 40 }} /></div></div>
    <div className="kb-panel">
      <table className="kb-table"><thead><tr>{['Document', 'Status', 'Checked', 'Date', ''].map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{[60, 45, 70, 52].map(width => <tr key={width} className="kb-doc"><th><Bar w={`${width}%`} h={16} /></th><td><Bar w={76} /></td><td><Bar w="80%" h={8} /></td><td><Bar w={84} /></td><td><Bar w={96} h={44} /></td></tr>)}</tbody></table></div>
  </div>
}

export function SectionSkeleton() {
  return <div className="kb-work">
    <div className="kb-work-head"><Bar w="40%" h={18} /></div>
    <div className="kb-work-main"><Bar w={130} h={10} /><div className="kb-answer"><header><Bar w={90} h={14} /></header><Bar w="90%" /></div>
      <div className="kb-answer"><header><Bar w={90} h={14} /></header>{[0, 1, 2, 3].map(i => <div className="kb-bone-row" key={i}><Bar w={72} /><Bar w={`${60 - i * 8}%`} /></div>)}</div>
      <div className="kb-answer"><header><Bar w={90} h={14} /></header><i className="kb-bone" style={{ height: 96 }} /></div></div>
    <div className="kb-source"><Bar w={104} h={10} /><div className="kb-answer"><header><Bar w={110} h={14} /></header>{[96, 88, 93, 70, 91, 84, 60].map(width => <Bar key={width} w={`${width}%`} />)}</div></div>
  </div>
}

export function ReviewSkeleton() {
  return <div className="kb-review-body" role="status" aria-label="Loading sections">
    <div className="kb-outline"><div className="kb-outline-head"><Bar w="60%" h={8} /></div>{[82, 64, 90, 74, 58, 86, 70].map(width => <div className="kb-bone-row" key={width}><i className="kb-bone is-dot" /><Bar w={`${width}%`} /></div>)}</div>
    <div className="kb-stage"><SectionSkeleton /></div>
  </div>
}

export function WorkspaceSkeleton() {
  return <div className="kb-review">
    <div className="kb-review-head"><div className="kb-review-card is-title"><i className="kb-bone" style={{ width: 40, height: 40 }} /><div className="kb-review-title"><Bar w={260} h={18} /><Bar w={180} /></div></div></div>
    <ReviewSkeleton />
  </div>
}

export const LineSkeletons = ({ label, widths = ['80%', '64%', '72%'] }) => <div className="kb-bones" role="status" aria-label={label}>{widths.map(width => <Bar key={width} w={width} h={14} />)}</div>
