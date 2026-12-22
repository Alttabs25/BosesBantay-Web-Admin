/* Placeholders in the shape of what is coming, so nothing jumps when it arrives. */
const Bar = ({ w, h = 12 }) => <i className="kb-bone" style={{ width: w, height: h }} />

export function ListSkeleton() {
  return <div className="kb-library" role="status" aria-label="Loading documents">
    <div className="kb-library-bar"><i className="kb-bone" style={{ width: 280, height: 40 }} /><i className="kb-bone kb-search" style={{ height: 40 }} /></div>
    <ul className="kb-docs">{[46, 34, 52, 40].map(width => <li key={width}><div className="kb-doc"><span className="kb-doc-top"><Bar w={70} /><Bar w={76} /></span><Bar w={`${width + 20}%`} h={16} /><span className="kb-doc-facts">{[0, 1, 2, 3].map(i => <span key={i}><Bar w={44} /><Bar w={28} /></span>)}</span></div></li>)}</ul>
  </div>
}

export function SectionSkeleton() {
  return <div className="kb-work">
    <div className="kb-work-head"><Bar w="40%" h={18} /></div>
    <div className="kb-work-main"><div className="kb-answer"><Bar w={90} h={14} /><Bar w="90%" /></div>
      <div className="kb-answer"><Bar w={90} h={14} />{[0, 1, 2, 3].map(i => <div className="kb-bone-row" key={i}><Bar w={72} /><Bar w={`${60 - i * 8}%`} /></div>)}</div>
      <div className="kb-answer"><Bar w={90} h={14} /><i className="kb-bone" style={{ height: 96 }} /></div></div>
    <div className="kb-source"><div className="kb-answer"><Bar w={110} />{[96, 88, 93, 70, 91, 84, 60].map(width => <Bar key={width} w={`${width}%`} />)}</div></div>
  </div>
}

export function ReviewSkeleton() {
  return <div className="kb-review-body" role="status" aria-label="Loading sections">
    <div className="kb-outline"><Bar w="60%" h={8} />{[82, 64, 90, 74, 58, 86, 70].map(width => <div className="kb-bone-row" key={width}><i className="kb-bone is-dot" /><Bar w={`${width}%`} /></div>)}</div>
    <div className="kb-stage"><SectionSkeleton /></div>
  </div>
}

export function WorkspaceSkeleton() {
  return <div className="kb-review">
    <div className="kb-review-head"><i className="kb-bone" style={{ width: 40, height: 40 }} /><div className="kb-review-title"><Bar w={260} h={18} /><Bar w={140} /></div></div>
    <ReviewSkeleton />
  </div>
}

export const LineSkeletons = ({ label, widths = ['80%', '64%', '72%'] }) => <div className="kb-bones" role="status" aria-label={label}>{widths.map(width => <Bar key={width} w={width} h={14} />)}</div>
